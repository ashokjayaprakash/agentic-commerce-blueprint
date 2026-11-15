import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { agentDistributor } from "../../../../lib/restock/fixtures"
import { bOffer } from "../../../../lib/restock/negotiate"

const Body = z.object({
  items: z.array(z.object({ sku: z.string().min(1), qty: z.number().positive().optional(), wait_days: z.number().nonnegative().optional() })).min(1),
})

/**
 * POST /distributors/b/offers {items:[{sku, qty?, wait_days?}]} -> { distributor_id, offers[{sku, unit_price,
 * delivery_days, kind: list|truck, counterable}] }. `wait_days` = how long the buyer can wait: the truck price is
 * offered when the truck arrives within it. Distributor B is a simulated agent with fixed pricing (TRD 9.4).
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  const b = agentDistributor()
  if (!parsed.success || !b) {
    res.status(400).json({ type: "invalid_request", message: parsed.success ? "no agent distributor" : parsed.error.message })
    return
  }
  const offers = parsed.data.items.flatMap((i) => {
    const fx = b.items[i.sku]
    return fx ? [{ sku: i.sku, ...bOffer(fx, i.wait_days) }] : []
  })
  res.json({ distributor_id: b.id, terms: b.terms, offers })
}
