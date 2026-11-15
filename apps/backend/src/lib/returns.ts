import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import { formatMajor } from "./money"
import { createAndCompleteReturnOrderWorkflow, createOrderFulfillmentWorkflow } from "@medusajs/medusa/core-flows"
import { storyline } from "./storyline"

/**
 * Returns for the store's two agent channels (the in-store assistant and the Poppy API). The store
 * decides what is returnable; both agents only quote and confirm. Prototype: the
 * refund is stated on the quote, not issued (no Stripe refund call).
 */

export type ReturnItem = {
  id: string
  title: string
  variant: string
  quantity: number
  unit_price: string
  thumbnail?: string
}

export type ReturnQuote = {
  order_id: string
  /** Order items (id → quantity) Medusa hasn't fulfilled yet; see placeReturn. */
  unfulfilled: Array<{ id: string; quantity: number }>
  display_id: number
  items: ReturnItem[]
  reason: { value: string; label: string }
  refund: { amount: string; currency: string; to: string }
  method: string
  window_days: number
  return_by: string
}

/** No unique item yet: the returnable items of the order the shopper meant. */
export type ReturnChoice = { order_id: string; display_id: number; returnable: ReturnItem[] }

const DEFAULT_WINDOW_DAYS = 30
const METHOD = "Free return label (drop off at any parcel shop)"
const REFUND_TO = "the original payment method (Stripe, test mode)"

const ORDER_FIELDS = [
  "id",
  "display_id",
  "email",
  "status",
  "created_at",
  "currency_code",
  "region_id",
  "items.id",
  "items.title",
  "items.variant_title",
  "items.unit_price",
  "items.quantity",
  "items.thumbnail",
  "items.detail.return_requested_quantity",
  "items.detail.return_received_quantity",
  "items.detail.fulfilled_quantity",
]

type OrderRow = {
  id: string
  display_id: number
  status: string
  created_at: string | Date
  currency_code: string
  region_id?: string | null
  items: Array<{
    id: string
    title: string
    variant_title?: string | null
    unit_price: number
    quantity: number
    thumbnail?: string | null
    detail?: {
      return_requested_quantity?: number
      return_received_quantity?: number
      fulfilled_quantity?: number
    } | null
  }>
}

const invalid = (message: string) => new MedusaError(MedusaError.Types.INVALID_DATA, message)

const returnable = (order: OrderRow): ReturnItem[] =>
  order.items.flatMap((i) => {
    const left =
      Number(i.quantity) -
      Number(i.detail?.return_requested_quantity ?? 0) -
      Number(i.detail?.return_received_quantity ?? 0)
    if (left <= 0) return []
    return [
      {
        id: i.id,
        title: i.title,
        variant: i.variant_title ?? "",
        quantity: left,
        unit_price: Number(i.unit_price).toFixed(2),
        thumbnail: i.thumbnail ?? undefined,
      },
    ]
  })

/** "the joggers", "Jogger Sweatpants", "ordli_…": any word of 3+ letters in the title, plurals folded. */
const matches = (item: ReturnItem, text: string) => {
  if (text === item.id) return true
  const title = `${item.title} ${item.variant}`.toLowerCase()
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !["the", "and", "from", "order", storyline.brand.agentName.toLowerCase(), storyline.brand.storeName.toLowerCase(), "item", "size"].includes(w))
  return words.some((w) => title.includes(w.replace(/s$/, "")))
}

async function reasonFor(container: MedusaContainer, text?: string) {
  const reasons = await container.resolve(Modules.ORDER).listReturnReasons({})
  const t = (text ?? "").toLowerCase()
  const value =
    reasons.find((r) => r.value === t || r.label.toLowerCase() === t)?.value ??
    (/small|tight|short/.test(t)
      ? "too_small"
      : /big|large|loose|long/.test(t)
        ? "too_big"
        : /expect|quality|colou?r|differ|damag|wrong/.test(t)
          ? "not_as_expected"
          : "changed_mind")
  const reason = reasons.find((r) => r.value === value)
  if (!reason) throw invalid("Returns aren't set up yet (run the catalog seed).")
  return reason
}

async function windowDays(container: MedusaContainer, regionId?: string | null) {
  if (!regionId) return DEFAULT_WINDOW_DAYS
  const region = await container.resolve(Modules.REGION).retrieveRegion(regionId).catch(() => null)
  const days = Number(region?.metadata?.return_window_days)
  return Number.isFinite(days) && days > 0 ? days : DEFAULT_WINDOW_DAYS
}

/**
 * Quotes a return for the customer `email`. `order` is an order id or number (omit for the
 * latest order holding a matching item); `item` names the product or is an order item id.
 */
