import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { agentKeyOk, backendUrl, merchantCard } from "../../../../lib/restock/merchant-a2a"

/** GET /a2a/merchant/card: the merchant agent's A2A card (TRD 17). Needs `x-agent-key`. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  if (!agentKeyOk(req.headers["x-agent-key"])) {
    res.status(401).json({ type: "unauthorized" })
    return
  }
  res.json(await merchantCard(backendUrl()))
}
