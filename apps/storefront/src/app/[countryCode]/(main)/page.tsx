import { Metadata } from "next"

import { listProducts } from "@lib/data/products"
import { getRegion, listRegions } from "@lib/data/regions"
import { getStorePolicies } from "@lib/data/store-policies"
import AllProducts from "@modules/home/components/all-products"
import CategoryCards from "@modules/home/components/category-cards"
import Hero from "@modules/home/components/hero"
import ValueStrip from "@modules/home/components/value-strip"
import { returnsLine, shippingLine } from "@modules/layout/policy-lines"
import { toJsonLd } from "@lib/util/product-structured-data"
import { getSiteOrigin, listCountryCodes, STORE_NAME } from "@lib/util/site"
import { buildRegionsReturnPolicies } from "@lib/util/store-policies"

export const dynamic = "force-static"
export const revalidate = 60

export async function generateMetadata(props: {
  params: Promise<{ countryCode: string }>
}): Promise<Metadata> {
  const { countryCode } = await props.params
  const [origin, regions] = await Promise.all([getSiteOrigin(), listRegions()])

  return {
    title: `${STORE_NAME} · Everyday apparel`,
    description: "Everyday clothes, made to be worn a lot.",
    alternates: {
      canonical: `${origin}/${countryCode}`,
      languages: {
        ...Object.fromEntries(
          listCountryCodes(regions).map((code) => [
            `en-${code.toUpperCase()}`,
            `${origin}/${code}`,
          ])
        ),
        "x-default": origin,
      },
    },
  }
}

export default async function Home(props: {
  params: Promise<{ countryCode: string }>
}) {
  const params = await props.params

  const { countryCode } = params

  const region = await getRegion(countryCode)

  if (!region) {
    return null
  }

  const [
    {
      response: { products },
    },
    { current, currencyCode },
  ] = await Promise.all([
    listProducts({
      regionId: region.id,
      queryParams: {
        limit: 100,
        fields:
          "*variants.calculated_price,+variants.inventory_quantity,*variants.options,+metadata,+tags,*categories",
      },
    }),
    getStorePolicies(countryCode),
  ])

  const categoryCards = Array.from(
    new Map(
      products.flatMap((product) =>
        (product.categories ?? []).map((category) => [category.id, category])
      )
    ).values()
  )
    .filter((category) => !category.parent_category_id)
    .map((category) => ({
      category,
      products: products.filter((product) =>
        product.categories?.some((c) => c.id === category.id)
      ),
    }))

  const heroProduct =
    products.find((product) => product.handle === "crew-sweatshirt") ??
    products[0]

  const [origin, regions] = await Promise.all([getSiteOrigin(), listRegions()])
  const homeUrl = `${origin}/${countryCode}`
  const returnPolicies = buildRegionsReturnPolicies(regions)
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: STORE_NAME,
      url: origin,
      ...(returnPolicies.length
        ? { hasMerchantReturnPolicy: returnPolicies }
        : {}),
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: STORE_NAME,
      url: homeUrl,
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${homeUrl}/search?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
  ]

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: toJsonLd(structuredData) }}
      />
      <Hero product={heroProduct} />
      <ValueStrip
        shipping={shippingLine(current, currencyCode)}
        returns={returnsLine(current)}
      />
      <CategoryCards cards={categoryCards} />
      <AllProducts products={products} region={region} />
    </>
  )
}
