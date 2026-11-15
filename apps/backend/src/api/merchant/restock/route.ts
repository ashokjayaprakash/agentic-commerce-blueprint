import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { startRun } from "../../../lib/restock/engine"
import type KiranaOpsModuleService from "../../../modules/kirana-ops/service"

/**
 * POST /merchant/restock -> 202 { run_id, status }. The run continues in the background (quotes from the distributor
 * agents over A2A, bargaining, decisions); poll GET /merchant/restock/:runId until `awaiting_approval`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const run = await startRun(req.scope)
  res.status(202).json({ run_id: run.id, status: run.status })
}

/** GET /merchant/restock -> { runs: [{ run_id, status, created_at }] }, newest first (last 5). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const runs = await kirana.listRestockRuns({}, { order: { created_at: "DESC" }, take: 5 })
  res.json({ runs: runs.map((r) => ({ run_id: r.id, status: r.status, created_at: r.created_at })) })
}
