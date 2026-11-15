import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { z } from "zod"
import { MandateError, createPurchaseOrder } from "../../../lib/restock/purchase-orders"

const Body = z.object({
  run_id: z.string().min(1),
  distributor_id: z.string().min(1),
  lines: z
    .array(
      z.object({
        variant_id: z.string().min(1),
        qty: z.number().int().positive(),
        unit_price: z.number().nonnegative(),
        free_qty: z.number().int().nonnegative().optional(),
      })
    )
    .min(1),
  delivery_date: z.string().datetime({ offset: true }).or(z.string().regex(/^\d{4}-\d{2}-\d{2}$/)),
})

/**
 * POST /merchant/purchase-orders {run_id, distributor_id, lines[{variant_id, qty, unit_price, free_qty?}],
 * delivery_date} -> 201 { purchase_order, approval_required }. Mandate check: approved distributor and the week's
 * placed orders plus this one within the weekly limit (else 403 mandate_violation); a run over the approval
 * threshold stays `proposed` until the run is approved.
 */
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ type: "invalid_request", message: parsed.error.message })
    return
  }
  try {
    const { po, approval_required } = await createPurchaseOrder(req.scope, {
      run_id: parsed.data.run_id,
      distributor_id: parsed.data.distributor_id,
      lines: parsed.data.lines,
      delivery_date: new Date(parsed.data.delivery_date),
    })
    res.status(201).json({ purchase_order: po, approval_required })
  } catch (err) {
    if (err instanceof MandateError) {
      res.status(403).json({ type: "mandate_violation", problems: err.check.problems })
      return
    }
    res.status(404).json({ type: "not_found", message: "Unknown run" })
  }
}
