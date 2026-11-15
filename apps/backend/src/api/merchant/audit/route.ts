import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type AgentTrustModuleService from "../../../modules/agent-trust/service"

/** GET /merchant/audit?since=<ISO time>&limit=<n, max 200> -> { events: AuditEvent[] }, oldest first. Read-only. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const since = typeof req.query.since === "string" ? new Date(req.query.since) : undefined
  if (since && Number.isNaN(since.getTime())) {
    res.status(400).json({ type: "invalid_request", message: "since must be an ISO time" })
    return
  }
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 200)
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  const events = await trust.listAuditEvents(since ? { ts: { $gt: since } } : {}, {
    order: { ts: since ? "ASC" : "DESC" },
    take: limit,
  })
  res.json({ events: since ? events : events.reverse() })
}
