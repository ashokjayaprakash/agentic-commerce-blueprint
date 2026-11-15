import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { agentDistributor } from "../../../../lib/restock/fixtures"
import { MAX_ROUNDS, bCounter } from "../../../../lib/restock/negotiate"

const Body = z.object({
  sku: z.string().min(1),
  price: z.number().positive(),
  round: z.number().int().min(1).max(MAX_ROUNDS),
  previous: z.number().positive(),
})

/**
 * POST /distributors/b/counter {sku, price, round (1-3), previous (B's last price)} -> { status: accepted|countered,
 * unit_price, round, upsell? }. At or above the floor B accepts; else it holds in round 1, then gives way to its
 * floor, where it adds the upsell.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  const b = agentDistributor()
  if (!parsed.success || !b) {
    res.status(400).json({ type: "invalid_request", message: parsed.success ? "no agent distributor" : parsed.error.message })
    return
  }
  const { sku, price, round, previous } = parsed.data
  const floor = b.items[sku]?.floorPrice
  if (floor === undefined) {
    res.status(400).json({ type: "invalid_request", message: "This item has no negotiable price" })
    return
  }
  const reply = bCounter(floor, previous, price, round)
  res.json({
    status: reply.status,
    unit_price: reply.unit_price,
    round,
    ...(reply.upsell && b.upsell ? { upsell: b.upsell } : {}),
  })
}
