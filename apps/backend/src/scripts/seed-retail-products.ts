/**
 * Demo data only — pulls the real men's and women's fashion catalog (real
 * images, descriptions, ratings and stock levels) from the public DummyJSON
 * source into Medusa, so the storefront has a fashion catalog to browse.
 *
 *   pnpm exec medusa exec ./src/scripts/seed-retail-products.ts
 *
 * The source's strictly gendered categories only hold 44 products, so the
 * shared sunglasses and fragrances categories are included too, which brings
 * the load to 54 real products (16 men's, 28 women's, 10 unisex).
 *
 * The script also:
 * - links every product to the default sales channel, without which the store
 *   API and storefront never see them,
 * - nests the DummyJSON categories under Men / Women / Unisex parents,
 * - gives clothing S-XL sizes, shoes EU 39-45 sizes and everything else
 *   "One Size" through the shared Size option, with the source's real stock
 *   spread across the sizes,
 * - prunes retail products from the source's other categories (furniture,
 *   groceries, tech...) so the store stays a fashion catalog.
 *
 * Re-running it is a no-op for anything it already created: every product uses
 * a deterministic handle derived from the source id, and existing handles are
 * skipped. Source: https://dummyjson.com/docs/products
 */
import {
  createInventoryLevelsWorkflow,
  createProductCategoriesWorkflow,
  createProductTagsWorkflow,
  createProductsWorkflow,
  deleteProductCategoriesWorkflow,
  deleteProductOptionsWorkflow,
  deleteProductsWorkflow,
  updateProductCategoriesWorkflow,
  updateProductOptionsWorkflow,
} from "@medusajs/medusa/core-flows"
import {
  ContainerRegistrationKeys,
  MedusaError,
  Modules,
  ProductStatus,
} from "@medusajs/framework/utils"
import type { ExecArgs } from "@medusajs/framework/types"

const SOURCE_URL =
  "https://dummyjson.com/products?limit=0&exclude=meta,dimensions,reviews"

/**
 * The DummyJSON categories that make up the men's and women's catalog, mapped
 * to the parent category they nest under in the storefront.
 */
const FASHION_CATEGORIES: Record<string, "Men" | "Women" | "Unisex"> = {
  "mens-shirts": "Men",
  "mens-shoes": "Men",
  "mens-watches": "Men",
  tops: "Women",
  "womens-bags": "Women",
  "womens-dresses": "Women",
  "womens-jewellery": "Women",
  "womens-shoes": "Women",
  "womens-watches": "Women",
  sunglasses: "Unisex",
  fragrances: "Unisex",
}

const GENDER_PARENTS = ["Men", "Women", "Unisex"] as const

/** Tag marking a product's gender group, so the storefront can facet on it. */
const GENDER_TAGS: Record<string, string> = {
  Men: "men",
  Women: "women",
  Unisex: "unisex",
}

/** Clothing sizes; the shared Size option already has these from the seed. */
const CLOTHING_SIZES = ["S", "M", "L", "XL"]
/** EU shoe sizes, added to the shared Size option when missing. */
const SHOE_SIZES = ["39", "40", "41", "42", "43", "44", "45"]
/** What accessories, watches and fragrances come in. */
const ONE_SIZE = "One Size"

/** Sizes per category; anything not listed comes in one size. */
const SIZE_RANGES: Record<string, string[]> = {
  "mens-shirts": CLOTHING_SIZES,
  tops: CLOTHING_SIZES,
  "womens-dresses": CLOTHING_SIZES,
  "mens-shoes": SHOE_SIZES,
  "womens-shoes": SHOE_SIZES,
}

const RETAIL_HANDLE_PREFIX = "retail-"
const FASHION_HANDLE_PREFIX = "fashion-"
/** Products are created in batches so one failure doesn't roll back all 54. */
const BATCH_SIZE = 10
/** Products deleted per workflow run. */
const DELETE_BATCH_SIZE = 50
/** Products per awaited search-ingestion call. */
const INGEST_CHUNK_SIZE = 25
/** Document ids removed per search call. */
const SEARCH_DELETE_CHUNK_SIZE = 100

