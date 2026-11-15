/**
 * Demo data only: turns the store into Mira (DESIGN.md section 4). The four
 * Medusa demo products are renamed, re-handled, re-described and repriced, put
 * in the Tops / Bottoms categories, badged and stocked; every fashion-* product
 * (and the categories nothing uses any more) is removed.
 *
 *   pnpm exec medusa exec ./src/scripts/seed-mira-catalog.ts
 *
 * Idempotent: products are matched by their old or new handle, and a second run
 * changes nothing. Photos are the existing Medusa images, left as they are.
 */
import {
  createInventoryLevelsWorkflow,
  createReturnReasonsWorkflow,
  createShippingOptionsWorkflow,
  createProductCategoriesWorkflow,
  deleteProductCategoriesWorkflow,
  deleteProductsWorkflow,
  updateInventoryLevelsWorkflow,
  updateProductCategoriesWorkflow,
  updateProductsWorkflow,
} from "@medusajs/medusa/core-flows"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
} from "@medusajs/framework/utils"
import type { ExecArgs } from "@medusajs/framework/types"

type MiraProduct = {
  oldHandle: string
  handle: string
  title: string
  category: "Tops" | "Bottoms"
  /** Price in the major unit, the same in every store currency. */
  price: number
  description: string
  badge?: string
}

const MIRA_PRODUCTS: MiraProduct[] = [
  {
    oldHandle: "t-shirt",
    handle: "everyday-tee",
    title: "Everyday Tee",
    category: "Tops",
    price: 29,
    description: "A midweight cotton tee with a relaxed fit.",
  },
  {
    oldHandle: "sweatshirt",
    handle: "crew-sweatshirt",
    title: "Crew Sweatshirt",
    category: "Tops",
    price: 69,
    description:
      "Heavyweight cotton fleece with a relaxed fit, washed for a soft, worn-in feel.",
    badge: "Bestseller",
  },
  {
    oldHandle: "sweatpants",
    handle: "jogger-sweatpants",
    title: "Jogger Sweatpants",
    category: "Bottoms",
    price: 59,
    description: "Tapered joggers in the same fleece as the Crew Sweatshirt.",
  },
  {
    oldHandle: "shorts",
    handle: "lounge-shorts",
    title: "Lounge Shorts",
    category: "Bottoms",
    price: 39,
    description: "Fleece shorts with pockets and a drawcord waist.",
    badge: "New",
  },
]

const CATEGORIES = ["Tops", "Bottoms"] as const
const FASHION_HANDLE_PREFIX = "fashion-"
const DEFAULT_STOCK = 100
/** Variant SKU -> stock, for the two variants the demo shows as low or out. */
const STOCK_OVERRIDES: Record<string, number> = {
  "SWEATSHIRT-XL": 0,
  "SHIRT-M-BLACK": 2,
}
const DELETE_BATCH_SIZE = 50
const INGEST_CHUNK_SIZE = 25
const SEARCH_DELETE_CHUNK_SIZE = 100

const RETURN_REASONS = [
  { value: "too_small", label: "Too small" },
  { value: "too_big", label: "Too big" },
  { value: "not_as_expected", label: "Not as expected" },
  { value: "changed_mind", label: "Changed my mind" },
]

