import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { chat } from "../../../lib/merchant-chat"

const Body = z.object({
  messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string() })).min(1),
  run_id: z.string().optional(),
})

/** POST /merchant/chat {messages, run_id?} -> { reply, run_id? } (run_id set when the chat started a restock run); 502 if the model fails. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  try {
    res.json(await chat(req.scope, parsed.data.messages, parsed.data.run_id))
  } catch (e) {
    res.status(502).json({ type: "model_error", message: e instanceof Error ? e.message : String(e) })
  }
}
