import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { requireFirstParty } from "../../../../../lib/agent-first-party"
import type AgentTrustModuleService from "../../../../../modules/agent-trust/service"

const UseConsent = z.object({ spt_id: z.string().min(1), order_id: z.string().min(1) })

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!requireFirstParty(req, res)) return
  const parsed = UseConsent.safeParse(req.body)
  if (!parsed.success) return void res.status(400).json({ type: "invalid_body" })
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  res.json(await trust.markConsentUsed(req.params.id, parsed.data.spt_id, parsed.data.order_id))
}
