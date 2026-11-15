import type { MedusaRequest } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"

type WithResult = { result?: { data?: Record<string, unknown> } | null }

/**
 * Adds Medusa's `display_id` (the customer-facing order number) to a succeeded
 * operation's `result.data`, next to `order_id`. Any other body is returned as is.
 */
export async function withDisplayId<T extends object>(req: MedusaRequest, body: T): Promise<T> {
  const data = (body as WithResult).result?.data
  const orderId = data?.order_id
  if (!data || typeof orderId !== "string") return body
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data: orders } = await query.graph({
    entity: "order",
    fields: ["id", "display_id"],
    filters: { id: orderId },
  })
  const displayId = orders[0]?.display_id ?? null
  return { ...body, result: { ...(body as WithResult).result, data: { ...data, display_id: displayId } } }
}
