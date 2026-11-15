import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { proposeReturn } from "../../../../lib/poppy/operations"
import { requireSession, withPoppy } from "../../../../lib/poppy/session"

const ReturnBody = z.object({
  item: z.string().min(1),
  order: z.union([z.string(), z.number()]).optional(),
  quantity: z.number().int().min(1).optional(),
  reason: z.string().optional(),
})

// POST /poppy/api/returns: proposeReturn. 202 with an operation the user approves in the agent.
export const POST = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  const session = await requireSession(req, { scopes: ["checkout.complete"] })
  const parsed = ReturnBody.safeParse(req.body)
  const key = req.headers["idempotency-key"]
  if (!parsed.success || typeof key !== "string" || !key) {
    res.status(400).json({ error: "invalid_request" })
    return
  }
  const { order, ...rest } = parsed.data
  const operation = await proposeReturn(req, session, { ...rest, order: order === undefined ? undefined : String(order) }, key)
  res.status(202).json({ operation })
})
