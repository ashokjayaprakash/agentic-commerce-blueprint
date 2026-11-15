/**
 * Item resolution for the counter agent (kirana TRD 6.2). Pure: no I/O, no clock.
 * Match the shopper's words against product aliases (fuzzy, so "Aashavadha atta" finds Aashirvaad), then decide
 * ok / choice / out. The usual variant is the one with salesShare >= AUTO_PICK_SHARE.
 */
export type Candidate = {
  variant_id: string
  sku: string
  title: string
  /** Variant title, e.g. "5 kg". */
  unit: string
  price: number
  available: number
  salesShare: number
  group?: string
  category?: string
  aliases: string[]
}

export type Match = Omit<Candidate, "aliases" | "category"> & { short: string }

export type Resolution = {
  resolution: "ok" | "choice" | "out" | "none"
  matches: Match[]
  /** Words that matched no product (e.g. a brand the shop does not carry: "Sunrise"); the matches are only offers. */
  not_found?: string[]
  substitute?: Match
  confirm?: string
}

export const AUTO_PICK_SHARE = 0.8
export const MAX_OPTIONS = 3
export const CONFIRM_QTY_ABOVE = 20
const TOKEN_MATCH = 0.85
const TIE = 0.05
const EXACT_BONUS = 0.1

/** Lower case, strip Latin diacritics (not Tamil vowel signs), split into words. */
export function tokens(text: string): string[] {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean)
}

// Words that say nothing about which product is meant.
const NOISE = /^(\d+|kg|g|gm|l|ml|litre|liter|pack|packet)$/

export function jaroWinkler(a: string, b: string): number {
  if (a === b) return 1
  if (!a || !b) return 0
  const range = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1)
  const am: boolean[] = []
  const bm: boolean[] = []
  let m = 0
  for (let i = 0; i < a.length; i++) {
    for (let j = Math.max(0, i - range); j < Math.min(b.length, i + range + 1); j++) {
      if (!bm[j] && a[i] === b[j]) {
        am[i] = bm[j] = true
        m++
        break
      }
    }
  }
  if (!m) return 0
  let t = 0
  let k = 0
  for (let i = 0; i < a.length; i++) {
    if (!am[i]) continue
    while (!bm[k]) k++
    if (a[i] !== b[k++]) t++
  }
  const jaro = (m / a.length + m / b.length + (m - t / 2) / m) / 3
  let prefix = 0
  while (prefix < 4 && a[prefix] === b[prefix]) prefix++
  return jaro + prefix * 0.1 * (1 - jaro)
}

/** Share of the shopper's meaningful words found (fuzzily) among the given words, 0..1. */
function coverage(query: string[], words: string[]): number {
  const meaningful = query
  if (!meaningful.length) return 0
  const hit = meaningful.filter((q) => words.some((w) => jaroWinkler(q, w) >= TOKEN_MATCH))
  return hit.length / meaningful.length
}

const shortName = (title: string) => title.replace(/\s+\d+(\.\d+)?\s?(kg|g|l|ml)$/i, "")

const toMatch = (c: Candidate): Match => ({
  variant_id: c.variant_id,
  sku: c.sku,
  title: c.title,
  short: shortName(c.title),
  unit: c.unit,
  price: c.price,
  available: c.available,
  salesShare: c.salesShare,
  group: c.group,
})

function substituteFor(item: Candidate, all: Candidate[]): Match | undefined {
  const inStock = all.filter((c) => c.available > 0 && c.variant_id !== item.variant_id)
  const pool = item.group
    ? inStock.filter((c) => c.group === item.group)
    : inStock.filter((c) => c.category && c.category === item.category)
  const near = pool.sort((a, b) => Math.abs(a.price - item.price) - Math.abs(b.price - item.price))[0]
  if (near) return toMatch(near)
  const fallback = item.group ? inStock.filter((c) => c.category && c.category === item.category) : []
  return fallback.length
    ? toMatch(fallback.sort((a, b) => Math.abs(a.price - item.price) - Math.abs(b.price - item.price))[0])
    : undefined
}

/**
 * `fillers`: spoken filler words from the storyline ("irukka", "kudunga"), ignored like units and numbers. Any other
 * word that matches no product at all (an unknown brand) makes the result a choice of the closest items, never a
 * direct add: "Sunrise tea" must not put Chakra Gold on the bill.
 */
export function resolveItem(text: string, catalog: Candidate[], qty?: number, fillers: string[] = []): Resolution {
  const skip = new Set(fillers.flatMap(tokens))
  const query = tokens(text).filter((w) => !NOISE.test(w) && !skip.has(w))
  const meaningful = query.join(" ")
  // An alias that is exactly what was said ("oil", "sunflower oil") beats one that merely contains it ("coconut oil").
  const exact = (c: Candidate) => (c.aliases.some((a) => tokens(a).join(" ") === meaningful) ? EXACT_BONUS : 0)
  // Aliases first; the product title only when no alias is close.
  let scored = catalog.map((c) => ({ c, s: coverage(query, c.aliases.flatMap(tokens)) + exact(c) }))
  if (!scored.some((x) => x.s >= 0.5)) scored = catalog.map((c) => ({ c, s: coverage(query, tokens(c.title)) }))
  const best = Math.max(0, ...scored.map((x) => x.s))
  if (best < 0.5) return { resolution: "none", matches: [] }

  const top = scored.filter((x) => x.s >= best - TIE).map((x) => x.c).sort((a, b) => b.salesShare - a.salesShare)

  const vocabulary = catalog.flatMap((c) => [...c.aliases.flatMap(tokens), ...tokens(c.title)])
  const notFound = query.filter((q) => !vocabulary.some((w) => jaroWinkler(q, w) >= TOKEN_MATCH))
  if (notFound.length) {
    const offers = top.filter((c) => c.available > 0).slice(0, MAX_OPTIONS).map(toMatch)
    return offers.length ? { resolution: "choice", matches: offers, not_found: notFound } : { resolution: "none", matches: [], not_found: notFound }
  }
  const named = top.length === 1
  const usual = named ? top[0] : top[0].salesShare >= AUTO_PICK_SHARE ? top[0] : undefined
  const confirm =
    qty !== undefined && qty > CONFIRM_QTY_ABOVE
      ? `Did you mean ${qty} x ${shortName((usual ?? top[0]).title)}?`
      : undefined
  const done = (r: Resolution): Resolution => (confirm ? { ...r, confirm } : r)

  // A generic word ("atta") whose most-bought variant is out of stock is an out of stock too.
  const wanted = usual ?? (top[0].available <= 0 && top.length > 1 ? top[0] : undefined)
  if (wanted) {
    if (wanted.available > 0) return done({ resolution: "ok", matches: [toMatch(wanted)] })
    return done({ resolution: "out", matches: [toMatch(wanted)], substitute: substituteFor(wanted, catalog) })
  }
  return done({
    resolution: "choice",
    matches: top.filter((c) => c.available > 0).slice(0, MAX_OPTIONS).map(toMatch),
  })
}
