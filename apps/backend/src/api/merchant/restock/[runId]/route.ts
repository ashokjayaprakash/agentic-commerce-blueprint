import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { runView } from "../../../../lib/restock/engine"

/**
 * GET /merchant/restock/:runId -> { run_id, status, items, result: { decisions, skipped, upsell, negotiation, totals,
 * mandate }, summary_text, summary_speech, quotes[], purchase_orders[],
 * distributors[{ id, name, kind, console_url, status }], thread[{ distributor_id, from, text, at }], ... }.
 * status: collecting | negotiating | deciding | awaiting_approval | placed | cancelled.
 */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  try {
    res.json(await runView(req.scope, req.params.runId))
  } catch {
    res.status(404).json({ type: "not_found" })
  }
}
