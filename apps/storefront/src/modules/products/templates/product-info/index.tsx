import { STORE_NAME } from "@lib/util/site"
import { HttpTypes } from "@medusajs/types"

type ProductInfoProps = {
  product: HttpTypes.StoreProduct
  category?: string | null
}

const ProductInfo = ({ product, category }: ProductInfoProps) => {
  return (
    <div id="product-info" className="flex flex-col gap-y-3">
      <p className="text-sm text-brand-ink2" data-testid="product-eyebrow">
        {STORE_NAME}{category ? ` · ${category}` : ""}
      </p>
      <h1
        className="text-3xl font-bold leading-tight text-brand-ink"
        data-testid="product-title"
      >
        {product.title}
      </h1>
    </div>
  )
}

export default ProductInfo
