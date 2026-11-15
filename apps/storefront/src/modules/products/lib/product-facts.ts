import { HttpTypes } from "@medusajs/types"

const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "2XL", "3XL"]

/** Orders S, M, L, XL...; unknown values keep their relative order at the end. */
export const sortSizes = (sizes: string[]): string[] => {
  const rank = (size: string) => {
    const index = SIZE_ORDER.indexOf(size.toUpperCase())
    return index === -1 ? SIZE_ORDER.length : index
  }
  return [...sizes].sort((a, b) => rank(a) - rank(b))
}

const optionValues = (product: HttpTypes.StoreProduct, title: string) =>
  product.options
    ?.find((option) => option.title?.toLowerCase() === title)
    ?.values?.map((value) => value.value)
    .filter((value): value is string => Boolean(value)) ?? []

/** "S–XL" from the Size option, or null when the product has no size option. */
export const sizeRange = (product: HttpTypes.StoreProduct): string | null => {
  const sizes = optionValues(product, "size")
  if (!sizes.length) {
    return null
  }
  const sorted = sortSizes(sizes)
  return sorted.length === 1
    ? sorted[0]
    : `${sorted[0]}–${sorted[sorted.length - 1]}`
}

/** Values of the Color / Colour option. */
export const colorValues = (product: HttpTypes.StoreProduct): string[] => [
  ...optionValues(product, "color"),
  ...optionValues(product, "colour"),
]

/** Tag shown on the tile ("Bestseller", "New"), set by the seed in metadata.badge. */
export const productBadge = (product: HttpTypes.StoreProduct): string | null =>
  typeof product.metadata?.badge === "string" && product.metadata.badge
    ? product.metadata.badge
    : null
