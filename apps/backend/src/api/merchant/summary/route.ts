import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { daysLeft, loadShop } from "../../../lib/kirana/catalog"
import { getRestockSettings } from "../../../lib/restock/settings"
import type KiranaOpsModuleService from "../../../modules/kirana-ops/service"

const DAY_MS = 24 * 3600 * 1000

/**
 * GET /merchant/summary -> the owner's brief: sales today and bills (orders on the POS channel since local midnight),
 * missed asks (lost sales in the mandate period), items at or under the reorder days, open approvals, and the
 * period spend (placed purchase orders in the period) against the spending limit. Settings from `getRestockSettings`.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const settings = await getRestockSettings(req.scope)
  const { periodDays, weeklyLimit, approvalAbove } = settings.mandate
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const since = new Date(Date.now() - periodDays * DAY_MS)
  const midnight = new Date()
  midnight.setHours(0, 0, 0, 0)

  const { data: channels } = await query.graph({ entity: "sales_channel", fields: ["id", "metadata"] })
  const pos = channels.find((c) => c.metadata?.channel === "pos")
  const { data: orders } = pos
    ? await query.graph({
        entity: "order",
        fields: ["id", "total"],
        filters: { sales_channel_id: pos.id, created_at: { $gte: midnight } },
        pagination: { take: 1000 },
      })
    : { data: [] }

  const lost = await kirana.listLostSales({ ts: { $gte: since } })
  const shop = await loadShop(req.scope)
  const needRestock = shop.filter((v) => {
    const d = daysLeft(v.available, v.avgDailySales)
    return d !== null && d <= settings.reorderDays
  })
  const open = await kirana.listRestockRuns({ status: "awaiting_approval" })
  const placed = await kirana.listPurchaseOrders({ status: "placed", created_at: { $gte: since } })

  res.json({
    sales_today: orders.reduce((n, o) => n + Number(o.total ?? 0), 0),
    bills_today: orders.length,
    missed_asks: lost.length,
    restock_items: needRestock.map((v) => ({ sku: v.sku, title: v.title, days_left: daysLeft(v.available, v.avgDailySales) })),
    open_approvals: open.length,
    period_days: periodDays,
    period_spend: placed.reduce((n, p) => n + Number(p.total), 0),
    spending_limit: weeklyLimit,
    approval_above: approvalAbove,
    reorder_days: settings.reorderDays,
  })
}
