import React, { Suspense } from "react"

import { listProducts } from "@lib/data/products"
import { getStorePolicies } from "@lib/data/store-policies"
import { HttpTypes } from "@medusajs/types"
import { returnsLine } from "@modules/layout/policy-lines"
import VariantImageGallery from "@modules/products/components/image-gallery/variant-image-gallery"
import ProductActions from "@modules/products/components/product-actions"
import RelatedProducts from "@modules/products/components/related-products"
import ProductInfo from "@modules/products/templates/product-info"
import SkeletonRelatedProducts from "@modules/skeletons/templates/skeleton-related-products"
import { notFound } from "next/navigation"

type ProductTemplateProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  countryCode: string
}

const ProductTemplate = async ({
  product,
  region,
  countryCode,
}: ProductTemplateProps) => {
  if (!product || !product.id) {
    return notFound()
  }

  const [{ current }, category] = await Promise.all([
    getStorePolicies(countryCode),
    listProducts({
      regionId: region.id,
      queryParams: { id: [product.id], fields: "id,*categories", limit: 1 },
    })
      .then(({ response }) => response.products[0]?.categories?.[0]?.name)
      .catch(() => null),
  ])

  return (
    <>
      <div
        className="content-container grid gap-8 py-6 small:grid-cols-2 small:items-start small:gap-12 small:py-10"
        data-testid="product-container"
      >
        <VariantImageGallery product={product} />
        <div className="flex flex-col gap-y-5 small:sticky small:top-32">
          <ProductInfo product={product} category={category} />
          <ProductActions
            product={product}
            region={region}
            returnsLine={returnsLine(current)}
          />
        </div>
      </div>
      <div
        className="content-container my-16 small:my-32"
        data-testid="related-products-container"
      >
        <Suspense fallback={<SkeletonRelatedProducts />}>
          <RelatedProducts product={product} countryCode={countryCode} />
        </Suspense>
      </div>
    </>
  )
}

export default ProductTemplate
