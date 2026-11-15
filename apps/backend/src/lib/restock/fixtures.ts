import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import type { BItem } from "./negotiate"
import { storyline } from "../storyline"

export type HumanDistributor = {
  id: string
  name: string
  kind: "human"
  creditDays: number
  terms: string
  scripted: Record<string, { price: number; deliveryDays: number; scheme?: string }>
}

export type AgentDistributor = {
  id: string
  name: string
  kind: "agent"
  creditDays: number
  terms: string
  items: Record<string, BItem>
  upsell?: { sku: string; qty: number; discountPct: number }
}

export type Distributor = HumanDistributor | AgentDistributor

export type CatalogFixture = {
  products: {
    title: string
    variants: { sku: string; stock: number; lostSalesThisWeek?: number }[]
  }[]
}

export const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(resolve(process.cwd(), "../../storylines", storyline.id, "fixtures", name), "utf8")) as T

export const loadDistributors = (): Distributor[] => fixture<Distributor[]>("distributors.json")

export const agentDistributor = (): AgentDistributor | undefined =>
  loadDistributors().find((d): d is AgentDistributor => d.kind === "agent")

export const humanDistributor = (): HumanDistributor | undefined =>
  loadDistributors().find((d): d is HumanDistributor => d.kind === "human")

/** One lost_sale row per `lostSalesThisWeek`, spread over the last week. Only the missing seeded rows are added. */
export async function seedLostSales(container: MedusaContainer, catalog: CatalogFixture, log: (m: string) => void) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const kirana = container.resolve<KiranaOpsModuleService>("kiranaOps")
  for (const p of catalog.products) {
    for (const v of p.variants.filter((x) => x.lostSalesThisWeek)) {
      const {
        data: [variant],
      } = await query.graph({ entity: "product_variant", fields: ["id"], filters: { sku: v.sku } })
      if (!variant) continue
      const seeded = await kirana.listLostSales({ variant_id: variant.id, requested_text: p.title })
      const missing = v.lostSalesThisWeek! - seeded.length
      if (missing > 0) {
        const now = Date.now()
        await kirana.createLostSales(
          Array.from({ length: missing }, (_, i) => ({
            variant_id: variant.id,
            requested_text: p.title,
            qty: 1,
            ts: new Date(now - (seeded.length + i + 1) * 24 * 3600 * 1000),
          }))
        )
        log(`${missing} lost sales seeded for ${v.sku}`)
      }
    }
  }
}
