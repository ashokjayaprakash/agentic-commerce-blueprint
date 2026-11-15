import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { saveAQuote } from "../../../../../lib/restock/engine"
import { humanDistributor } from "../../../../../lib/restock/fixtures"
import { storyline } from "../../../../../lib/storyline"
import type KiranaOpsModuleService from "../../../../../modules/kirana-ops/service"

type RunItem = { sku: string; title: string; qty: number; unit: string }

// A's page stays open while the run waits for quotes and negotiates with B.
const isOpen = (status: string) => status === "collecting" || status === "negotiating"

async function findRun(req: MedusaRequest) {
  const kirana = req.scope.resolve<KiranaOpsModuleService>("kiranaOps")
  const [run] = await kirana.listRestockRuns({ a_token: req.params.token })
  return { kirana, run }
}

/** GET /distributors/a/quotes/:token (token is the only auth) -> { store, distributor, open, submitted, tomorrow, items[] }. */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const { kirana, run } = await findRun(req)
  const human = humanDistributor()
  if (!run || !human) {
    res.status(404).json({ type: "not_found" })
    return
  }
  const submitted = (await kirana.listQuotes({ run_id: run.id, distributor_id: human.id, sent_by: "distributor" })).length > 0
  res.json({
    store: storyline.brand.storeName,
    distributor: { id: human.id, name: human.name, terms: human.terms },
    open: isOpen(run.status) && !submitted,
    submitted,
    tomorrow: new Date(Date.now() + 24 * 3600 * 1000).toISOString().slice(0, 10),
    items: (run.items as unknown as RunItem[] | null) ?? [],
  })
}

const Body = z.object({
  lines: z
    .array(
      z.object({
        sku: z.string().min(1),
        price: z.number().nonnegative(),
        delivery_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        scheme: z.string().optional(),
      })
    )
    .min(1),
})

/** POST /distributors/a/quotes/:token {lines:[{sku, price, delivery_date: YYYY-MM-DD, scheme?}]} -> 201 { received }. */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  const { run } = await findRun(req)
  if (!run) {
    res.status(404).json({ type: "not_found" })
    return
  }
  if (!isOpen(run.status)) {
    res.status(409).json({ type: "closed", message: "This quote request is closed" })
    return
  }
  const saved = await saveAQuote(
    req.scope,
    run.id,
    parsed.data.lines.map((l) => ({ ...l, delivery_date: new Date(`${l.delivery_date}T00:00:00Z`) }))
  )
  if (!saved) {
    res.status(409).json({ type: "already_sent", message: "A quote was already sent" })
    return
  }
  res.status(201).json({ received: parsed.data.lines.length })
}
