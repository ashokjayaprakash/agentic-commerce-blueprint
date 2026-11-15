import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { loadDistributors } from "../../../../lib/restock/fixtures"
import { getRestockSettings, saveRestockSettings } from "../../../../lib/restock/settings"

const num = z.number().positive()
const Patch = z.object({
  reorderDays: num.optional(),
  trendBandPct: z.number().min(0).optional(),
  negotiation: z.object({ maxRounds: num.int().optional(), openingDiscountPct: z.number().min(0).optional() }).optional(),
  mandate: z
    .object({
      weeklyLimit: num.optional(),
      periodDays: num.int().optional(),
      approvalAbove: z.number().min(0).optional(),
      distributors: z.array(z.string()).optional(),
    })
    .optional(),
})

/** The distributors the owner can approve: the storyline's list, else just the ones already approved. */
async function knownDistributors(c: MedusaRequest["scope"]) {
  const approved = (await getRestockSettings(c)).mandate.distributors
  try {
    const all = loadDistributors().map((d) => ({ id: d.id, name: d.name }))
    if (all.length) return all
  } catch {
    // fixtures unreadable: fall back to the approved list
  }
  return approved.map((id) => ({ id, name: id }))
}

/** GET /admin/restock/settings -> { settings, distributors: [{id, name}] } (Admin session). */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  res.json({ settings: await getRestockSettings(req.scope), distributors: await knownDistributors(req.scope) })
}

/** POST /admin/restock/settings (a partial RestockSettings) -> { settings }. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Patch.safeParse(req.body ?? {})
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  res.json({ settings: await saveRestockSettings(req.scope, parsed.data) })
}
