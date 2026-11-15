import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { agentKeyOk, backendUrl, merchantRequestHandler } from "../../../../lib/restock/merchant-a2a"

/** POST /a2a/merchant/jsonrpc: A2A JSON-RPC endpoint of the merchant agent. Inbound distributor messages land in the run's thread. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  if (!agentKeyOk(req.headers["x-agent-key"])) {
    res.status(401).json({ type: "unauthorized" })
    return
  }
  const { UserBuilder, jsonRpcHandler } = await import("@a2a-js/sdk/server/express")
  const requestHandler = await merchantRequestHandler(req.scope, backendUrl())
  const next: MedusaNextFunction = (err?: unknown) => {
    res.status(err ? 500 : 404).json({ type: "a2a_error", message: err instanceof Error ? err.message : "not handled" })
  }
  req.url = "/" // the SDK's handler is a router that answers at its own root
  await jsonRpcHandler({ requestHandler, userBuilder: UserBuilder.noAuthentication })(req, res, next)
}
