import { Suspense } from "react"

import { listLocales } from "@lib/data/locales"
import { getLocale } from "@lib/data/locale-actions"
import { listRegions } from "@lib/data/regions"
import { StoreRegion } from "@medusajs/types"
import LocalizedClientLink from "@modules/common/components/localized-client-link"
import AskMiraButton from "@modules/layout/components/ask-mira-button"
import CartButton from "@modules/layout/components/cart-button"
import DemoBanner from "@modules/layout/components/demo-banner"
import Search from "@modules/layout/components/search"
import SideMenu from "@modules/layout/components/side-menu"

export default async function Nav() {
  const [regions, locales, currentLocale] = await Promise.all([
    listRegions().then((regions: StoreRegion[]) => regions),
    listLocales(),
    getLocale(),
  ])

  return (
    <div className="sticky top-0 inset-x-0 z-50 group">
      <DemoBanner />
      <header className="relative h-16 mx-auto border-b duration-200 bg-white border-mira-line">
        <nav className="content-container txt-xsmall-plus text-mira-ink2 flex items-center gap-x-4 w-full h-full text-small-regular">
          <div className="h-full flex items-center">
            <SideMenu regions={regions} locales={locales} currentLocale={currentLocale} />
          </div>

          <LocalizedClientLink
            href="/"
            className="flex items-center gap-x-2 text-[26px] font-bold leading-none text-mira-ink"
            data-testid="nav-store-link"
          >
            <span
              aria-hidden
              className="h-2.5 w-2.5 rounded-full bg-mira-accent"
            />
            Mira
          </LocalizedClientLink>

          <div className="hidden small:flex items-center gap-x-6 text-sm font-semibold text-mira-ink">
            <LocalizedClientLink href="/categories/tops" data-testid="nav-tops-link">
              Tops
            </LocalizedClientLink>
            <LocalizedClientLink href="/categories/bottoms" data-testid="nav-bottoms-link">
              Bottoms
            </LocalizedClientLink>
            <LocalizedClientLink href="/store?sortBy=created_at" data-testid="nav-new-link">
              New
            </LocalizedClientLink>
          </div>

          <div className="flex items-center gap-x-4 h-full flex-1 justify-end">
            <Search />
            <AskMiraButton />
            <div className="hidden small:flex items-center gap-x-6 h-full">
              <LocalizedClientLink
                className="hover:text-mira-ink"
                href="/account"
                data-testid="nav-account-link"
              >
                Account
              </LocalizedClientLink>
            </div>
            <Suspense
              fallback={
                <LocalizedClientLink
                  className="hover:text-mira-ink flex gap-2"
                  href="/cart"
                  data-testid="nav-cart-link"
                >
                  Bag (0)
                </LocalizedClientLink>
              }
            >
              <CartButton />
            </Suspense>
          </div>
        </nav>
      </header>
    </div>
  )
}
