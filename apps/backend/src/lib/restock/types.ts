export type Trend = "rising" | "falling" | "stable" | "unknown"

/** An item the restock run wants to buy. `qty` is in purchase units (bags for sugar). */
export type RestockItem = {
  variant_id: string
  sku: string
  title: string
  qty: number
  unit: string
  available: number
  avgDailySales: number
  daysLeft: number
  trend: Trend
  lostSalesWeek: number
}

/** A distributor's price for one item, as the engine sees it. */
export type Offer = {
  distributor_id: string
  distributor_name: string
  sku: string
  unit_price: number
  delivery_days: number
  scheme?: string
  credit_days: number
  terms: string
  /** list: the normal price; truck: a later, cheaper delivery; quote: a price a person approved */
  kind: "list" | "truck" | "quote"
}

export type Decision = {
  sku: string
  variant_id: string
  title: string
  qty: number
  free_qty: number
  unit: string
  distributor_id: string
  distributor_name: string
  unit_price: number
  delivery_days: number
  scheme?: string
  credit_days: number
  terms: string
  line_total: number
  /** Money saved against buying now from the fastest offer (falling prices only). */
  saving: number
  reason: string
}

export type Skipped = { sku: string; title: string; reason: string }

export type DecideResult = { decisions: Decision[]; skipped: Skipped[] }

export type Mandate = { weeklyLimit: number; periodDays: number; approvalAbove: number; distributors: string[] }

export type MandateCheck = {
  ok: boolean
  needsApproval: boolean
  total: number
  weekPlaced: number
  weeklyLimit: number
  approvalAbove: number
  problems: string[]
}

export type UpsellDecision = {
  sku: string
  title: string
  qty: number
  unit_price: number
  total: number
  days_left: number
  accepted: boolean
  reason: string
}

/** The `json` model type is typed as an object; our lists and results are plain JSON. */
export const json = (v: unknown) => v as Record<string, unknown>
