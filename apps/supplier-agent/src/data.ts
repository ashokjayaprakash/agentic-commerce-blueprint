import { readFileSync } from "node:fs"
import { resolve } from "node:path"

export type DistributorItem = {
  listPrice: number
  floorPrice: number
  deliveryDays: number
  stock: number
  scheme?: string
  truckPrice?: number
  truckDays?: number
}

/** `storylines/<id>/fixtures/distributors/<id>.json`: everything this agent knows. No prices live in code. */
export type Distributor = {
  id: string
  name: string
  kind: "local" | "wholesale"
  persona: string
  terms: string
  creditDays: number
  approval: { requiresApproval: boolean; approvalTimeoutSec: number }
  llmTimeoutSec: number
  items: Record<string, DistributorItem>
  upsell?: { sku: string; qty: number; listPrice: number; discountPct: number }
}

export const storylineId = process.env.STORYLINE ?? "kirana-inr"

export function loadDistributor(id: string): Distributor {
  const file = resolve(process.cwd(), "../../storylines", storylineId, "fixtures", "distributors", `${id}.json`)
  return JSON.parse(readFileSync(file, "utf8")) as Distributor
}

// Bodies of the A2A messages (TRD 16.2). Every request carries `skill`.
export type QuoteItem = { sku: string; title?: string; qty: number; unit?: string; needByDays: number }
export type Offer = {
  sku: string
  unit_price: number
  delivery_days: number
  scheme?: string
  credit_days: number
  terms: string
  kind: "list" | "truck" | "quote"
}
export type Upsell = { sku: string; qty: number; unit_price: number }
export type OrderLine = { sku: string; qty: number; unit_price: number; free_qty?: number }
