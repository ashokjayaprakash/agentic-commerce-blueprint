/** Bill lines for the counter screen (TRD 7.2), built from `kc.events` messages of the voice worker. */

/** One stock match from a `check_stock` result (prices in rupees). */
export type StockMatch = {
  variant_id: string
  title: string
  short?: string
  price: number
}

type StockResult = {
  resolution: "ok" | "choice" | "out" | "none"
  matches: StockMatch[]
  substitute?: StockMatch
}

/** Cart as the worker publishes it (prices in minor units). */
export type CartView = {
  id: string
  currency: string
  lines: Array<{
    variant_id: string
    title: string
    quantity: number
    unit_price: number
  }>
  total: number
}

export type ToolEvent = {
  type: "tool"
  name: string
  args: Record<string, unknown>
  result: unknown
  cart: CartView | null
}

export type BillLine = {
  key: string
  state: "ok" | "out" | "choice" | "removed"
  name: string
  meta: string
  variantId?: string
  quantity: number
  /** Unit price in minor units. */
  unit: number
  options?: StockMatch[]
  isNew?: boolean
}

export type Bill = { lines: BillLine[]; substituteId?: string }

export const emptyBill: Bill = { lines: [] }

let seq = 0
const key = () => `l${++seq}`
export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`
const metaOf = (quantity: number, unit: number, substitute: boolean) =>
  `${quantity} × ${rupees(unit / 100)}${substitute ? " · substitute" : ""}`

/** `check_stock` results add the out and choice lines; the cart on any event syncs the ok and removed lines. */
export const applyEvent = (bill: Bill, ev: ToolEvent): Bill => {
  let lines: BillLine[] = bill.lines.map((l) => ({ ...l, isNew: false }))
  let substituteId = bill.substituteId

  if (ev.name === "check_stock") {
    const stock = ev.result as StockResult | undefined
    const item = String(ev.args.item ?? "")
    if (stock?.resolution === "out") {
      substituteId = stock.substitute?.variant_id
      lines.push({
        key: key(),
        state: "out",
        name: stock.matches[0]?.title ?? item,
        meta: "Out of stock · lost sale logged",
        quantity: 1,
        unit: 0,
        isNew: true,
      })
    } else if (stock?.resolution === "choice") {
      lines = lines.filter((l) => l.state !== "choice")
      lines.push({
        key: key(),
        state: "choice",
        name: item,
        meta: "Which one?",
        quantity: 1,
        unit: 0,
        options: stock.matches.slice(0, 3),
        isNew: true,
      })
    }
  }

  if (ev.cart) {
    const inCart = new Map(ev.cart.lines.map((l) => [l.variant_id, l]))
    lines = lines.map((l) => {
      if (l.state !== "ok" || !l.variantId) return l
      const c = inCart.get(l.variantId)
      if (!c) return { ...l, state: "removed", meta: "Removed" }
      return {
        ...l,
        quantity: c.quantity,
        unit: c.unit_price,
        meta: metaOf(c.quantity, c.unit_price, l.meta.includes("substitute")),
      }
    })
    for (const c of ev.cart.lines) {
      if (lines.some((l) => l.state === "ok" && l.variantId === c.variant_id))
        continue
      lines = lines.filter(
        (l) => !(l.state === "removed" && l.variantId === c.variant_id)
      )
      const line: BillLine = {
        key: key(),
        state: "ok",
        name: c.title,
        meta: metaOf(c.quantity, c.unit_price, c.variant_id === substituteId),
        variantId: c.variant_id,
        quantity: c.quantity,
        unit: c.unit_price,
        isNew: true,
      }
      const at = lines.findIndex(
        (l) =>
          l.state === "choice" &&
          l.options?.some((o) => o.variant_id === c.variant_id)
      )
      if (at >= 0) lines[at] = line
      else lines.push(line)
    }
  }
  return { lines, substituteId }
}

export const okLines = (bill: Bill) =>
  bill.lines.filter((l) => l.state === "ok")
export const hasOpenChoice = (bill: Bill) =>
  bill.lines.some((l) => l.state === "choice")
