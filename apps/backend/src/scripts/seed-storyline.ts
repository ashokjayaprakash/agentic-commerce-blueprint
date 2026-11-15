import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import { CreateSalesChannelDTO, ExecArgs } from "@medusajs/framework/types"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import {
  createCustomerAddressesWorkflow,
  createApiKeysWorkflow,
  createCustomersWorkflow,
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createSalesChannelsWorkflow,
  createShippingOptionsWorkflow,
  createStockLocationsWorkflow,
  createTaxRegionsWorkflow,
  deleteProductsWorkflow,
  deleteRegionsWorkflow,
  linkProductsToSalesChannelWorkflow,
  linkSalesChannelsToApiKeyWorkflow,
  linkSalesChannelsToStockLocationWorkflow,
  updateCustomersWorkflow,
  updateStoresWorkflow,
} from "@medusajs/medusa/core-flows"
import { DEFAULT_REGION_STORE_POLICIES } from "../lib/region-store-policies"
import { POS_CHANNEL_NAME, POS_KEY_TITLE, walkInEmail } from "../lib/pos"
import { storyline } from "../lib/storyline"
import type KiranaOpsModuleService from "../modules/kirana-ops/service"

type CatalogFixture = {
  products: {
    title: string
    handle: string
    description: string
    category?: string
    option: string
    aliases?: string[]
    group?: string
    variants: {
      title: string
      sku: string
      price: number
      stock: number
      salesShare?: number
      avgDailySales?: number
      reorderQty?: number
      purchaseUnit?: string
      purchaseUnitQty?: number
      purchasePrices?: number[]
      lostSalesThisWeek?: number
    }[]
  }[]
}

// Optional fixture fields go to metadata, only when present (fashion has none).
const definedOnly = (o: Record<string, unknown>): Record<string, unknown> | undefined => {
  const entries = Object.entries(o).filter(([, v]) => v !== undefined)
  return entries.length ? Object.fromEntries(entries) : undefined
}
type CustomerFixture = {
  email: string
  password: string
  first_name: string
  last_name: string
  address: Record<string, string>
}

const LEGACY_HANDLES = ["t-shirt", "sweatshirt", "sweatpants", "shorts"]

const fixture = <T>(name: string): T =>
  JSON.parse(
    readFileSync(resolve(process.cwd(), "../../storylines", storyline.id, "fixtures", name), "utf8")
  ) as T

