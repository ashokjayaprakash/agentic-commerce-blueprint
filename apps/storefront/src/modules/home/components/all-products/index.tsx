import { HttpTypes } from "@medusajs/types"
import ProductPreview from "@modules/products/components/product-preview"

const AllProducts = ({
  products,
  region,
}: {
  products: HttpTypes.StoreProduct[]
  region: HttpTypes.StoreRegion
}) => (
  <section className="content-container py-8 small:py-12" data-testid="home-products">
    <h2 className="mb-6 text-2xl font-bold text-brand-ink">All products</h2>
    <ul className="grid grid-cols-2 gap-x-6 gap-y-10 small:grid-cols-4">
      {products.map((product) => (
        <li key={product.id}>
          <ProductPreview product={product} region={region} />
        </li>
      ))}
    </ul>
  </section>
)

export default AllProducts
