import { randomUUID } from "node:crypto"
import { ApiError, call } from "./api.js"
import { storyline } from "./config.js"

/** One stock match from `GET /merchant/stock` (TRD 6.1). */
export type Match = {
  variant_id: string
  sku?: string
  title: string
  short?: string
  price: number
  unit?: string
  available: number
  salesShare?: number
  group?: string
}

export type StockResult = {
  resolution: "ok" | "choice" | "out" | "none"
  matches: Match[]
  substitute?: Match
  confirm?: string
}

type UcpLine = {
  id: string
  item: { id: string; title: string; price: number }
  quantity: number
}
type UcpResource = {
  id: string
  status?: string
  currency: string
  line_items: UcpLine[]
  totals: Array<{ type: string; amount: number }>
}

/** The bill as the page renders it (minor units). */
export type CartView = {
  id: string
  status?: string
  currency: string
  lines: Array<{
    variant_id: string
    title: string
    quantity: number
    unit_price: number
  }>
  total: number
}

type Session = { id: string; secret: string }

/** Session user data: the cart id and what is waiting on the shopper's answer. */
export type KcState = {
  cart?: Session
  checkout?: Session
  cartView?: CartView
  /** Shopper was offered this in place of an out-of-stock item (answer "sari" adds it). */
  substitute?: Match
  /** Options offered for an item that needs a choice (a digit or brand picks one). */
  choice?: Match[]
  lastQty: number
  /** The restock run the counter card started: `awaiting` once it reached awaiting_approval (then "Aamaa" approves). */
  restock?: { runId: string; awaiting: boolean }
}

/** The part of a restock run view the page and the speech need (the full view is too big for a data message). */
export type RestockRun = {
  run_id: string
  status: string
  summary_text: string | null
  summary_speech: string | null
  distributors: Array<{ id: string; name: string; console_url: string }>
  result: { totals?: { total: number; saving: number } } | null
  purchase_orders: Array<{ distributor_id: string; total: number; status: string }>
}

export type ToolEvent = {
  type: "tool"
  name: string
  args: unknown
  result: unknown
  cart: CartView | null
}

export const newState = (): KcState => ({ lastQty: 1 })

const view = (r: UcpResource): CartView => ({
  id: r.id,
  status: r.status,
  currency: r.currency,
  lines: r.line_items.map((l) => ({
    variant_id: l.item.id,
    title: l.item.title,
    quantity: l.quantity,
    unit_price: l.item.price,
  })),
  total: r.totals.find((t) => t.type === "total")?.amount ?? 0,
})

export type LineArg = { variant_id: string; quantity: number }

/**
 * The counter tools as thin calls over UCP (the bill is a UCP cart, closing it a UCP checkout) and the merchant
 * routes. `invoke` runs one by name and publishes the `kc.events` message; the LLM tools and the phrase matcher
 * both go through it.
 */
export class Counter {
  constructor(
    readonly state: KcState,
    private readonly publish: (event: ToolEvent) => void,
  ) {}

  private context() {
    return {
      address_country: storyline.region.countries[0],
      currency: storyline.region.currencyCode,
    }
  }

  /** The bill total as the shopper hears it (e.g. "₹415"), so the model never adds prices up itself. */
  billTotal() {
    const v = this.state.cartView
    if (!v) return undefined
    return new Intl.NumberFormat(storyline.region.locale, { style: "currency", currency: v.currency, maximumFractionDigits: 0 }).format(v.total / 100)
  }

  private requireCart(): Session {
    if (!this.state.cart)
      throw new ApiError(400, "There is no bill yet; call create_cart first.")
    return this.state.cart
  }

  async create_cart({ items = [] }: { items?: LineArg[] }) {
    const res = await call("POST", "/ucp/carts", {
      body: {
        context: this.context(),
        line_items: items.map((l) => ({
          item: { id: l.variant_id },
          quantity: l.quantity,
        })),
      },
    })
    const cart = res.data as unknown as UcpResource
    if (!res.secret) throw new ApiError(502, "Cart could not be secured.")
    this.state.cart = { id: cart.id, secret: res.secret }
    return (this.state.cartView = view(cart))
  }

  /** Bill writes run one at a time: the model can call several tools at once, and two parallel first writes would
   * each create a bill (the second one wins and the first item is lost). */
  private cartQueue: Promise<unknown> = Promise.resolve()

