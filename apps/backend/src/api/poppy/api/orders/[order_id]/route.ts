import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { readOrder } from "../../../../../lib/poppy/operations"
import { requireSession, withPoppy } from "../../../../../lib/poppy/session"

// GET /poppy/api/orders/:order_id: getOrder, for the Session's customer only.
export const GET = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  const order = await readOrder(req, session, req.params.order_id)
  if (!order) {
    res.status(404).json({ error: "order_not_found" })
    return
  }
  res.json({ order })
})
