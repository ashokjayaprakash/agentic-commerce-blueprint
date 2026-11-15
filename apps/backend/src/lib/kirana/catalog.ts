import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { storyline } from "../storyline"
import type { Candidate } from "./resolve"

export type ShopVariant = Candidate & {
  avgDailySales: number
  purchasePrices: number[]
  reorderQty: number
  purchaseUnit?: string
}

type Row = {
  id: string
  sku?: string | null
  title: string
  metadata?: Record<string, unknown> | null
  prices?: Array<{ amount: number; currency_code: string } | null> | null
  product?: {
    title: string
    metadata?: Record<string, unknown> | null
    categories?: Array<{ name: string } | null> | null
  } | null
  inventory_items?: Array<{
    inventory?: {
      location_levels?: Array<{ stocked_quantity?: number | null; reserved_quantity?: number | null } | null> | null
    } | null
  } | null> | null
}

const nums = (v: unknown): number[] => (Array.isArray(v) ? v.filter((n): n is number => typeof n === "number") : [])

/** Every variant with price, `available` (stocked minus reserved, all locations) and the kirana metadata. */
export async function loadShop(container: MedusaContainer): Promise<ShopVariant[]> {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "product_variant",
    fields: [
      "id",
      "sku",
      "title",
      "metadata",
      "prices.amount",
      "prices.currency_code",
      "product.title",
      "product.metadata",
      "product.categories.name",
      "inventory_items.inventory.location_levels.stocked_quantity",
      "inventory_items.inventory.location_levels.reserved_quantity",
    ],
    pagination: { take: 1000 },
  })
  return (data as unknown as Row[]).map((v) => {
    const levels = (v.inventory_items ?? []).flatMap((i) => i?.inventory?.location_levels ?? [])
    const available = levels.reduce((n, l) => n + (l?.stocked_quantity ?? 0) - (l?.reserved_quantity ?? 0), 0)
    const pm = v.product?.metadata ?? {}
    const vm = v.metadata ?? {}
    return {
      variant_id: v.id,
      sku: v.sku ?? "",
      title: v.product?.title ?? v.title,
      unit: v.title,
      price: v.prices?.find((p) => p?.currency_code === storyline.region.currencyCode)?.amount ?? 0,
      available,
      salesShare: typeof vm.salesShare === "number" ? vm.salesShare : 0,
      group: typeof pm.group === "string" ? pm.group : undefined,
      category: v.product?.categories?.[0]?.name,
      aliases: Array.isArray(pm.aliases) ? pm.aliases.filter((a): a is string => typeof a === "string") : [],
      avgDailySales: typeof vm.avgDailySales === "number" ? vm.avgDailySales : 0,
      purchasePrices: nums(vm.purchasePrices),
      reorderQty: typeof vm.reorderQty === "number" ? vm.reorderQty : 0,
      purchaseUnit: typeof vm.purchaseUnit === "string" ? vm.purchaseUnit : undefined,
    }
  })
}

export type Trend = "rising" | "falling" | "stable" | "unknown"

/** Last purchase price against the first; within +-`bandPct` percent is stable. */
export function priceTrend(prices: number[], bandPct: number): Trend {
  if (prices.length < 2 || !prices[0]) return "unknown"
  const change = prices[prices.length - 1] / prices[0] - 1
  const band = bandPct / 100
  return change > band ? "rising" : change < -band ? "falling" : "stable"
}

/** Whole days the stock lasts at the average daily sales; null when nothing is sold. */
export function daysLeft(available: number, avgDailySales: number): number | null {
  return avgDailySales > 0 ? Math.floor(Math.max(0, available) / avgDailySales) : null
}