  /** Sets each given variant's quantity (0 removes it) on top of the current bill; creates the bill when none. */
  async update_cart(args: { items: LineArg[] }) {
    const run = this.cartQueue.then(() => this.writeCart(args))
    this.cartQueue = run.catch(() => undefined)
    return run
  }

  private async writeCart({ items }: { items: LineArg[] }) {
    if (!this.state.cart)
      return this.create_cart({ items: items.filter((l) => l.quantity > 0) })
    const { id, secret } = this.state.cart
    const current = (await call("GET", `/ucp/carts/${id}`, { secret }))
      .data as unknown as UcpResource
    // The cart PUT adds lines that carry no line_item_id and changes or removes the ones that do.
    const existing = new Map(current.line_items.map((l) => [l.item.id, l.id]))
    const body = items.flatMap((l) => {
      const line_item_id = existing.get(l.variant_id)
      if (!line_item_id && l.quantity <= 0) return []
      return [
        { item: { id: l.variant_id }, quantity: l.quantity, line_item_id },
      ]
    })
    // Only the first quantity change is applied per PUT, so later ones go in their own call.
    const changes = body.filter((l) => l.line_item_id && l.quantity > 0)
    const calls = [
      body.filter((l) => !changes.slice(1).includes(l)),
      ...changes.slice(1).map((l) => [l]),
    ]
    let cart = current
    for (const line_items of calls) {
      cart = (
        await call("PUT", `/ucp/carts/${id}`, { body: { line_items }, secret })
      ).data as unknown as UcpResource
    }
    return (this.state.cartView = view(cart))
  }

  async get_cart() {
    const { id, secret } = this.requireCart()
    const cart = (await call("GET", `/ucp/carts/${id}`, { secret }))
      .data as unknown as UcpResource
    return (this.state.cartView = view(cart))
  }

  async create_checkout() {
    const cart = this.state.cartView ?? (await this.get_cart())
    const res = await call("POST", "/ucp/checkout-sessions", {
      body: {
        line_items: cart.lines.map((l) => ({
          item: { id: l.variant_id },
          quantity: l.quantity,
        })),
        context: this.context(),
      },
    })
    if (!res.secret) throw new ApiError(502, "Checkout could not be secured.")
    const checkout = res.data as unknown as UcpResource
    this.state.checkout = { id: checkout.id, secret: res.secret }
    return view(checkout)
  }

  /** Customer paid: complete with the `manual` credential (same record the storefront's manual adapter builds). */
  async complete_checkout() {
    const session = this.state.checkout
    if (!session)
      throw new ApiError(
        400,
        "There is no checkout to complete; call create_checkout first.",
      )
    const live = (
      await call("GET", `/ucp/checkout-sessions/${session.id}`, {
        secret: session.secret,
      })
    ).data as unknown as UcpResource
    const total = live.totals.find((t) => t.type === "total")?.amount ?? 0
    const nonce = randomUUID()
    const record = {
      amount_minor: total,
      currency: live.currency,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
      nonce,
    }
    const done = (
      await call("POST", `/ucp/checkout-sessions/${session.id}/complete`, {
        secret: session.secret,
        idempotencyKey: `complete:${session.id}`,
        body: {
          payment: {
            instruments: [
              {
                id: "instr_1",
                handler_id: "manual",
                type: "manual",
                selected: true,
                credential: {
                  type: "manual_payment_record",
                  authorization: Buffer.from(JSON.stringify(record)).toString(
                    "base64",
                  ),
                },
              },
            ],
          },
        },
      })
    ).data as unknown as UcpResource & {
      order?: { id: string; display_id?: number | null }
    }
    this.state.checkout = undefined
    this.state.cart = undefined
    this.state.cartView = undefined
    return { status: done.status, total, order: done.order }
  }

  async cancel_checkout() {
    const session = this.state.checkout
    if (!session) throw new ApiError(400, "There is no checkout to cancel.")
    await call("POST", `/ucp/checkout-sessions/${session.id}/cancel`, {
      body: {},
      secret: session.secret,
    })
    this.state.checkout = undefined
    return { cancelled: true }
  }

