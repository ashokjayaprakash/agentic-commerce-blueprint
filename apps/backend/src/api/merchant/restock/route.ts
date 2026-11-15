import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { startRun } from "../../../lib/restock/engine"
import type KiranaOpsModuleService from "../../../modules/kirana-ops/service"

const Body = z.object({ autoReplyA: z.boolean().default(true) })

/**
 * POST /merchant/restock {autoReplyA?: boolean (default true)} -> 202 { run_id, status, distributor_a_path }.
 * The run continues in the background; poll GET /merchant/restock/:runId until `awaiting_approval`.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  const run = await startRun(req.scope, parsed.data.autoReplyA)
  res.status(202).json({ run_id: run.id, status: run.status, distributor_a_path: `/distributor/${run.a_token}` })
}

/** GET /merchant/restock -> { runs: [{ run_id, status, created_at }] }, newest first (last 5). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const runs = await kirana.listRestockRuns({}, { order: { created_at: "DESC" }, take: 5 })
  res.json({ runs: runs.map((r) => ({ run_id: r.id, status: r.status, created_at: r.created_at })) })
}
