import { authenticate } from "@medusajs/framework/http"
import type { AuthenticatedMedusaRequest, MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { isFirstPartyKey } from "./agent-gateway"
import { posChannelId } from "./pos-channel"
import { storyline } from "./storyline"

// Admin session or bearer token; unauthenticated callers fall through so we can answer 401 ourselves.
const adminSession = authenticate("user", ["session", "bearer"], { allowUnauthenticated: true })

/**
 * Merchant routes (/merchant/*) belong to storylines with a POS channel. The caller sends either
 * `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` (the counter agent), the POS publishable key
 * (`x-publishable-api-key`, the counter UI) or a Medusa Admin session (the Restock admin page).
 * Anything else is refused.
 */
export async function merchantAuth(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (!storyline.channels.includes("pos")) {
    res.status(404).json({ type: "not_found" })
    return
  }
  if (isFirstPartyKey(req) || (await posChannelId(req))) {
    next()
    return
  }
  adminSession(req, res, () => {
    if ((req as AuthenticatedMedusaRequest).auth_context?.actor_id) {
      next()
      return
    }
    res.status(401).json({ type: "unauthorized" })
  })
}

/** The distributor routes exist only for storylines with a POS channel; each route checks its own token. */
export function posOnly(_req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  if (!storyline.channels.includes("pos")) {
    res.status(404).json({ type: "not_found" })
    return
  }
  next()
}