  async check_stock({ item, qty = 1 }: { item: string; qty?: number }) {
    const stock = (
      await call("GET", `/merchant/stock?q=${encodeURIComponent(item)}`)
    ).data as unknown as StockResult
    // "5 kg" is a size, not a count: the model sometimes passes it as qty.
    const isSize = new RegExp(
      `\\b${qty}\\s*(kg|g|gm|l|ltr|litre|liter|ml)\\b`,
      "i",
    )
    if (isSize.test(item)) qty = 1
    // Likewise when the model dropped the size from the item text but the pack is that size ("atta 5 kg" -> qty 5).
    const packs = [...stock.matches, ...(stock.substitute ? [stock.substitute] : [])]
    if (packs.some((m) => isSize.test(m.title) || isSize.test(m.unit ?? ""))) qty = 1
    this.state.lastQty = qty
    // Several items in one request: a later item must not wipe an earlier pending choice or substitute.
    if (stock.resolution === "choice") this.state.choice = stock.matches
    // An in-stock item goes on the bill here, never left to the model (it sometimes says "added" without calling).
    if (stock.resolution === "ok" && !stock.confirm && stock.matches[0]) {
      await this.invoke("update_cart", { items: [{ variant_id: stock.matches[0].variant_id, quantity: qty }] })
      return { ...stock, added_to_bill: true, bill_total: this.billTotal() }
    }
    if (stock.resolution === "out") {
      this.state.substitute = stock.substitute
      // The lost sale is always logged here, never left to the model.
      const variant = stock.matches[0]?.variant_id
      if (variant) {
        await this.invoke("log_lost_sale", {
          variant_id: variant,
          text: item,
          qty,
          substitute_variant_id: stock.substitute?.variant_id,
        })
      }
    }
    return stock
  }

  async log_lost_sale(args: {
    variant_id: string
    text: string
    qty: number
    substitute_variant_id?: string
  }) {
    return (await call("POST", "/merchant/lost-sales", { body: args })).data
  }

  async get_forecast({ variant_id }: { variant_id?: string }) {
    const q = variant_id ? `?variant_id=${encodeURIComponent(variant_id)}` : ""
    return (await call("GET", `/merchant/forecast${q}`)).data
  }

  /** The run view from `GET /merchant/restock/:runId`, trimmed to what the page needs. */
  async get_restock(runId: string): Promise<RestockRun> {
    const r = (await call("GET", `/merchant/restock/${runId}`))
      .data as unknown as RestockRun
    return {
      run_id: r.run_id,
      status: r.status,
      summary_text: r.summary_text,
      summary_speech: r.summary_speech,
      distributors: r.distributors.map((d) => ({ id: d.id, name: d.name, console_url: d.console_url })),
      result: r.result && { totals: r.result.totals },
      purchase_orders: r.purchase_orders.map((p) => ({
        distributor_id: p.distributor_id,
        total: p.total,
        status: p.status,
      })),
    }
  }

  /** Owner said yes ("Aamaa"): `POST /merchant/restock/:runId/approve` places the purchase orders. */
  async approve_restock({ utterance }: { utterance?: string }) {
    const run = this.state.restock
    if (!run) throw new ApiError(400, "There is no restock order waiting for approval.")
    const res = await call("POST", `/merchant/restock/${run.runId}/approve`, {
      body: utterance ? { utterance } : {},
    })
    this.state.restock = undefined
    const r = res.data as unknown as RestockRun
    return { status: r.status, total: r.result?.totals?.total, purchase_orders: r.purchase_orders }
  }

  /** Run a tool by name; errors become `{error}` results so the model (and the page) can see them. Publishes `kc.events`. */
  async invoke(
    name: ToolName,
    args: Record<string, unknown>,
  ): Promise<unknown> {
    let result: unknown
    try {
      result = await (this[name] as (a: never) => Promise<unknown>)(
        args as never,
      )
    } catch (error) {
      result = { error: error instanceof Error ? error.message : String(error) }
    }
    this.publish({
      type: "tool",
      name,
      args,
      result,
      cart: this.state.cartView ?? null,
    })
    // One line per tool call in voice.log, so a live run can be traced afterwards.
    console.log(
      JSON.stringify({
        level: 30,
        msg: "kc.tool",
        tool: name,
        args,
        resolution: (result as { resolution?: string } | null)?.resolution,
        error: (result as { error?: string } | null)?.error,
        bill: this.state.cartView?.lines.map((l) => `${l.title} x${l.quantity}`) ?? [],
      }),
    )
    return result
  }
}

export type ToolName =
  | "create_cart"
  | "update_cart"
  | "get_cart"
  | "create_checkout"
  | "complete_checkout"
  | "cancel_checkout"
  | "check_stock"
  | "log_lost_sale"
  | "get_forecast"
  | "approve_restock"
