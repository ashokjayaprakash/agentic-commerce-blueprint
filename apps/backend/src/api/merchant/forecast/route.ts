import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { daysLeft, loadShop, priceTrend } from "../../../lib/kirana/catalog"
import { getRestockSettings } from "../../../lib/restock/settings"
import type KiranaOpsModuleService from "../../../modules/kirana-ops/service"

const DAY_MS = 24 * 3600 * 1000

/**
 * GET /merchant/forecast[?variant_id=] -> { items: [{ variant_id, sku, title, short, avgDailySales, available,
 * daysLeft, trend, lostSalesWeek }] } for every variant with sales stats, or the one asked for.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const variantId = typeof req.query.variant_id === "string" ? req.query.variant_id : undefined
  const shop = (await loadShop(req.scope)).filter((v) => (variantId ? v.variant_id === variantId : v.avgDailySales > 0))
  const { trendBandPct, mandate } = await getRestockSettings(req.scope)
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const lost = await kirana.listLostSales({ ts: { $gte: new Date(Date.now() - mandate.periodDays * DAY_MS) } })
  const items = shop.map((v) => ({
    variant_id: v.variant_id,
    sku: v.sku,
    title: v.title,
    avgDailySales: v.avgDailySales,
    available: v.available,
    daysLeft: daysLeft(v.available, v.avgDailySales),
    trend: priceTrend(v.purchasePrices, trendBandPct),
    lostSalesWeek: lost.filter((l) => l.variant_id === v.variant_id).length,
  }))
  if (variantId && !items.length) {
    res.status(404).json({ type: "not_found" })
    return
  }
  res.json({ items })
}
