import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"

/** Consent and spend routes are for our own shopper agent only (principal set by the gateway). */
export function requireFirstParty(req: MedusaRequest, res: MedusaResponse): boolean {
  if (req.agentPrincipal?.type === "first_party") return true
  res.status(403).json({ type: "first_party_only" })
  return false
}