export default async function seedMiraCatalog({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: stores } = await query.graph({
    entity: "store",
    fields: ["supported_currencies.currency_code"],
  })
  const { data: stockLocations } = await query.graph({
    entity: "stock_location",
    fields: ["id"],
  })
  const stockLocation = stockLocations[0]
  const currencyCodes = (stores[0]?.supported_currencies ?? [])
    .map((currency) => currency?.currency_code)
    .filter((code): code is string => Boolean(code))

  if (!stockLocation || !currencyCodes.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "No stock location or store currency found. Run the initial data seed first."
    )
  }

  // ---- Remove the fashion products -----------------------------------------

  const { data: products } = await query.graph({
    entity: "product",
    fields: ["id", "handle"],
  })
  const fashionIds = products
    .filter((product) => product.handle?.startsWith(FASHION_HANDLE_PREFIX))
    .map((product) => product.id as string)

  for (let start = 0; start < fashionIds.length; start += DELETE_BATCH_SIZE) {
    const batch = fashionIds.slice(start, start + DELETE_BATCH_SIZE)
    await deleteProductsWorkflow(container).run({ input: { ids: batch } })
    logger.info(`Deleted ${start + batch.length}/${fashionIds.length} fashion product(s)`)
  }

  // ---- Categories: Tops and Bottoms at the top level ------------------------

  let { data: categories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id"],
  })

  // The fashion seed nested a "Tops" under Women; it becomes the top-level one.
  const nestedTops = categories.find(
    (category) => category.name === "Tops" && category.parent_category_id
  )
  if (nestedTops) {
    await updateProductCategoriesWorkflow(container).run({
      input: {
        selector: { id: nestedTops.id },
        update: { parent_category_id: null },
      },
    })
  }

  const missing = CATEGORIES.filter(
    (name) => !categories.some((category) => category.name === name)
  )
  if (missing.length) {
    await createProductCategoriesWorkflow(container).run({
      input: {
        product_categories: missing.map((name) => ({ name, is_active: true })),
      },
    })
    logger.info(`Created categories: ${missing.join(", ")}`)
  }

  ;({ data: categories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id"],
  }))
  const categoryIds = new Map(
    categories.map((category) => [category.name as string, category.id as string])
  )

  // ---- Rename, re-describe, reprice, categorise and badge -------------------

  const { data: current } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "metadata", "variants.id"],
  })

  const updates = MIRA_PRODUCTS.map((mira) => {
    const product = current.find(
      (row) => row.handle === mira.oldHandle || row.handle === mira.handle
    )
    if (!product) {
      throw new MedusaError(
        MedusaError.Types.NOT_FOUND,
        `Demo product "${mira.oldHandle}" or "${mira.handle}" not found.`
      )
    }
    return {
      id: product.id as string,
      title: mira.title,
      handle: mira.handle,
      description: mira.description,
      category_ids: [categoryIds.get(mira.category) as string],
      metadata: mira.badge
        ? { ...(product.metadata ?? {}), badge: mira.badge }
        : product.metadata ?? {},
      variants: (product.variants ?? []).map((variant) => ({
        id: variant?.id as string,
        prices: currencyCodes.map((currency_code) => ({
          amount: mira.price,
          currency_code,
        })),
      })),
    }
  })

  await updateProductsWorkflow(container).run({
    input: { products: updates as never },
  })
  logger.info(`Updated ${updates.length} Mira product(s)`)

  // ---- Drop the categories nothing uses any more ----------------------------

  const keep = new Set<string>(CATEGORIES)
  const { data: allCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id", "products.id"],
  })
  const stale = allCategories.filter(
    (category) =>
      !keep.has(category.name as string) && !(category.products ?? []).length
  )
  // Children go before their parents; a category with children can't be deleted.
  const leaves = stale.filter((category) => category.parent_category_id)
  const parents = stale.filter((category) => !category.parent_category_id)
  for (const group of [leaves, parents]) {
    if (group.length) {
      await deleteProductCategoriesWorkflow(container).run({
        input: group.map((category) => category.id as string),
      })
      logger.info(`Deleted ${group.length} unused category(ies)`)
    }
  }

  // ---- Stock ------------------------------------------------------------------

  const { data: variants } = await query.graph({
    entity: "product_variant",
    fields: ["id", "sku", "inventory_items.inventory_item_id"],
    filters: { product_id: updates.map((update) => update.id) },
  })
  const { data: levels } = await query.graph({
    entity: "inventory_level",
    fields: ["inventory_item_id", "location_id", "stocked_quantity", "reserved_quantity"],
    filters: { location_id: stockLocation.id },
  })
  const levelByItem = new Map(
    levels.map((level) => [level.inventory_item_id as string, level])
  )

  const toCreate: Array<{ inventory_item_id: string; location_id: string; stocked_quantity: number }> = []
  const toUpdate: typeof toCreate = []
  for (const variant of variants) {
    const itemId = variant.inventory_items?.[0]?.inventory_item_id as string | undefined
    if (!itemId) continue
    const want = STOCK_OVERRIDES[variant.sku as string] ?? DEFAULT_STOCK
    const level = levelByItem.get(itemId)
    // Available = stocked - reserved, so reservations from earlier orders are added on top.
    const stocked = want + Number(level?.reserved_quantity ?? 0)
    const row = { inventory_item_id: itemId, location_id: stockLocation.id as string, stocked_quantity: stocked }
    if (!level) toCreate.push(row)
    else if (Number(level.stocked_quantity) !== stocked) toUpdate.push(row)
  }
  if (toCreate.length) {
    await createInventoryLevelsWorkflow(container).run({
      input: { inventory_levels: toCreate },
    })
  }
  if (toUpdate.length) {
    await updateInventoryLevelsWorkflow(container).run({
      input: { updates: toUpdate },
    })
  }
  logger.info(`Stock: ${toCreate.length} level(s) created, ${toUpdate.length} updated`)

  // ---- Returns ------------------------------------------------------------------

  // Medusa's return workflow needs return reasons and a return shipping option.
  const orderService = container.resolve(Modules.ORDER)
  const haveReasons = new Set((await orderService.listReturnReasons({})).map((r) => r.value))
  const reasons = RETURN_REASONS.filter((r) => !haveReasons.has(r.value))
  if (reasons.length) await createReturnReasonsWorkflow(container).run({ input: { data: reasons } })

  const { data: options } = await query.graph({
    entity: "shipping_option",
    fields: ["id", "name", "service_zone_id", "shipping_profile_id", "provider_id", "rules.attribute", "rules.value"],
  })
  const isReturn = (o: (typeof options)[number]) =>
    o.rules?.some((r) => r?.attribute === "is_return" && String(r.value) === "true")
  const outbound = options.find((o) => !isReturn(o))
  if (!options.some(isReturn) && outbound) {
    await createShippingOptionsWorkflow(container).run({
      input: [
        {
          name: "Free return",
          price_type: "flat",
          service_zone_id: outbound.service_zone_id,
          shipping_profile_id: outbound.shipping_profile_id,
          provider_id: outbound.provider_id,
          type: { label: "Free return", description: "Prepaid return label", code: "free-return" },
          prices: [{ currency_code: "eur", amount: 0 }],
          rules: [
            { attribute: "enabled_in_store", value: "true", operator: "eq" },
            { attribute: "is_return", value: "true", operator: "eq" },
          ],
        },
      ],
    })
  }
  logger.info(`Returns: ${reasons.length} reason(s) added, return option ${options.some(isReturn) ? "kept" : "created"}`)

  // ---- Search index -----------------------------------------------------------

  // Workflow events are handled asynchronously and a short-lived `medusa exec`
  // can exit first, so the index is brought up to date here, awaited.
  const search = container.resolve(Modules.SEARCH)
  for (let start = 0; start < fashionIds.length; start += SEARCH_DELETE_CHUNK_SIZE) {
    await search.deleteDocuments({
      index: "product",
      filters: { id: fashionIds.slice(start, start + SEARCH_DELETE_CHUNK_SIZE) },
    })
  }

  const { data: allProducts } = await query.graph({
    entity: "product",
    fields: ["id"],
  })
  for (let start = 0; start < allProducts.length; start += INGEST_CHUNK_SIZE) {
    await search.ingest({
      name: "product.created",
      data: allProducts
        .slice(start, start + INGEST_CHUNK_SIZE)
        .map((product) => ({ id: product.id })),
    } as never)
  }
  logger.info(`Search index caught up for ${allProducts.length} product(s).`)
}
