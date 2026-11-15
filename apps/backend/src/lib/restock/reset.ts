import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils"
import type AgentTrustModuleService from "../../modules/agent-trust/service"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { storyline } from "../storyline"
import { resetAgents } from "./a2a"
import { type CatalogFixture, fixture, seedLostSales } from "./fixtures"

const DEMO_ACTORS = ["counter", "procurement", "distributor", "distributor-a", "distributor-b"]

/**
 * Demo reset (TRD 10): stock back to the fixture values, reservations and open POS carts cleared, lost sales
 * re-seeded, restock tables and the demo audit events emptied, every distributor agent reset.
 */
export async function resetDemo(c: MedusaContainer) {
  const query = c.resolve(ContainerRegistrationKeys.QUERY)
  const inventory = c.resolve(Modules.INVENTORY)
  const kirana = c.resolve<KiranaOpsModuleService>("kiranaOps")
  const trust = c.resolve<AgentTrustModuleService>("agentTrust")
  const catalog = fixture<CatalogFixture>("catalog.json")

  const reservations = await inventory.listReservationItems({}, { select: ["id"], take: null })
  if (reservations.length) await inventory.deleteReservationItems(reservations.map((r) => r.id))

  const stock = new Map(catalog.products.flatMap((p) => p.variants.map((v) => [v.sku, v.stock] as const)))
  const items = await inventory.listInventoryItems({ sku: [...stock.keys()] }, { take: null })
  const levels = await inventory.listInventoryLevels({ inventory_item_id: items.map((i) => i.id) }, { take: null })
  const skuOf = new Map(items.map((i) => [i.id, i.sku!]))
  await inventory.updateInventoryLevels(
    levels.map((l) => ({
      inventory_item_id: l.inventory_item_id,
      location_id: l.location_id,
      stocked_quantity: stock.get(skuOf.get(l.inventory_item_id)!) ?? 0,
    }))
  )

  const { data: channels } = await query.graph({ entity: "sales_channel", fields: ["id", "metadata"] })
  const pos = channels.find((ch) => (ch.metadata as Record<string, unknown> | null)?.channel === "pos")
  if (pos) {
    const { data: carts } = await query.graph({
      entity: "cart",
      fields: ["id"],
      filters: { sales_channel_id: pos.id, completed_at: null },
      pagination: { take: 1000 },
    })
    if (carts.length) await c.resolve(Modules.CART).softDeleteCarts(carts.map((x) => x.id))
  }

  const ids = async (rows: Promise<{ id: string }[]>) => (await rows).map((r) => r.id)
  await kirana.deleteLostSales(await ids(kirana.listLostSales({}, { select: ["id"], take: null })))
  await kirana.deleteQuotes(await ids(kirana.listQuotes({}, { select: ["id"], take: null })))
  await kirana.deletePurchaseOrders(await ids(kirana.listPurchaseOrders({}, { select: ["id"], take: null })))
  await kirana.deleteRestockRuns(await ids(kirana.listRestockRuns({}, { select: ["id"], take: null })))
  await trust.deleteAuditEvents(
    await ids(trust.listAuditEvents({ agent_client_id: DEMO_ACTORS }, { select: ["id"], take: null }))
  )
  await seedLostSales(c, catalog, () => {})
  await resetAgents()
  return { storyline: storyline.id }
}
