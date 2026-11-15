import { type Distributor, type Offer, type OrderLine, type QuoteItem, type Upsell, storylineId } from "./data.js"
import { askJson } from "./llm.js"

export type ThreadLine = { context_id: string; from: "merchant" | "distributor"; text: string; at: string }
export type ConsoleTask = {
  id: string
  context_id: string
  skill: string
  state: "waiting_approval" | "approved" | "auto_sent" | "done"
  items: QuoteItem[]
  draft: Offer[]
  received_at: string
  deadline_at?: string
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
  private pending = new Map<string, (offers: Offer[] | null) => void>()

  constructor(readonly d: Distributor) {
    this.reset()
  }

  reset() {
    this.thread = []
    this.tasks = []
    this.orders = []
    this.asked.clear()
    for (const resolve of this.pending.values()) resolve(null)
    this.pending.clear()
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
          kind: d.approval.requiresApproval ? ("quote" as const) : ("list" as const),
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

  /** The person's edits (or the draft as is) become the quote; edits must name drafted items. */
  approve(taskId: string, edits?: Partial<Offer>[]): boolean {
    const resolve = this.pending.get(taskId)
    const task = this.tasks.find((t) => t.id === taskId)
    if (!resolve || !task) return false
    this.pending.delete(taskId)
    const offers = task.draft.map((o) => {
      const e = edits?.find((x) => x.sku === o.sku)
      const price = Number(e?.unit_price)
      const days = Number(e?.delivery_days)
      return {
        ...o,
        unit_price: price > 0 ? price : o.unit_price,
        delivery_days: Number.isInteger(days) && days >= 0 && e?.delivery_days !== undefined ? days : o.delivery_days,
        scheme: e && "scheme" in e ? e.scheme || undefined : o.scheme,
      }
    })
    task.state = "approved"
    for (const o of offers) this.asked.set(`${o.sku}:${o.delivery_days}`, o.unit_price)
    resolve(offers)
    return true
  }

  /** Wait for the person on the console; no answer within `approvalTimeoutSec` sends the draft as is. */
  waitForApproval(task: ConsoleTask): Promise<Offer[]> {
    const ms = this.d.approval.approvalTimeoutSec * 1000
    task.state = "waiting_approval"
    task.deadline_at = new Date(Date.now() + ms).toISOString()
    return new Promise((resolve) => {
      this.pending.set(task.id, (offers) => resolve(offers ?? task.draft))
      setTimeout(() => {
        if (this.pending.delete(task.id)) {
          task.state = "auto_sent"
          this.say(task.context_id, "distributor", `No answer within ${this.d.approval.approvalTimeoutSec} s, so the agent sent its own quote.`)
          resolve(task.draft)
        }
      }, ms)
    })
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
