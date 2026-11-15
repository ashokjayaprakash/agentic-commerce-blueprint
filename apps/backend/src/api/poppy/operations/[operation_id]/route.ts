import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ownedOperation } from "../../../../lib/poppy/operations"
import { withDisplayId } from "../../with-display-id"
import { requireSession, withPoppy } from "../../../../lib/poppy/session"

// GET /poppy/operations/:operation_id (Operations 6).
export const GET = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  res.json(await withDisplayId(req, ownedOperation(session, req.params.operation_id).operation))
})
