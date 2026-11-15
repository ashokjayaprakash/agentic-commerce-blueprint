import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { confirmOperation } from "../../../../../lib/poppy/operations"
import { withDisplayId } from "../../../with-display-id"
import { requireSession, withPoppy } from "../../../../../lib/poppy/session"

// POST /poppy/operations/:operation_id/confirm (Operations 5.2).
export const POST = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  const result = await confirmOperation(req, session, req.params.operation_id, (req.body ?? {}) as Record<string, unknown>)
  res.status(result.status).json(await withDisplayId(req, result.body))
})
