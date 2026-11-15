import { HttpTypes } from "@medusajs/types"

type ProductInfoProps = {
  product: HttpTypes.StoreProduct
  category?: string | null
}

const ProductInfo = ({ product, category }: ProductInfoProps) => {
  return (
    <div id="product-info" className="flex flex-col gap-y-3">
      <p className="text-sm text-mira-ink2" data-testid="product-eyebrow">
        Mira{category ? ` · ${category}` : ""}
      </p>
      <h1
        className="text-3xl font-bold leading-tight text-mira-ink"
        data-testid="product-title"
      >
        {product.title}
      </h1>
    </div>
  )
}

export default ProductInfo
