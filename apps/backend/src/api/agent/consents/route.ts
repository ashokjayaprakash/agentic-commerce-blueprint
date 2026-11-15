import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { requireFirstParty } from "../../../lib/agent-first-party"
import type AgentTrustModuleService from "../../../modules/agent-trust/service"

const RecordConsent = z.object({
  customer_email: z.string().email(),
  payment_method_ref: z.string().min(1),
  amount_minor: z.number().int().nonnegative(),
  currency: z.string().min(3),
  checkout_ref: z.string().min(1),
})

export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!requireFirstParty(req, res)) return
  const parsed = RecordConsent.safeParse(req.body)
  if (!parsed.success) return void res.status(400).json({ type: "invalid_body" })
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  const consent = await trust.recordConsent({
    ...parsed.data,
    principal_type: "first_party",
  })
  res.status(201).json({ id: consent.id })
}

export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!requireFirstParty(req, res)) return
  const email = String(req.query.customer_email ?? "")
  if (!email) return void res.status(400).json({ type: "customer_email_required" })
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  res.json(await trust.consentsFor(email))
}
