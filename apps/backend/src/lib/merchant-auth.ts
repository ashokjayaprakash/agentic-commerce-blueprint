import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { isFirstPartyKey } from "./agent-gateway"
import { posChannelId } from "./pos-channel"
import { storyline } from "./storyline"

/**
 * Merchant routes (/merchant/*) belong to storylines with a POS channel. The caller sends either
 * `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` (the counter agent) or the POS publishable key
 * (`x-publishable-api-key`, the counter UI). Anything else is refused.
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
  res.status(401).json({ type: "unauthorized" })
}
