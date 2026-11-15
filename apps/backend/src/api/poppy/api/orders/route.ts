import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { proposeOrder } from "../../../../lib/poppy/operations"
import { requireSession, withPoppy } from "../../../../lib/poppy/session"

const OrderBody = z.object({
  items: z.array(z.object({ variant_id: z.string().min(1), quantity: z.number().int().min(1) })).min(1),
  shipping_address: z.object({
    first_name: z.string().min(1),
    last_name: z.string().min(1),
    street_address: z.string().min(1),
    address_locality: z.string().min(1),
    postal_code: z.string().min(1),
    address_country: z.string().length(2),
  }).optional(),
})

// POST /poppy/api/orders: proposeOrder. 202 with an operation the user approves in the agent.
export const POST = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  const parsed = OrderBody.safeParse(req.body)
  const key = req.headers["idempotency-key"]
  if (!parsed.success || typeof key !== "string" || !key) {
    res.status(400).json({ error: "invalid_request" })
    return
  }
  const operation = await proposeOrder(req, session, parsed.data, key)
  res.status(202).json({ operation })
})
