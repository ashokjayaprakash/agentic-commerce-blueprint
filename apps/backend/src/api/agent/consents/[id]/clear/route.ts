import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { requireFirstParty } from "../../../../../lib/agent-first-party"
import type AgentTrustModuleService from "../../../../../modules/agent-trust/service"

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!requireFirstParty(req, res)) return
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  res.json(await trust.clearConsent(req.params.id))
}
