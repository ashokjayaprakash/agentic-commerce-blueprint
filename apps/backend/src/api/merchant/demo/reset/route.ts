import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { resetDemo } from "../../../../lib/restock/reset"

/** POST /merchant/demo/reset -> { reset: true }. Stock, reservations, open POS carts, lost sales, restock data. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  await resetDemo(req.scope)
  res.json({ reset: true })
}
