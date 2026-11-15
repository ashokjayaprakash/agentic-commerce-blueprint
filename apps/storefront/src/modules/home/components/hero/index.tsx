import { HttpTypes } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import HeroAskButton from "@modules/home/components/ask-button"
import Image from "next/image"

const Hero = ({ product }: { product?: HttpTypes.StoreProduct }) => {
  return (
    <section className="bg-brand-soft">
      <div className="content-container grid items-center gap-8 py-12 small:grid-cols-2 small:py-20">
        <div className="flex flex-col items-start gap-y-6">
          <span className="font-mono text-xs font-semibold uppercase tracking-widest text-brand-accent">
            Autumn basics
          </span>
          <h1 className="text-4xl font-bold leading-tight text-brand-ink small:text-5xl">
            Everyday clothes, made to be worn a lot.
          </h1>
          <p className="max-w-md text-base text-brand-ink2">
            Tees, sweatshirts and joggers in sizes S to XL. Shop the store
            yourself, ask our assistant, or let your own agent order for you.
          </p>
          <div className="flex flex-wrap gap-3">
            <LocalizedClientLink
              href="/store"
              className="inline-flex items-center rounded-full bg-brand-ink px-6 py-3 text-sm font-semibold text-white hover:opacity-90"
              data-testid="hero-shop-all"
            >
              Shop all
            </LocalizedClientLink>
            <HeroAskButton />
          </div>
        </div>
        {(product?.thumbnail || product?.images?.[0]?.url) && (
          <LocalizedClientLink
            href={`/products/${product.handle}`}
            className="relative block h-72 overflow-hidden rounded-xl bg-brand-soft small:h-[420px]"
          >
            <div className="absolute inset-x-0 top-1/2 h-[85%] -translate-y-1/2">
              <Image
                src={(product.thumbnail || product.images?.[0]?.url)!}
                alt={product.title}
                fill
                priority
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-contain"
              />
            </div>
          </LocalizedClientLink>
        )}
      </div>
    </section>
  )
}

export default Hero
