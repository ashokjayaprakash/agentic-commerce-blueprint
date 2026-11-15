import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { cancelOperation } from "../../../../../lib/poppy/operations"
import { requireSession, withPoppy } from "../../../../../lib/poppy/session"

// POST /poppy/operations/:operation_id/cancel (Operations 7).
export const POST = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  res.json(cancelOperation(session, req.params.operation_id))
})
