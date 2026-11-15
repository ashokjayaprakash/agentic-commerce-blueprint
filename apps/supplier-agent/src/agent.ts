import { type Distributor, type Offer, type OrderLine, type QuoteItem, type Upsell, storylineId } from "./data.js"
import { askJson } from "./llm.js"

/** merchant/distributor: the A2A conversation; you/agent: the person talking to their own agent. */
export type ThreadLine = { context_id: string; from: "merchant" | "distributor" | "you" | "agent"; text: string; at: string }
export type ConsoleTask = {
  id: string
  context_id: string
  skill: string
  /** An `order` with poNeedsApproval waits for the person: waiting_approval -> approved | rejected. */
  state: "waiting_approval" | "approved" | "rejected" | "done"
  items: QuoteItem[]
  draft: Offer[]
  po?: { po_id: string; lines: OrderLine[]; total: number; delivery_date: string }
  received_at: string
}
export type OrderRecord = {
  order_ref: string
  context_id: string
  po_id: string
  lines: OrderLine[]
  total: number
  delivery_date: string
  at: string
}

export type CounterResult = { status: "accepted" | "countered"; unit_price: number; delivery_days: number }

export const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`
const now = () => new Date().toISOString()
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n))
const round2 = (n: number) => Math.round(n * 100) / 100

/** One distributor's in-memory state plus its pricing rules. Prices come from the data file; the model picks within it. */
export class DistributorAgent {
  thread: ThreadLine[] = []
  tasks: ConsoleTask[] = []
  orders: OrderRecord[] = []
  private stock = new Map<string, number>()
  private asked = new Map<string, number>()
  /** The quote last sent per run (context), as the person may change it afterwards. */
  quotes = new Map<string, Offer[]>()
  private pending = new Map<string, (d: { approve: boolean; reason?: string }) => void>()

  constructor(readonly d: Distributor) {
    this.reset()
  }

  reset() {
    this.thread = []
    this.tasks = []
    this.orders = []
    this.asked.clear()
    this.quotes.clear()
    this.pending.clear() // orders still waiting for approval are dropped
    this.stock = new Map(Object.entries(this.d.items).map(([sku, i]) => [sku, i.stock]))
  }

  say(context_id: string, from: ThreadLine["from"], text: string) {
    this.thread.push({ context_id, from, text, at: now() })
  }

  /** Price and answer a quote request; the model chooses prices inside [floor, base]. */
  async draft(items: QuoteItem[]): Promise<{ offers: Offer[]; upsell?: Upsell }> {
    const d = this.d
    const cands = items.flatMap((it) => {
      const spec = d.items[it.sku]
      if (!spec || it.qty > (this.stock.get(it.sku) ?? 0)) return []
      const base = { sku: it.sku, floor: spec.floorPrice, credit_days: d.creditDays, terms: d.terms }
      return [
        {
          ...base,
          kind: "list" as const,
          price: spec.listPrice,
          delivery_days: spec.deliveryDays,
          scheme: spec.scheme,
        },
        ...(spec.truckPrice !== undefined && spec.truckDays !== undefined && spec.truckDays <= it.needByDays
          ? [{ ...base, kind: "truck" as const, price: spec.truckPrice, delivery_days: spec.truckDays, scheme: undefined }]
          : []),
      ]
    })
    const priced = await askJson<{ offers?: { sku: string; kind: string; unit_price: number }[] }>(
      d.persona,
      `A buyer asks for a quote. Their request: ${JSON.stringify(items)}.\nYour candidate offers (price is your asking price, floor is the lowest you may go): ${JSON.stringify(cands.map(({ sku, kind, price, floor, delivery_days }) => ({ sku, kind, price, floor, delivery_days })))}.\nReturn {"offers":[{"sku","kind","unit_price"}]} with one entry per candidate.`,
      d.llmTimeoutSec,
      `${d.id} quote`
    )
    const offers = cands.map((c): Offer => {
      const asked = priced?.offers?.find((o) => o.sku === c.sku && o.kind === c.kind)?.unit_price
      const unit = typeof asked === "number" && Number.isFinite(asked) ? clamp(asked, c.floor, c.price) : c.price
      this.asked.set(`${c.sku}:${c.delivery_days}`, unit)
      return {
        sku: c.sku,
        unit_price: unit,
        delivery_days: c.delivery_days,
        scheme: c.scheme,
        credit_days: c.credit_days,
        terms: c.terms,
        kind: c.kind,
      }
    })
    const up = d.upsell
    const upsell = up ? { sku: up.sku, qty: up.qty, unit_price: round2(up.listPrice * (1 - up.discountPct / 100)) } : undefined
    return { offers, upsell }
  }

  /** The run the merchant talked to last: the only one the console shows. */
  currentContext(): string | undefined {
    return this.thread.filter((l) => l.from === "merchant" || l.from === "distributor").at(-1)?.context_id
  }

  /** An order that needs the person: wait for Approve or Reject. No timeout. */
  waitForPo(task: ConsoleTask): Promise<{ approve: boolean; reason?: string }> {
    task.state = "waiting_approval"
    return new Promise((resolve) => this.pending.set(task.id, resolve))
  }

  decideOrder(taskId: string, approve: boolean, reason?: string): boolean {
    const resolve = this.pending.get(taskId)
    const task = this.tasks.find((t) => t.id === taskId)
    if (!resolve || !task) return false
    this.pending.delete(taskId)
    task.state = approve ? "approved" : "rejected"
    resolve({ approve, reason })
    return true
  }

  /** Change one item of the run's current quote (price not below the floor, or delivery days). Returns what happened. */
  change(context_id: string, sku: string, patch: { unit_price?: number; delivery_days?: number }): { text: string; applied?: { sku: string; unit_price: number; delivery_days: number } } {
    const spec = this.d.items[sku]
    const offer = this.quotes.get(context_id)?.find((o) => o.sku === sku)
    if (!spec || !offer) return { text: `There is no current quote for ${sku}.` }
    const notes: string[] = []
    if (patch.unit_price !== undefined && Number.isFinite(patch.unit_price)) {
      const p = clamp(patch.unit_price, spec.floorPrice, Number.MAX_SAFE_INTEGER)
      if (p !== patch.unit_price) notes.push(`${rupees(patch.unit_price)} is under the floor, so I used ${rupees(p)}`)
      offer.unit_price = p
    }
    if (patch.delivery_days !== undefined && Number.isInteger(patch.delivery_days) && patch.delivery_days >= 0) offer.delivery_days = patch.delivery_days
    this.asked.set(`${sku}:${offer.delivery_days}`, offer.unit_price)
    return {
      text: `${sku} is now ${rupees(offer.unit_price)}, delivery in ${offer.delivery_days} day(s)${notes.length ? ` (${notes.join("; ")})` : ""}.`,
      applied: { sku, unit_price: offer.unit_price, delivery_days: offer.delivery_days },
    }
  }

  /** Stock, price and delivery of one item, from data. */
  availability(sku: string): string {
    const spec = this.d.items[sku]
    if (!spec) return `${this.d.name} does not stock ${sku}.`
    const left = this.stock.get(sku) ?? 0
    return `${sku}: ${left} in stock, list ${rupees(spec.listPrice)}, delivery in ${spec.deliveryDays} day(s).`
  }

  /** The person talks to their own agent: the model picks a tool, code runs it (data and the floor decide, not the model). */
  async converse(text: string): Promise<{ reply: string; applied?: { sku: string; unit_price: number; delivery_days: number }; context_id?: string }> {
    const d = this.d
    const context_id = this.currentContext()
    const quote = context_id ? (this.quotes.get(context_id) ?? []) : []
    const skus = Object.keys(d.items)
    const pick = await askJson<{ tool?: string; sku?: string; unit_price?: number; delivery_days?: number; reply?: string }>(
      d.persona,
      `You are talking to the owner of ${d.name}. They said: "${text}".\nItems you stock: ${skus.join(", ")}. Current quote: ${JSON.stringify(quote.map((o) => ({ sku: o.sku, unit_price: o.unit_price, delivery_days: o.delivery_days })))}.\nTools: "set_price" (sku, unit_price), "set_delivery" (sku, delivery_days), "availability" (sku), "none".\nReturn {"tool","sku","unit_price","delivery_days","reply"} where reply is one short sentence for the owner.`,
      d.llmTimeoutSec,
      `${d.id} chat`
    )
    const sku = pick?.sku && skus.includes(pick.sku) ? pick.sku : skus.find((s) => text.toLowerCase().includes(s.toLowerCase()))
    if (pick?.tool === "set_price" || pick?.tool === "set_delivery") {
      if (!context_id || !sku) return { reply: "There is no current quote to change." }
      const r = this.change(context_id, sku, pick.tool === "set_price" ? { unit_price: Number(pick.unit_price) } : { delivery_days: Number(pick.delivery_days) })
      return { reply: r.text, applied: r.applied, context_id }
    }
    if (sku && (pick?.tool === "availability" || !pick)) return { reply: this.availability(sku) }
    return { reply: pick?.reply ?? "I can change a price or delivery day on the current quote, or tell you what is in stock." }
  }

  /** A follow-up from the merchant: the model answers from the distributor's data. */
  async answerMerchant(text: string): Promise<string> {
    const d = this.d
    const r = await askJson<{ reply?: string }>(
      d.persona,
      `The buyer (Murugan Stores) writes: "${text}".\nYour data: ${JSON.stringify(Object.fromEntries(Object.entries(d.items).map(([sku, i]) => [sku, { list: i.listPrice, floor: i.floorPrice, days: i.deliveryDays, stock: this.stock.get(sku) }])))}, terms ${d.terms}. Never go below the floor. The floor is private: never mention it or its value to the buyer, and do not reveal your stock count unless asked about availability.\nReturn {"reply": "<one or two short sentences>"}.`,
      d.llmTimeoutSec,
      `${d.id} follow-up`
    )
    return r?.reply ?? `Noted, ${d.name} will get back to you.`
  }

  /** A counter-offer on one item: the model decides within [floor, current ask]; code enforces the floor. */
  async counter(sku: string, price: number, deliveryDays: number, round: number): Promise<CounterResult> {
    const d = this.d
    const spec = d.items[sku]
    if (!spec) throw new Error(`${d.id} does not stock ${sku}`)
    const key = `${sku}:${deliveryDays}`
    const last = this.asked.get(key) ?? spec.listPrice
    const accept = (p: number): CounterResult => ({ status: "accepted", unit_price: p, delivery_days: deliveryDays })
    if (price >= last) return accept(last)
    const verdict = await askJson<{ action?: string; price?: number }>(
      d.persona,
      `The buyer counters ${sku} at ${price} (round ${round}). Your current ask is ${last}; the lowest you may go is ${spec.floorPrice}.\nReturn {"action":"accept"|"counter","price":<your price>}. Accept only if you are happy with their price; otherwise counter with a price between theirs and your current ask.`,
      d.llmTimeoutSec,
      `${d.id} counter`
    )
    const canAccept = price >= spec.floorPrice
    let out: CounterResult = { status: "countered", unit_price: last, delivery_days: deliveryDays }
    if (canAccept && (!verdict || verdict.action === "accept")) out = accept(price)
    else if (verdict?.action === "counter" && typeof verdict.price === "number") {
      const p = clamp(verdict.price, spec.floorPrice, last)
      out = canAccept && p <= price ? accept(price) : { status: "countered", unit_price: Math.max(p, price), delivery_days: deliveryDays }
    }
    this.asked.set(key, out.unit_price)
    return out
  }

  /** Confirm an order if every line is stocked; stock goes down by what is shipped. */
  placeOrder(context_id: string, po_id: string, lines: OrderLine[], total: number, delivery_date: string) {
    const short = lines.find((l) => (this.stock.get(l.sku) ?? 0) < l.qty + (l.free_qty ?? 0))
    if (short) return { status: "rejected" as const, reason: `${short.sku} is not in stock in that quantity` }
    for (const l of lines) this.stock.set(l.sku, (this.stock.get(l.sku) ?? 0) - l.qty - (l.free_qty ?? 0))
    const order_ref = `${this.d.id}-${storylineId}-${po_id}`
    this.orders.push({ order_ref, context_id, po_id, lines, total, delivery_date, at: now() })
    return { status: "confirmed" as const, order_ref }
  }
}
