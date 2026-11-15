import { readFileSync, readdirSync } from "node:fs"
import { resolve } from "node:path"
import type { MedusaContainer } from "@medusajs/framework/types"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { storyline } from "../storyline"

export type DistributorItem = {
  listPrice: number
  floorPrice: number
  deliveryDays: number
  stock: number
  scheme?: string
  truckPrice?: number
  truckDays?: number
}

/** One `fixtures/distributors/<id>.json`: everything a distributor agent knows (prices, floors, stock, terms, persona). */
export type Distributor = {
  id: string
  name: string
  kind: "local" | "wholesale"
  persona: string
  terms: string
  creditDays: number
  poNeedsApproval: boolean
  llmTimeoutSec: number
  items: Record<string, DistributorItem>
  upsell?: { sku: string; qty: number; listPrice: number; discountPct: number }
}

/** Merchant agent data (`fixtures/merchant-agent.json`): persona, language model timeout, speech phrases. */
export type MerchantAgentFixture = {
  persona: string
  llmTimeoutSec: number
  waitMarginSec: number
  speech: { total: string; skippedUpsell: string; ask: string; outsideMandate: string }
}

export type CatalogFixture = {
  /** Spoken filler words the item resolver ignores ("irukka", "kudunga"). */
  fillerWords?: string[]
  products: {
    title: string
    variants: { sku: string; stock: number; lostSalesThisWeek?: number }[]
  }[]
}

export const fixture = <T>(name: string): T =>
  JSON.parse(readFileSync(resolve(process.cwd(), "../../storylines", storyline.id, "fixtures", name), "utf8")) as T

export const loadDistributors = (): Distributor[] => {
  const dir = resolve(process.cwd(), "../../storylines", storyline.id, "fixtures", "distributors")
  return readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(resolve(dir, f), "utf8")) as Distributor)
}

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

/** Filler words for the item resolver, from the storyline's catalog fixture. */
export const fillerWords = (): string[] => fixture<CatalogFixture>("catalog.json").fillerWords ?? []
