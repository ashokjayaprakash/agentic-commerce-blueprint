import { HttpTypes } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import Image from "next/image"

export type CategoryCard = {
  category: HttpTypes.StoreProductCategory
  products: HttpTypes.StoreProduct[]
}

const CategoryCards = ({ cards }: { cards: CategoryCard[] }) => {
  if (!cards.length) {
    return null
  }

  return (
    <section className="content-container py-8" data-testid="home-categories">
      <h2 className="mb-6 text-2xl font-bold text-brand-ink">Shop by category</h2>
      <ul className="grid gap-6 small:grid-cols-2">
        {cards.map(({ category, products }) => (
          <li key={category.id}>
            <LocalizedClientLink
              href={`/categories/${category.handle}`}
              className="group block"
            >
              <div className="relative aspect-video overflow-hidden rounded-xl bg-brand-soft">
                {(products[0]?.thumbnail || products[0]?.images?.[0]?.url) && (
                  <div className="absolute inset-x-0 top-1/2 h-[85%] -translate-y-1/2">
                    <Image
                      src={(products[0].thumbnail || products[0].images?.[0]?.url)!}
                      alt={category.name}
                      fill
                      sizes="(max-width: 1024px) 100vw, 50vw"
                      className="object-contain"
                    />
                  </div>
                )}
              </div>
              <p className="mt-3 text-lg font-semibold text-brand-ink">
                {category.name}
              </p>
              <p className="text-sm text-brand-ink2">
                {products.length} {products.length === 1 ? "product" : "products"}
              </p>
            </LocalizedClientLink>
          </li>
        ))}
      </ul>
    </section>
  )
}

export default CategoryCards
