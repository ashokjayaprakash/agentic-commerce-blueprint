import { getProductPrice } from "@lib/util/get-product-price"
import { HttpTypes } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import {
  colorValues,
  productBadge,
  sizeRange,
} from "@modules/products/lib/product-facts"
import Thumbnail from "../thumbnail"
import PreviewPrice from "./price"

export default async function ProductPreview({
  product,
  region: _region,
}: {
  product: HttpTypes.StoreProduct
  /** Kept for callers; every tile is a square photo. */
  isFeatured?: boolean
  region: HttpTypes.StoreRegion
}) {
  const { cheapestPrice } = getProductPrice({
    product,
  })
  const badge = productBadge(product)
  const colors = colorValues(product)
  const sizes = sizeRange(product)

  return (
    <LocalizedClientLink href={`/products/${product.handle}`} className="group">
      <div data-testid="product-wrapper">
        <div className="relative">
          <Thumbnail
            thumbnail={product.thumbnail}
            images={product.images}
            alt={product.title}
            size="full"
            isFeatured
          />
          {badge && (
            <span
              className="absolute left-3 top-3 rounded-full bg-white px-3 py-1 text-xs font-semibold text-brand-ink"
              data-testid="product-badge"
            >
              {badge}
            </span>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-x-2">
          <p
            className="text-base font-semibold text-brand-ink"
            data-testid="product-title"
          >
            {product.title}
          </p>
          {colors.length > 0 && (
            <div className="flex gap-x-1.5" data-testid="product-colors">
              {colors.map((color) => (
                <span
                  key={color}
                  title={color}
                  className="h-3 w-3 rounded-full border border-brand-line"
                  style={{ backgroundColor: color.toLowerCase() }}
                />
              ))}
            </div>
          )}
        </div>
        <div className="mt-1 flex items-baseline justify-between text-sm">
          <div className="flex items-center gap-x-2 font-bold text-brand-ink">
            {cheapestPrice && <PreviewPrice price={cheapestPrice} />}
          </div>
          {sizes && <span className="text-brand-ink2">{sizes}</span>}
        </div>
      </div>
    </LocalizedClientLink>
  )
}
