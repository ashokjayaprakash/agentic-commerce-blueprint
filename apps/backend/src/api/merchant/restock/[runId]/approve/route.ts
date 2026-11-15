import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { OrderError, RunStateError, placeRun, runView } from "../../../../../lib/restock/engine"
import { MandateError } from "../../../../../lib/restock/purchase-orders"
import { storyline } from "../../../../../lib/storyline"

const Body = z.object({ utterance: z.string().optional() })

const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim()} `

/**
 * POST /merchant/restock/:runId/approve {utterance?} -> { ...run view } with the purchase orders placed.
 * With an utterance it must contain one of the storyline's `voice.yesWords` ("Aamaa"); without, it is the button.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  const { utterance } = parsed.data
  if (utterance !== undefined) {
    const said = words(utterance)
    if (!(storyline.voice?.yesWords ?? []).some((w) => said.includes(words(w)))) {
      res.status(422).json({ type: "not_approved", message: "Utterance is not a yes" })
      return
    }
  }
  try {
    await placeRun(req.scope, req.params.runId, utterance !== undefined ? `voice: ${utterance}` : "button")
  } catch (err) {
    if (err instanceof RunStateError) {
      res.status(409).json({ type: "invalid_state", message: err.message })
    } else if (err instanceof OrderError) {
      res.status(502).json({ type: "order_failed", message: err.message })
    } else if (err instanceof MandateError) {
      res.status(403).json({ type: "mandate_violation", problems: err.check.problems })
    } else {
      res.status(404).json({ type: "not_found" })
    }
    return
  }
  res.json(await runView(req.scope, req.params.runId))
}
