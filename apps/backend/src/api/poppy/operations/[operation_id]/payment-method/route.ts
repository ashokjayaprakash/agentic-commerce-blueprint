import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { attachPaymentMethod } from "../../../../../lib/poppy/operations"
import { PoppyHttpError } from "../../../../../lib/poppy/session"

// The Personal Agent's page posts the card the user typed into Stripe's field (a pm_… id) straight from the browser.
const cors = (res: MedusaResponse) => {
  res.setHeader("Access-Control-Allow-Origin", "http://localhost:5173")
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS")
  res.setHeader("Access-Control-Allow-Headers", "Content-Type")
}

export async function OPTIONS(_req: MedusaRequest, res: MedusaResponse) {
  cors(res)
  res.status(204).end()
}

// POST /poppy/operations/:operation_id/payment-method {payment_method}: the card for a proposed order.
export async function POST(req: MedusaRequest, res: MedusaResponse) {
  cors(res)
  try {
    const body = (req.body ?? {}) as { payment_method?: unknown }
    res.json(await attachPaymentMethod(req.params.operation_id, body.payment_method))
  } catch (error) {
    if (error instanceof PoppyHttpError) {
      res.status(error.status).json(error.body)
      return
    }
    throw error
  }
}
