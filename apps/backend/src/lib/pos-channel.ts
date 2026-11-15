import type { MedusaNextFunction, MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import { updateCartWorkflow } from "@medusajs/medusa/core-flows"
import { walkInEmail } from "./pos"
import { storyline } from "./storyline"

/**
 * POS channel for the agentic-commerce plugin's UCP routes.
 *
 * The plugin's create-cart and create-checkout routes live outside /store, so Medusa never reads the publishable
 * key there and every cart lands in the default sales channel. A caller that sends the POS publishable key
 * (x-publishable-api-key) gets counter-sale rules instead, applied around the plugin's own handler:
 *  - before it: buyer email defaults to the walk-in customer and, on checkout create, the shipping address defaults
 *    to the store's own address, so the plugin validates, picks the cheapest shipping option (Counter pickup, 0)
 *    and completes without asking the buyer for either;
 *  - after it: the new cart is moved to the POS sales channel before the response is sent.
 * The plugin's completeCartWorkflow hooks are not used.
 */
type Buyer = { email?: string; phone_number?: string }
type Address = {
  street_address: string
  address_locality: string
  address_country: string
  postal_code: string
  phone_number?: string
}
type CreateBody = { buyer?: Buyer; shipping_address?: Address }

const storeAddress = (): Address => {
  const a = storyline.store?.address
  return {
    street_address: a?.street ?? storyline.brand.storeName,
    address_locality: a?.city ?? storyline.region.name,
    address_country: storyline.region.countries[0],
    postal_code: a?.postalCode ?? "000000",
  }
}

export const posChannelId = async (req: MedusaRequest): Promise<string | undefined> => {
  const key = req.headers["x-publishable-api-key"]
  if (typeof key !== "string" || !key) {
    return undefined
  }
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "api_key",
    fields: ["id", "revoked_at", "sales_channels.id", "sales_channels.metadata"],
    filters: { token: key, type: "publishable" },
  })
  const apiKey = data[0]
  if (!apiKey || apiKey.revoked_at) {
    return undefined
  }
  return apiKey.sales_channels?.find((c) => c?.metadata?.channel === "pos")?.id
}

const fillCounterDefaults = (body: CreateBody | undefined, withAddress: boolean) => {
  if (!body || typeof body !== "object") {
    return
  }
  body.buyer = { ...body.buyer, email: body.buyer?.email || walkInEmail() }
  if (withAddress && !body.shipping_address) {
    body.shipping_address = {
      ...storeAddress(),
      ...(body.buyer.phone_number ? { phone_number: body.buyer.phone_number } : {}),
    }
  }
}

export async function posChannel(req: MedusaRequest, res: MedusaResponse, next: MedusaNextFunction) {
  const channelId = await posChannelId(req)
  if (!channelId) {
    return next()
  }

  const withAddress = req.path.startsWith("/ucp/checkout-sessions")
  fillCounterDefaults(req.body as CreateBody | undefined, withAddress)
  fillCounterDefaults((req as { validatedBody?: CreateBody }).validatedBody, withAddress)

  const send = res.json.bind(res)
  res.json = ((body: { id?: string }) => {
    if (res.statusCode !== 201 || !body?.id) {
      return send(body)
    }
    updateCartWorkflow(req.scope)
      .run({ input: { id: body.id, sales_channel_id: channelId } })
      .then(() => send(body))
      .catch((error: Error) => {
        res.status(500)
        send({ messages: [{ type: "error", code: "pos_channel_failed", content: error.message }] })
      })
    return res
  }) as typeof res.json

  next()
}