export async function quoteReturn(
  container: MedusaContainer,
  email: string,
  input: { order?: string; item?: string; quantity?: number; reason?: string }
): Promise<ReturnQuote | ReturnChoice> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const ref = input.order?.trim().replace(/^#\s*/, "")
  const filters: Record<string, unknown> = { email }
  if (ref) filters[/^\d+$/.test(ref) ? "display_id" : "id"] = /^\d+$/.test(ref) ? Number(ref) : ref
  const { data } = await query.graph({
    entity: "order",
    fields: ORDER_FIELDS,
    filters,
    pagination: { order: { created_at: "DESC" }, take: 20 },
  })
  const orders = (data as unknown as OrderRow[]).filter((o) => o.status !== "canceled")
  if (!orders.length) throw invalid(ref ? `No order #${ref} on this account.` : "There are no orders on this account.")

  const item = input.item?.trim()
  const order = (item && orders.find((o) => returnable(o).some((i) => matches(i, item)))) || orders[0]
  const open = returnable(order)
  if (!open.length) throw invalid(`Everything in order #${order.display_id} is already being returned.`)

  const days = await windowDays(container, order.region_id)
  const returnBy = new Date(new Date(order.created_at).getTime() + days * 86_400_000)
  if (returnBy.getTime() < Date.now()) {
    throw invalid(`Order #${order.display_id} is past the ${days}-day return window.`)
  }

  const picked = item ? open.filter((i) => matches(i, item)) : open.length === 1 ? open : []
  if (picked.length !== 1) return { order_id: order.id, display_id: order.display_id, returnable: open }

  const line = { ...picked[0], quantity: Math.min(Math.max(1, input.quantity ?? 1), picked[0].quantity) }
  const reason = await reasonFor(container, input.reason)
  const unfulfilled = order.items
    .filter((i) => i.id === line.id)
    .map((i) => ({ id: i.id, quantity: Number(i.quantity) - Number(i.detail?.fulfilled_quantity ?? 0) }))
    .filter((i) => i.quantity > 0)
  return {
    order_id: order.id,
    unfulfilled,
    display_id: order.display_id,
    items: [line],
    reason: { value: reason.value, label: reason.label },
    refund: {
      amount: (Number(line.unit_price) * line.quantity).toFixed(2),
      currency: order.currency_code.toUpperCase(),
      to: REFUND_TO,
    },
    method: METHOD,
    window_days: days,
    return_by: returnBy.toISOString().slice(0, 10),
  }
}

export const isQuote = (q: ReturnQuote | ReturnChoice): q is ReturnQuote => "items" in q

export const describeReturn = (q: ReturnQuote) => {
  const lines = q.items.map((i) => `${i.quantity} x ${i.title}${i.variant ? ` (${i.variant})` : ""}`).join(", ")
  return (
    `Return ${lines} from order #${q.display_id}, reason: ${q.reason.label}. ` +
    `Refund ${formatMajor(q.refund.amount, q.refund.currency)} to ${q.refund.to} once the item arrives. ${q.method}, return by ${q.return_by}.`
  )
}

/** Seeded demo orders were never checked out, so their stock was never reserved; fulfilment needs it. */
async function reserveIfMissing(container: MedusaContainer, orderId: string, lines: Array<{ id: string; quantity: number }>) {
  const inventory = container.resolve(Modules.INVENTORY)
  const ids = lines.map((l) => l.id)
  const reserved = new Set((await inventory.listReservationItems({ line_item_id: ids })).map((r) => r.line_item_id))
  const missing = lines.filter((l) => !reserved.has(l.id))
  if (!missing.length) return
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["items.id", "items.variant.inventory_items.inventory_item_id"],
    filters: { id: orderId },
  })
  const { data: locations } = await query.graph({ entity: "stock_location", fields: ["id"] })
  const items = (orders[0]?.items ?? []) as Array<{ id: string; variant?: { inventory_items?: Array<{ inventory_item_id: string }> } }>
  const rows = missing.flatMap((l) => {
    const inventoryItemId = items.find((i) => i.id === l.id)?.variant?.inventory_items?.[0]?.inventory_item_id
    return inventoryItemId && locations[0]
      ? [{ line_item_id: l.id, inventory_item_id: inventoryItemId, location_id: locations[0].id, quantity: l.quantity }]
      : []
  })
  if (rows.length) await inventory.createReservationItems(rows)
}

/** Requests the return in Medusa (return requested, label issued). Returns the return's id and number. */
export async function placeReturn(container: MedusaContainer, quote: ReturnQuote) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data: options } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "rules.attribute", "rules.value"],
  })
  const option = options.find((o) =>
    o.rules?.some((r) => r?.attribute === "is_return" && String(r.value) === "true")
  )
  if (!option) throw invalid("Returns aren't set up yet (run the catalog seed).")
  // Demo shortcut: nothing ships in this store, so an unfulfilled item is fulfilled first
  // (Medusa only returns fulfilled quantities).
  if (quote.unfulfilled.length) {
    await reserveIfMissing(container, quote.order_id, quote.unfulfilled)
    await createOrderFulfillmentWorkflow(container).run({
      input: { order_id: quote.order_id, items: quote.unfulfilled },
    })
  }
  const reasons = await container.resolve(Modules.ORDER).listReturnReasons({ value: quote.reason.value })
  const { result } = await createAndCompleteReturnOrderWorkflow(container).run({
    input: {
      order_id: quote.order_id,
      items: quote.items.map((i) => ({ id: i.id, quantity: i.quantity, reason_id: reasons[0]?.id })),
      return_shipping: { option_id: option.id },
    },
  })
  const { data } = await query.graph({ entity: "return", fields: ["id", "display_id"], filters: { id: result.id } })
  return { return_id: result.id, display_id: (data[0]?.display_id as number | undefined) ?? undefined }
}
