/**
 * Demo data only: two fresh, returnable orders for the demo shopper (Maya Weber),
 * so a returns recording always has something to return. Each run adds two new
 * orders; nothing is charged (no payment).
 *
 *   pnpm exec medusa exec ./src/scripts/seed-return-orders.ts
 *
 * Needs seed-demo-customer and seed-mira-catalog first.
 */
import { createOrderWorkflow } from "@medusajs/medusa/core-flows"
import { ContainerRegistrationKeys, MedusaError, Modules } from "@medusajs/framework/utils"
import type { ExecArgs } from "@medusajs/framework/types"

const EMAIL = "e2e-shopper@blueprint.test"

/** [product handle, size] per order: one for Ask Mira, one for the Personal Agent. */
const ORDERS: Array<Array<[string, string]>> = [
  [
    ["crew-sweatshirt", "M"],
    ["jogger-sweatpants", "M"],
  ],
  [
    ["lounge-shorts", "M"],
    ["everyday-tee", "L"],
  ],
]

export default async function seedReturnOrders({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const [customer] = await container
    .resolve(Modules.CUSTOMER)
    .listCustomers({ email: EMAIL }, { relations: ["addresses"] })
  const address = customer?.addresses?.find((a) => a.is_default_shipping) ?? customer?.addresses?.[0]
  if (!customer || !address) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Run seed-demo-customer first.")
  }

  const { data: regions } = await query.graph({
    entity: "region",
    fields: ["id", "currency_code", "countries.iso_2"],
  })
  const region = regions.find((r) => r.countries?.some((c) => c?.iso_2 === address.country_code))
  const [channel] = await container.resolve(Modules.SALES_CHANNEL).listSalesChannels({})
  const { data: options } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "name", "rules.attribute", "rules.value"],
  })
  const outbound = options.find(
    (o) => !o.rules?.some((r) => r?.attribute === "is_return" && String(r.value) === "true")
  )
  if (!region || !channel || !outbound) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, "Region, sales channel or shipping option missing.")
  }

  const { data: products } = await query.graph({
    entity: "product",
    fields: ["handle", "title", "variants.id", "variants.title"],
    filters: { handle: ORDERS.flat().map(([handle]) => handle) },
  })
  const variantOf = (handle: string, size: string) => {
    const product = products.find((p) => p.handle === handle)
    const variants = product?.variants ?? []
    const v =
      variants.find((x) => x?.title?.split(/\s*\/\s*/).includes(size) && !/black/i.test(x.title)) ??
      variants.find((x) => x?.title?.split(/\s*\/\s*/).includes(size))
    if (!v) throw new MedusaError(MedusaError.Types.NOT_FOUND, `No ${handle} in ${size}; run seed-mira-catalog.`)
    return { variant_id: v.id, title: product!.title, quantity: 1 }
  }

  const shipping_address = {
    first_name: address.first_name ?? customer.first_name ?? "",
    last_name: address.last_name ?? customer.last_name ?? "",
    address_1: address.address_1 ?? "",
    city: address.city ?? "",
    postal_code: address.postal_code ?? "",
    country_code: address.country_code ?? "",
  }

  for (const lines of ORDERS) {
    const { result } = await createOrderWorkflow(container).run({
      input: {
        email: EMAIL,
        customer_id: customer.id,
        region_id: region.id,
        sales_channel_id: channel.id,
        currency_code: region.currency_code,
        shipping_address,
        billing_address: shipping_address,
        // No unit_price: the workflow prices variant items from the region (the DTO type still asks for it).
        items: lines.map(([handle, size]) => variantOf(handle, size)) as never,
        shipping_methods: [{ name: outbound.name, amount: 10, shipping_option_id: outbound.id }],
      },
    })
    logger.info(`Order #${result.display_id}: ${lines.map(([h, s]) => `${h} ${s}`).join(", ")}`)
  }
}
