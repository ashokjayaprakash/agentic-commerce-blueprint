import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { isFirstPartyKey } from "../../../lib/agent-gateway"
import type AgentTrustModuleService from "../../../modules/agent-trust/service"
import type KiranaOpsModuleService from "../../../modules/kirana-ops/service"

const Body = z.object({
  variant_id: z.string().min(1),
  text: z.string().min(1),
  qty: z.number().int().positive().default(1),
  substitute_variant_id: z.string().min(1).optional(),
  cart_id: z.string().min(1).optional(),
})

const WEEK_MS = 7 * 24 * 3600 * 1000

/** POST /merchant/lost-sales {variant_id, text, qty?, substitute_variant_id?, cart_id?} -> { weekCount } */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  const { variant_id, text, qty, substitute_variant_id, cart_id } = parsed.data
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const now = new Date()
  await kirana.createLostSales({
    variant_id,
    requested_text: text,
    qty,
    substitute_variant_id: substitute_variant_id ?? null,
    cart_id: cart_id ?? null,
    ts: now,
  })
  const rows = await kirana.listLostSales({ variant_id, ts: { $gte: new Date(now.getTime() - WEEK_MS) } })
  const weekCount = rows.length

  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  await trust.createAuditEvents({
    ts: now,
    request_id: null,
    principal_type: isFirstPartyKey(req) ? "first_party" : "pos",
    agent_client_id: "counter",
    action: "lost_sale.logged",
    resource: variant_id,
    outcome: "allow",
    detail: { text, qty, weekCount, reason: `${weekCount} customers asked this week` },
  })
  res.status(201).json({ weekCount })
}
