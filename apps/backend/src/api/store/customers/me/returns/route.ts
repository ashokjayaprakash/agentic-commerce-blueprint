import type { AuthenticatedMedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import { z } from "zod"
import { isQuote, placeReturn, quoteReturn } from "../../../../../lib/returns"

const Body = z.object({
  order: z.string().optional(),
  item: z.string().optional(),
  quantity: z.number().int().min(1).optional(),
  reason: z.string().optional(),
  confirm: z.boolean().optional(),
})

// POST /store/customers/me/returns: the assistant's return quote, or the return itself with confirm=true.
export async function POST(req: AuthenticatedMedusaRequest, res: MedusaResponse) {
  const parsed = Body.safeParse(req.body)
  if (!parsed.success) {
    res.status(400).json({ message: "Invalid return request" })
    return
  }
  const customer = await req.scope.resolve(Modules.CUSTOMER).retrieveCustomer(req.auth_context.actor_id)
  try {
    const quote = await quoteReturn(req.scope, customer.email, parsed.data)
    if (!parsed.data.confirm || !isQuote(quote)) {
      res.json({ quote })
      return
    }
    res.json({ quote, return: await placeReturn(req.scope, quote) })
  } catch (error) {
    if (error instanceof MedusaError) {
      res.status(422).json({ message: error.message })
      return
    }
    throw error
  }
}