/**
 * DummyJSON prices are in USD. The store's supported currencies come from the
 * store itself; anything other than USD is converted with a fixed rate so the
 * catalog reads like a demo store instead of showing identical cents.
 */
const SOURCE_CURRENCY = "usd"
const CONVERSION_RATES: Record<string, number> = {
  usd: 1,
  eur: 0.92,
}

/** The title case name a DummyJSON category slug maps to, e.g. "womens-bags". */
function categoryName(slug: string) {
  return slug
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ")
}

function slugify(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/** Structural type of one record from DummyJSON; only the fields we use. */
type SourceProduct = {
  id: number
  title: string
  description: string
  category: string
  price: number
  discountPercentage: number
  rating: number
  stock: number
  tags: string[]
  brand: string | null
  sku: string | null
  weight: number | null
  warrantyInformation: string
  returnPolicy: string
  shippingInformation: string
  images: string[]
  thumbnail: string
}

/** Medusa weights are grams, DummyJSON uses kilograms. */
function toGrams(kilograms: number | null | undefined) {
  return kilograms && kilograms > 0 ? Math.round(kilograms * 1000) : undefined
}

export default async function seedRetailProducts({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  // ---- Prerequisites that already exist in the project ----------------------

  const { data: shippingProfiles } = await query.graph({
    entity: "shipping_profile",
    fields: ["id"],
  })
  const { data: stores } = await query.graph({
    entity: "store",
    fields: ["supported_currencies.currency_code"],
  })
  const { data: stockLocations } = await query.graph({
    entity: "stock_location",
    fields: ["id", "name"],
  })
  const { data: salesChannels } = await query.graph({
    entity: "sales_channel",
    fields: ["id", "name"],
  })

  const shippingProfile = shippingProfiles[0]
  const stockLocation = stockLocations[0]
  const salesChannel =
    salesChannels.find((channel) => channel.name === "Default Sales Channel") ??
    salesChannels[0]

  if (!shippingProfile || !salesChannel) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "No shipping profile or sales channel found. Run the initial data seed first."
    )
  }

  const currencyCodes: string[] = (stores[0]?.supported_currencies ?? [])
    .map((currency) => currency?.currency_code)
    .filter((code): code is string => Boolean(code))
    .filter((code) => Boolean(CONVERSION_RATES[code]))

  if (!currencyCodes.includes(SOURCE_CURRENCY)) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      `The store does not support ${SOURCE_CURRENCY}, which the catalog prices are in.`
    )
  }

  // ---- Fetch the source catalog --------------------------------------------

  logger.info("Fetching the DummyJSON retail catalog...")
  const response = await fetch(SOURCE_URL)
  if (!response.ok) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      `Failed to fetch the catalog: HTTP ${response.status}`
    )
  }
  const payload = (await response.json()) as {
    products: SourceProduct[]
    total: number
  }
  const fashionProducts = payload.products.filter(
    (product) => FASHION_CATEGORIES[product.category]
  )
  logger.info(
    `Fetched ${payload.products.length}/${payload.total} product(s); ${fashionProducts.length} are men's or women's fashion.`
  )

  if (!fashionProducts.length) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      "The source returned no fashion products."
    )
  }

  // ---- Categories: parents, fashion leaves and nesting ----------------------

  const { data: existingCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id"],
  })

  const missingCategories = [
    ...GENDER_PARENTS,
    ...Object.keys(FASHION_CATEGORIES).map((slug) => categoryName(slug)),
  ].filter(
    (name) => !existingCategories.some((category) => category.name === name)
  )

  if (missingCategories.length) {
    await createProductCategoriesWorkflow(container).run({
      input: {
        product_categories: missingCategories.map((name) => ({
          name,
          is_active: true,
        })),
      },
    })
    logger.info(`Created ${missingCategories.length} category(ies)`)
  }

  const { data: allCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "parent_category_id"],
  })
  const categoryIdsBySlug = new Map(
    allCategories
      .filter((category) =>
        Object.keys(FASHION_CATEGORIES).includes(
          slugify(category.name as string)
        )
      )
      .map((category) => [
        slugify(category.name as string),
        category.id as string,
      ])
  )
  const categoryIdsByName = new Map(
    allCategories.map((category) => [category.name as string, category.id])
  )
  const categoryById = new Map(
    allCategories.map((category) => [category.id as string, category])
  )

  // Nest the fashion leaf categories under their gender parent. One run per
  // parent, since the selector picks the categories to update.
  for (const parentName of GENDER_PARENTS) {
    const parentId = categoryIdsByName.get(parentName)
    const leafIds = Object.entries(FASHION_CATEGORIES)
      .filter(([, parent]) => parent === parentName)
      .map(([slug]) => categoryIdsBySlug.get(slug))
      .filter((id): id is string => Boolean(id))
    const toNest = leafIds.filter((id) => {
      const category = categoryById.get(id)
      return category?.parent_category_id !== parentId
    })

    if (!parentId || !toNest.length) {
      continue
    }

    await updateProductCategoriesWorkflow(container).run({
      input: {
        selector: { id: toNest },
        update: { parent_category_id: parentId },
      },
    })
    logger.info(`Nested ${toNest.length} category(ies) under ${parentName}`)
  }

  // ---- Tags -----------------------------------------------------------------

  const tagValues = [
    ...new Set([
      ...Object.values(GENDER_TAGS),
      ...fashionProducts.flatMap((product) => product.tags),
    ]),
  ]
  const { data: existingTags } = await query.graph({
    entity: "product_tag",
    fields: ["id", "value"],
  })
  const missingTags = tagValues.filter(
    (value) => !existingTags.some((tag) => tag.value === value)
  )

  if (missingTags.length) {
    await createProductTagsWorkflow(container).run({
      input: { product_tags: missingTags.map((value) => ({ value })) },
    })
    logger.info(`Created ${missingTags.length} tag(s)`)
  }

  const { data: allTags } = await query.graph({
    entity: "product_tag",
    fields: ["id", "value"],
  })
  const tagIdsByValue = new Map(
    allTags.map((tag) => [tag.value as string, tag.id as string])
  )

  // ---- The shared Size option and its missing values ------------------------

  const { data: existingOptions } = await query.graph({
    entity: "product_option",
    fields: ["id", "title", "values.value"],
    filters: { is_exclusive: false },
  })
  const sizeOption = existingOptions.find((option) => option.title === "Size")
  const conditionOption = existingOptions.find(
    (option) => option.title === "Condition"
  )

  if (!sizeOption) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      'No shared "Size" option found. Run the initial data seed first.'
    )
  }

  const sizeValues = (sizeOption.values ?? [])
    .map((value) => value?.value)
    .filter((value): value is string => Boolean(value))
  const missingSizeValues = [
    ...new Set([...Object.values(SIZE_RANGES).flat(), ONE_SIZE]),
  ].filter((value) => !sizeValues.includes(value))

  if (missingSizeValues.length) {
    await updateProductOptionsWorkflow(container).run({
      input: {
        selector: { id: sizeOption.id },
        // The update replaces the value list, so existing values are passed
        // along with the new ones.
        update: { values: [...sizeValues, ...missingSizeValues] },
      },
    })
    logger.info(
      `Added ${missingSizeValues.length} value(s) to the shared Size option`
    )
  }

  // ---- Prune the retail products --------------------------------------------

  const { data: existingProducts } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "options.id"],
  })
  const retailProductIds = existingProducts
    .filter((product) => product.handle?.startsWith(RETAIL_HANDLE_PREFIX))
    .map((product) => product.id as string)

  const deletedProductIds: string[] = []
  for (let start = 0; start < retailProductIds.length; start += DELETE_BATCH_SIZE) {
    const batch = retailProductIds.slice(start, start + DELETE_BATCH_SIZE)

    await deleteProductsWorkflow(container).run({ input: { ids: batch } })

    deletedProductIds.push(...batch)
    logger.info(
      `Deleted ${deletedProductIds.length}/${retailProductIds.length} retail product(s)`
    )
  }

  // Drop the categories the pruning emptied. A category with children can't
  // be deleted, but these are flat.
  const nonFashionCategoryNames = new Set(
    [...new Set(payload.products.map((product) => product.category))]
      .filter((slug) => !FASHION_CATEGORIES[slug])
      .map((slug) => categoryName(slug))
  )
  const { data: prunedCategories } = await query.graph({
    entity: "product_category",
    fields: ["id", "name", "products.id"],
  })
  const emptiedCategories = prunedCategories
    .filter(
      (category) =>
        nonFashionCategoryNames.has(category.name as string) &&
        !(category.products ?? []).length
    )
    .map((category) => category.id as string)

  if (emptiedCategories.length) {
    await deleteProductCategoriesWorkflow(container).run({
      input: emptiedCategories,
    })
    logger.info(`Deleted ${emptiedCategories.length} emptied category(ies)`)
  }

  // The Condition option only the retail products used has no purpose in a
  // fashion catalog.
  if (conditionOption) {
    const conditionOptionId = conditionOption.id as string
    const stillLinked = existingProducts.some(
      (product) =>
        !product.handle?.startsWith(RETAIL_HANDLE_PREFIX) &&
        (product.options ?? []).some((option) => option.id === conditionOptionId)
    )

    if (!stillLinked) {
      await deleteProductOptionsWorkflow(container).run({
        input: { ids: [conditionOptionId] },
      })
      logger.info("Deleted the unused Condition option")
    }
  }

  // ---- Build the products ---------------------------------------------------

  const { data: alreadySeeded } = await query.graph({
    entity: "product",
    fields: ["handle"],
  })
  const takenHandles = new Set(
    alreadySeeded.map((product) => product.handle).filter(Boolean)
  )

  const products: Record<string, unknown>[] = []
  const stockBySku = new Map<string, number>()

  for (const source of fashionProducts) {
    const handle = `${FASHION_HANDLE_PREFIX}${source.id}-${slugify(source.title)}`

    if (takenHandles.has(handle)) {
      continue
    }

    const images = source.images?.length ? source.images : [source.thumbnail]
    const gender = FASHION_CATEGORIES[source.category]
    const sizes = SIZE_RANGES[source.category] ?? [ONE_SIZE]
    const baseSku = `DJ-${source.id}`

    const variants = sizes.map((size, index) => {
      const sku = sizes.length > 1 ? `${baseSku}-${size}` : baseSku

      // Spread the source's real stock across the sizes.
      const quantity =
        Math.floor(source.stock / sizes.length) +
        (index < (source.stock % sizes.length) ? 1 : 0)
      stockBySku.set(sku, quantity)

      return {
        title: size,
        sku,
        options: { Size: size },
        manage_inventory: true,
        prices: currencyCodes.map((currency_code) => ({
          amount: Math.round(
            source.price * 100 * (CONVERSION_RATES[currency_code] ?? 0)
          ),
          currency_code,
        })),
      }
    })

    products.push({
      title: source.title,
      handle,
      subtitle: source.brand ?? undefined,
      description: source.description,
      status: ProductStatus.PUBLISHED,
      thumbnail: source.thumbnail,
      images: images.map((url) => ({ url })),
      weight: toGrams(source.weight),
      shipping_profile_id: shippingProfile.id,
      sales_channels: [{ id: salesChannel.id }],
      // Both the leaf and the parent category, so the parent's page, which
      // only reads its direct products, isn't empty.
      category_ids: [
        categoryIdsBySlug.get(source.category),
        categoryIdsByName.get(gender),
      ].filter((id): id is string => Boolean(id)),
      tag_ids: [...source.tags, GENDER_TAGS[gender]]
        .map((tag) => tagIdsByValue.get(tag))
        .filter((id): id is string => Boolean(id)),
      options: [{ id: sizeOption.id }],
      metadata: {
        source_id: source.id,
        source_category: source.category,
        source_sku: source.sku ?? "",
        rating: source.rating,
        discount_percentage: source.discountPercentage,
        warranty: source.warrantyInformation,
        return_policy: source.returnPolicy,
        shipping_information: source.shippingInformation,
      },
      variants,
    })
  }

  if (!products.length) {
    logger.info("Every fashion product already exists. Skipping creation.")
  }

  // ---- Create them ----------------------------------------------------------

  let created = 0

  for (let start = 0; start < products.length; start += BATCH_SIZE) {
    const batch = products.slice(start, start + BATCH_SIZE)

    await createProductsWorkflow(container).run({
      input: { products: batch as never },
    })

    created += batch.length
    logger.info(`Created ${created}/${products.length} fashion product(s)`)
  }

  // ---- Backfill real stock levels -------------------------------------------

  const { data: newVariants } = await query.graph({
    entity: "product_variant",
    fields: ["id", "sku", "inventory_items.inventory_item_id"],
  })

  // A level is unique per (inventory item, location), so skip ones that
  // already exist from earlier runs.
  const { data: existingLevels } = await query.graph({
    entity: "inventory_level",
    fields: ["inventory_item_id", "location_id", "stocked_quantity"],
  })
  const existingLevelKeys = new Set(
    existingLevels.map(
      (level) => `${level.inventory_item_id}:${level.location_id}`
    )
  )

  const inventoryLevels = newVariants
    .filter((variant) => Boolean(variant.sku) && variant.sku!.startsWith("DJ-"))
    .map((variant) => ({
      inventory_item_id: variant.inventory_items?.[0]?.inventory_item_id as string,
      location_id: stockLocation.id,
      stocked_quantity: stockBySku.get(variant.sku as string) ?? 0,
    }))
    .filter((level) => {
      if (!level.inventory_item_id) {
        return false
      }
      return !existingLevelKeys.has(
        `${level.inventory_item_id}:${level.location_id}`
      )
    })

  let levelsCreated = 0
  const LEVEL_BATCH_SIZE = 50

  for (
    let start = 0;
    start < inventoryLevels.length;
    start += LEVEL_BATCH_SIZE
  ) {
    const batch = inventoryLevels.slice(start, start + LEVEL_BATCH_SIZE)

    try {
      await createInventoryLevelsWorkflow(container).run({
        input: { inventory_levels: batch },
      })
      levelsCreated += batch.length
      logger.info(`Stocked ${levelsCreated}/${inventoryLevels.length} variant(s)`)
    } catch (error) {
      logger.warn(`Skipping a stock batch (likely already stocked): ${error}`)
    }
  }

  // ---- Make sure the search index caught up ---------------------------------

  // The workflow events are handled asynchronously, so a short-lived
  // `medusa exec` process can exit before they are consumed. Replaying the
  // writes here is awaited: deleted products leave the index, and `ingest`
  // upserts, so it is safe to run over every product.
  const search = container.resolve(Modules.SEARCH)

  for (
    let start = 0;
    start < deletedProductIds.length;
    start += SEARCH_DELETE_CHUNK_SIZE
  ) {
    const chunk = deletedProductIds.slice(start, start + SEARCH_DELETE_CHUNK_SIZE)

    await search.deleteDocuments({
      index: "product",
      filters: { id: chunk },
    })
  }

  const { data: allProducts } = await query.graph({
    entity: "product",
    fields: ["id"],
  })

  for (let start = 0; start < allProducts.length; start += INGEST_CHUNK_SIZE) {
    const chunk = allProducts.slice(start, start + INGEST_CHUNK_SIZE)

    await search.ingest({
      name: "product.created",
      data: chunk.map((product) => ({ id: product.id })),
    } as never)
  }

  logger.info(`Search index caught up for ${allProducts.length} product(s).`)
  logger.info(
    "Done. Open http://localhost:8000/store to see the fashion catalog."
  )
}