// Seeds the active storyline's fixtures (region, tax, stock location, shipping, catalog, shopper). Idempotent.
export default async function seedStoryline({ container }: ExecArgs) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY)
  const link = container.resolve(ContainerRegistrationKeys.LINK)
  const log = (m: string) => console.log(`[seed-storyline] ${m}`)
  const { region: cfg, brand } = storyline
  const currency = cfg.currencyCode

  const { data: channels } = await query.graph({ entity: "sales_channel", fields: ["id"], pagination: { take: 1 } })
  const channelId = channels[0]?.id
  if (!channelId) throw new MedusaError(MedusaError.Types.NOT_FOUND, "No sales channel; run db:migrate first")

  // Store currency
  const { data: stores } = await query.graph({ entity: "store", fields: ["id", "supported_currencies.currency_code", "supported_currencies.is_default"] })
  const store = stores[0]
  if (!store.supported_currencies.some((c) => c?.currency_code === currency)) {
    await updateStoresWorkflow(container).run({
      input: {
        selector: { id: store.id },
        update: {
          supported_currencies: [
            ...store.supported_currencies.map((c) => ({ currency_code: c!.currency_code, is_default: false })),
            { currency_code: currency, is_default: true },
          ],
        },
      },
    })
    log(`store currency ${currency} added`)
  }

  // Region
  const { data: [foundRegion] } = await query.graph({ entity: "region", fields: ["id"], filters: { name: cfg.name } })
  let region: { id: string } | undefined = foundRegion
  if (!region) {
    const { result } = await createRegionsWorkflow(container).run({
      input: {
        regions: [
          {
            name: cfg.name,
            currency_code: currency,
            countries: cfg.countries,
            payment_providers: ["pp_system_default"],
            metadata: DEFAULT_REGION_STORE_POLICIES,
          },
        ],
      },
    })
    region = { id: result[0].id }
    log(`region ${cfg.name} created`)
  }

  // This database belongs to one storyline: drop other regions (e.g. Europe from the initial migration seed), because
  // the agentic-commerce plugin builds checkout carts in the first region it finds, and make ours the store default.
  const { data: allRegions } = await query.graph({ entity: "region", fields: ["id", "name"] })
  const others = allRegions.filter((r) => r.id !== region!.id).map((r) => r.id)
  if (others.length) {
    await deleteRegionsWorkflow(container).run({ input: { ids: others } })
    log(`removed ${others.length} other region(s)`)
  }
  await updateStoresWorkflow(container).run({
    input: { selector: { id: store.id }, update: { default_region_id: region.id } },
  })

  // Tax regions
  const { data: taxRegions } = await query.graph({ entity: "tax_region", fields: ["country_code"] })
  const missingTax = cfg.countries.filter((c) => !taxRegions.some((t) => t.country_code === c))
  if (missingTax.length) {
    await createTaxRegionsWorkflow(container).run({
      input: missingTax.map((country_code) => ({ country_code, provider_id: "tp_system" })),
    })
  }

  // Stock location + fulfillment + shipping option
  const locationName = `${brand.storeName} Store`
  const { data: [foundLocation] } = await query.graph({ entity: "stock_location", fields: ["id"], filters: { name: locationName } })
  let location: { id: string } = foundLocation
  if (!location) {
    const { result } = await createStockLocationsWorkflow(container).run({
      input: { locations: [{ name: locationName, address: { city: storyline.store?.address.city ?? "", country_code: cfg.countries[0].toUpperCase(), address_1: storyline.store?.address.street ?? "", postal_code: storyline.store?.address.postalCode } }] },
    })
    location = { id: result[0].id }
    const fulfillment = container.resolve(Modules.FULFILLMENT)
    await link.create({
      [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
      [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
    })
    const set = await fulfillment.createFulfillmentSets({
      name: `${locationName} delivery`,
      type: "shipping",
      service_zones: [{ name: cfg.name, geo_zones: cfg.countries.map((country_code) => ({ country_code, type: "country" as const })) }],
    })
    await link.create({
      [Modules.STOCK_LOCATION]: { stock_location_id: location.id },
      [Modules.FULFILLMENT]: { fulfillment_set_id: set.id },
    })
    const { data: [profile] } = await query.graph({ entity: "shipping_profile", fields: ["id"] })
    await createShippingOptionsWorkflow(container).run({
      input: [
        {
          name: "Standard Shipping",
          price_type: "flat",
          provider_id: "manual_manual",
          service_zone_id: set.service_zones[0].id,
          shipping_profile_id: profile.id,
          type: { label: "Standard", description: "Delivery in 1-2 days.", code: "standard" },
          prices: [
            { currency_code: currency, amount: 40 },
            { region_id: region.id, amount: 40 },
          ],
          rules: [
            { attribute: "enabled_in_store", value: "true", operator: "eq" },
            { attribute: "is_return", value: "false", operator: "eq" },
          ],
        },
      ],
    })
    await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: location.id, add: [channelId] } })
    log(`stock location + shipping created`)
  }

  // Drop the legacy fashion products the initial migration seeds
  const { data: legacy } = await query.graph({ entity: "product", fields: ["id"], filters: { handle: LEGACY_HANDLES } })
  if (legacy.length) {
    await deleteProductsWorkflow(container).run({ input: { ids: legacy.map((p) => p.id) } })
    log(`removed ${legacy.length} legacy products`)
  }

  // Catalog
  const catalog = fixture<CatalogFixture>("catalog.json")
  const { data: foundCats } = await query.graph({ entity: "product_category", fields: ["id", "name"] })
  const existingCats: { id: string; name: string }[] = foundCats.map((c) => ({ id: c.id, name: c.name }))
  const catNames = [...new Set(catalog.products.map((p) => p.category).filter((c): c is string => !!c))]
  const newCats = catNames.filter((n) => !existingCats.some((c) => c.name === n))
  if (newCats.length) {
    const { result } = await createProductCategoriesWorkflow(container).run({
      input: { product_categories: newCats.map((name) => ({ name, is_active: true })) },
    })
    existingCats.push(...result.map((c) => ({ id: c.id, name: c.name })))
  }
  const { data: existingProducts } = await query.graph({ entity: "product", fields: ["handle"] })
  const have = new Set(existingProducts.map((p) => p.handle))
  const todo = catalog.products.filter((p) => !have.has(p.handle))
  const { data: [profile] } = await query.graph({ entity: "shipping_profile", fields: ["id"] })
  if (todo.length) {
    await createProductsWorkflow(container).run({
      input: {
        products: todo.map((p) => ({
          title: p.title,
          handle: p.handle,
          description: p.description,
          status: ProductStatus.PUBLISHED,
          shipping_profile_id: profile.id,
          metadata: definedOnly({ aliases: p.aliases, group: p.group }),
          category_ids: p.category ? [existingCats.find((c) => c.name === p.category)!.id] : [],
          options: [{ title: p.option, values: p.variants.map((v) => v.title) }],
          variants: p.variants.map((v) => ({
            title: v.title,
            sku: v.sku,
            options: { [p.option]: v.title },
            prices: [{ amount: v.price, currency_code: currency }],
            metadata: definedOnly({
              salesShare: v.salesShare,
              avgDailySales: v.avgDailySales,
              reorderQty: v.reorderQty,
              purchaseUnit: v.purchaseUnit,
              purchaseUnitQty: v.purchaseUnitQty,
              purchasePrices: v.purchasePrices,
              lostSalesThisWeek: v.lostSalesThisWeek,
            }),
          })),
          sales_channels: [{ id: channelId }],
        })),
      },
    })
    log(`${todo.length} products created`)
  }

  // Inventory levels at the location
  const stockBySku = new Map(catalog.products.flatMap((p) => p.variants.map((v) => [v.sku, v.stock] as const)))
  const { data: items } = await query.graph({
    entity: "inventory_item",
    fields: ["id", "sku", "location_levels.location_id"],
    filters: { sku: [...stockBySku.keys()] },
  })
  const levels = items
    .filter((i) => !i.location_levels?.some((l) => l?.location_id === location.id))
    .map((i) => ({ location_id: location.id, inventory_item_id: i.id, stocked_quantity: stockBySku.get(i.sku!)! }))
  if (levels.length) {
    await createInventoryLevelsWorkflow(container).run({ input: { inventory_levels: levels } })
    log(`${levels.length} inventory levels created`)
  }

  // POS channel (counter sales): own sales channel + publishable key, the stock location and every product linked to
  // it, a 0-price "Counter pickup" option, and the walk-in buyer. Web products stay in the default channel too.
  if (storyline.channels.includes("pos")) {
    const { data: salesChannels } = await query.graph({ entity: "sales_channel", fields: ["id", "name"] })
    let pos: { id: string } | undefined = salesChannels.find((c) => c.name === POS_CHANNEL_NAME)
    if (!pos) {
      const { result } = await createSalesChannelsWorkflow(container).run({
        input: { salesChannelsData: [
            // The DTO type omits metadata, which the sales channel model stores (pos-channel.ts reads it).
            { name: POS_CHANNEL_NAME, description: "Counter sales", metadata: { channel: "pos" } } as CreateSalesChannelDTO,
          ],
        },
      })
      pos = { id: result[0].id }
      log("POS sales channel created")
    }
    const posId = pos.id

    const { data: keys } = await query.graph({ entity: "api_key", fields: ["id", "title"], filters: { type: "publishable" } })
    if (!keys.some((k) => k.title === POS_KEY_TITLE)) {
      const { result } = await createApiKeysWorkflow(container).run({
        input: { api_keys: [{ title: POS_KEY_TITLE, type: "publishable", created_by: "" }] },
      })
      await linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: result[0].id, add: [posId] } })
      log("POS publishable key created")
    }

    const { data: [loc] } = await query.graph({ entity: "stock_location", fields: ["id", "sales_channels.id"], filters: { id: location.id } })
    if (!loc.sales_channels?.some((c) => c?.id === posId)) {
      await linkSalesChannelsToStockLocationWorkflow(container).run({ input: { id: location.id, add: [posId] } })
    }

    const { data: posProducts } = await query.graph({ entity: "product", fields: ["id", "sales_channels.id"] })
    const unlinked = posProducts.filter((p) => !p.sales_channels?.some((c) => c?.id === posId)).map((p) => p.id)
    if (unlinked.length) {
      await linkProductsToSalesChannelWorkflow(container).run({ input: { id: posId, add: unlinked } })
      log(`${unlinked.length} products linked to POS`)
    }

    const { data: pickup } = await query.graph({ entity: "shipping_option", fields: ["id"], filters: { name: "Counter pickup" } })
    if (!pickup.length) {
      const [set] = await container
        .resolve(Modules.FULFILLMENT)
        .listFulfillmentSets({ name: `${locationName} delivery` }, { relations: ["service_zones"] })
      const { data: [shippingProfile] } = await query.graph({ entity: "shipping_profile", fields: ["id"] })
      await createShippingOptionsWorkflow(container).run({
        input: [
          {
            name: "Counter pickup",
            price_type: "flat",
            provider_id: "manual_manual",
            service_zone_id: set.service_zones[0].id,
            shipping_profile_id: shippingProfile.id,
            type: { label: "Counter pickup", description: "Collected at the counter.", code: "pickup" },
            prices: [
              { currency_code: currency, amount: 0 },
              { region_id: region.id, amount: 0 },
            ],
            rules: [
              { attribute: "enabled_in_store", value: "true", operator: "eq" },
              { attribute: "is_return", value: "false", operator: "eq" },
            ],
          },
        ],
      })
      log("Counter pickup shipping option created")
    }

    const walkIn = walkInEmail()
    const [existingWalkIn] = await container.resolve(Modules.CUSTOMER).listCustomers({ email: walkIn })
    if (!existingWalkIn) {
      await createCustomersWorkflow(container).run({
        input: { customersData: [{ email: walkIn, first_name: "Walk-in", last_name: "Customer", has_account: false }] },
      })
      log(`walk-in customer ${walkIn} created`)
    }
  }

  // Lost sales (counter shops): one lost_sale row per `lostSalesThisWeek`, spread over the last week. Idempotent:
  // only the missing seeded rows are added.
  if (storyline.channels.includes("pos")) {
    const kirana = container.resolve<KiranaOpsModuleService>("kiranaOps")
    for (const p of catalog.products) {
      for (const v of p.variants.filter((x) => x.lostSalesThisWeek)) {
        const { data: [variant] } = await query.graph({ entity: "product_variant", fields: ["id"], filters: { sku: v.sku } })
        if (!variant) continue
        const seeded = await kirana.listLostSales({ variant_id: variant.id, requested_text: p.title })
        const missing = v.lostSalesThisWeek! - seeded.length
        if (missing > 0) {
          const now = Date.now()
          await kirana.createLostSales(
            Array.from({ length: missing }, (_, i) => ({
              variant_id: variant.id,
              requested_text: p.title,
              qty: 1,
              ts: new Date(now - (seeded.length + i + 1) * 24 * 3600 * 1000),
            }))
          )
          log(`${missing} lost sales seeded for ${v.sku}`)
        }
      }
    }
  }

  // Demo shopper(s)
  const customerService = container.resolve(Modules.CUSTOMER)
  const authService = container.resolve(Modules.AUTH)
  for (const c of fixture<CustomerFixture[]>("customers.json")) {
    const [existing] = await customerService.listCustomers({ email: c.email })
    let customerId: string
    if (existing) {
      customerId = existing.id
      await updateCustomersWorkflow(container).run({
        input: { selector: { id: customerId }, update: { first_name: c.first_name, last_name: c.last_name } },
      })
    } else {
      const { result } = await createCustomersWorkflow(container).run({
        input: { customersData: [{ email: c.email, first_name: c.first_name, last_name: c.last_name, has_account: true }] },
      })
      customerId = result[0].id
    }
    const addresses = await customerService.listCustomerAddresses({ customer_id: customerId })
    if (!addresses.some((a) => a.address_1 === c.address.address_1)) {
      await createCustomerAddressesWorkflow(container).run({
        input: { addresses: [{ ...c.address, customer_id: customerId, is_default_shipping: true, is_default_billing: true }] },
      })
    }
    const identities = await authService.listProviderIdentities({ provider: "emailpass", entity_id: c.email })
    if (!identities.length) {
      const { success, authIdentity, error } = await authService.register("emailpass", {
        body: { email: c.email, password: c.password },
      } as never)
      if (!success || !authIdentity) {
        throw new MedusaError(MedusaError.Types.UNEXPECTED_STATE, `emailpass register failed: ${error}`)
      }
      await authService.updateAuthIdentities({ id: authIdentity.id, app_metadata: { customer_id: customerId } })
    }
    log(`customer ${c.email} ready`)
  }
  log(`done (${storyline.id})`)
}
