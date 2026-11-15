import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { requireFirstParty } from "../../../lib/agent-first-party"
import type AgentTrustModuleService from "../../../modules/agent-trust/service"

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!requireFirstParty(req, res)) return
  const email = String(req.query.customer_email ?? "")
  if (!email) return void res.status(400).json({ type: "customer_email_required" })
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  res.json({ customer_email: email, spent_minor: await trust.spentLast24hMinor(email) })
}
