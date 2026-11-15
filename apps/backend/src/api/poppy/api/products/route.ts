import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { ContainerRegistrationKeys, QueryContext } from "@medusajs/framework/utils"
import { PUBLIC_ORIGIN } from "../../../../lib/better-auth"
import { requireSession, withPoppy } from "../../../../lib/poppy/session"

type PricedVariant = {
  id: string
  title?: string | null
  sku?: string | null
  calculated_price?: { calculated_amount?: number | null } | null
}
type ProductRow = {
  id: string
  title: string
  handle: string
  description?: string | null
  thumbnail?: string | null
  variants?: PricedVariant[] | null
}

/** The product thumbnail as an absolute URL, or null when it has none. */
const absoluteUrl = (url?: string | null): string | null => (url ? new URL(url, PUBLIC_ORIGIN).toString() : null)

const IGNORED_TOKENS = new Set([
  "xs", "s", "m", "l", "xl", "xxl",
  "a", "an", "the", "in", "under", "over", "for", "with", "and", "or", "me", "i", "want", "something", "find", "size", "of", "to",
])

/** Lowercase word tokens of a query, minus stopwords, sizes, prices/numbers and 1-char words. */
export const searchTokens = (q: string): string[] =>
  q
    .toLowerCase()
    .split(/[^\p{L}\p{N}\p{Sc}.]+/u)
    .filter((t) => t.length >= 2 && !IGNORED_TOKENS.has(t) && !/^\p{Sc}?\d[\d.,]*\p{Sc}?$/u.test(t))

/** Products matching ANY token, most matching tokens first (stable); all products when there are no tokens. */
export const rankProducts = <T extends { title: string; handle: string; description?: string | null }>(
  products: T[],
  tokens: string[]
): T[] => {
  if (!tokens.length) return products
  return products
    .map((p) => {
      const text = `${p.title} ${p.handle} ${p.description ?? ""}`.toLowerCase()
      return { p, score: tokens.filter((t) => text.includes(t)).length }
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((x) => x.p)
}

const REGION_COUNTRY = process.env.NEXT_PUBLIC_DEFAULT_REGION || "dk"

// GET /poppy/api/products?q= : published products priced in the store's
// default region (its currency comes from the region). A signed-out Session is enough.
export const GET = withPoppy(async (req: MedusaRequest, res: MedusaResponse) => {
  await requireSession(req)
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)

  const { data: regions } = await query.graph({
    entity: "region",
    fields: ["id", "currency_code", "countries.iso_2"],
  })
  const region = (regions as Array<{ id: string; currency_code: string; countries?: Array<{ iso_2?: string }> }>).find(
    (r) => r.countries?.some((c) => c.iso_2 === REGION_COUNTRY)
  )
  if (!region) {
    res.status(503).json({ error: "region_not_configured" })
    return
  }

  const { data } = await query.graph({
    entity: "product",
    fields: ["id", "title", "handle", "description", "thumbnail", "variants.id", "variants.title", "variants.sku", "variants.calculated_price.*"],
    filters: { status: "published" },
    context: {
      variants: {
        calculated_price: QueryContext({ region_id: region.id, currency_code: region.currency_code }),
      },
    },
  })

  const tokens = searchTokens(typeof req.query.q === "string" ? req.query.q : "")
  const products = rankProducts(data as ProductRow[], tokens)
    .slice(0, 20)
    .map((p) => ({
      id: p.id,
      title: p.title,
      handle: p.handle,
      description: p.description ?? "",
      thumbnail: absoluteUrl(p.thumbnail),
      variants: (p.variants ?? []).map((v) => ({
        id: v.id,
        title: v.title ?? "",
        sku: v.sku ?? null,
        price:
          v.calculated_price?.calculated_amount == null
            ? null
            : {
                amount: Number(v.calculated_price.calculated_amount).toFixed(2),
                currency: region.currency_code.toUpperCase(),
              },
      })),
    }))
  res.json({ products })
})
