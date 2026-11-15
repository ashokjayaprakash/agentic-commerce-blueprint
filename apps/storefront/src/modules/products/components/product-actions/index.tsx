"use client"

import { addToCart } from "@lib/data/cart"
import { useIntersection } from "@lib/hooks/use-in-view"
import { notifyCartUpdated } from "@lib/util/cart-events"
import { getProductPrice } from "@lib/util/get-product-price"
import { isVariantInStock } from "@lib/util/inventory"
import { HttpTypes } from "@medusajs/types"
import { useBrand } from "@modules/assistant/brand"
import { openAssistant } from "@modules/assistant/open"
import OptionSelect from "@modules/products/components/product-actions/option-select"
import { isEqual } from "lodash"
import { useParams, usePathname } from "next/navigation"
import { FormEvent, useEffect, useMemo, useRef, useState } from "react"
import ProductPrice from "../product-price"
import MobileActions from "./mobile-actions"
import { useRouter } from "next/navigation"

type ProductActionsProps = {
  product: HttpTypes.StoreProduct
  region: HttpTypes.StoreRegion
  disabled?: boolean
  /** Returns line from region policies ("30-day returns"); omitted when not set. */
  returnsLine?: string | null
}

const optionsAsKeymap = (
  variantOptions: HttpTypes.StoreProductVariant["options"]
) => {
  return variantOptions?.reduce((acc: Record<string, string>, varopt) => {
    if (varopt.option_id) acc[varopt.option_id] = varopt.value
    return acc
  }, {})
}

const getDefaultVariant = (product: HttpTypes.StoreProduct) =>
  product.variants?.find(isVariantInStock) ?? product.variants?.[0]

export default function ProductActions({
  product,
  disabled,
  returnsLine,
}: ProductActionsProps) {
  const { agentName } = useBrand()
  const router = useRouter()
  const pathname = usePathname()
  // Preselected on the server so the form posts a valid variant without JavaScript.
  // The page is statically rendered, so `?v_id=` is applied after hydration.
  const [options, setOptions] = useState<Record<string, string | undefined>>(
    () => optionsAsKeymap(getDefaultVariant(product)?.options ?? null) ?? {}
  )
  const [isUrlVariantApplied, setIsUrlVariantApplied] = useState(false)
  const [isAdding, setIsAdding] = useState(false)
  const countryCode = useParams().countryCode as string

  const selectedVariant = useMemo(() => {
    if (!product.variants || product.variants.length === 0) {
      return
    }

    return product.variants.find((v) => {
      const variantOptions = optionsAsKeymap(v.options)
      return isEqual(variantOptions, options)
    })
  }, [product.variants, options])

  // update the options when a variant is selected
  const setOptionValue = (optionId: string, value: string) => {
    setOptions((prev) => ({
      ...prev,
      [optionId]: value,
    }))
  }

  //check if the selected options produce a valid variant
  const isValidVariant = useMemo(() => {
    return product.variants?.some((v) => {
      const variantOptions = optionsAsKeymap(v.options)
      return isEqual(variantOptions, options)
    })
  }, [product.variants, options])

  useEffect(() => {
    const variantId = new URLSearchParams(window.location.search).get("v_id")
    const variant = product.variants?.find((v) => v.id === variantId)
    if (variant) {
      setOptions(optionsAsKeymap(variant.options) ?? {})
    }
    setIsUrlVariantApplied(true)
  }, [product.variants])

  useEffect(() => {
    if (!isUrlVariantApplied) {
      return
    }

    const params = new URLSearchParams(window.location.search)
    const value = isValidVariant ? selectedVariant?.id : null

    if (params.get("v_id") === value) {
      return
    }

    if (value) {
      params.set("v_id", value)
    } else {
      params.delete("v_id")
    }

    router.replace(pathname + "?" + params.toString())
  }, [selectedVariant, isValidVariant, isUrlVariantApplied])

  const inStock = useMemo(
    () => isVariantInStock(selectedVariant),
    [selectedVariant]
  )

  // A value is unavailable when no in-stock variant has it with the other chosen options.
  const isValueUnavailable = (optionId: string, value: string) =>
    !product.variants?.some(
      (v) =>
        isVariantInStock(v) &&
        isEqual(optionsAsKeymap(v.options), { ...options, [optionId]: value })
    )

  const LOW_STOCK_AT = 5
  const lowStock =
    selectedVariant?.manage_inventory &&
    !selectedVariant.allow_backorder &&
    inStock &&
    (selectedVariant.inventory_quantity ?? Infinity) <= LOW_STOCK_AT
      ? selectedVariant.inventory_quantity
      : null
  const stockText = lowStock ? `${lowStock} left` : inStock ? "In stock" : "Out of stock"
  const policyLine = [selectedVariant && isValidVariant ? stockText : null, returnsLine]
    .filter(Boolean)
    .join(" · ")

  const selectedPrice = selectedVariant
    ? getProductPrice({ product, variantId: selectedVariant.id }).variantPrice
    : null

  const actionsRef = useRef<HTMLDivElement>(null)

  const inView = useIntersection(actionsRef, "0px")

  // add the selected variant to the cart
  const handleAddToCart = async () => {
    if (!selectedVariant?.id) return null

    setIsAdding(true)

    await addToCart({
      variantId: selectedVariant.id,
      quantity: 1,
      countryCode,
    })
    notifyCartUpdated()

    setIsAdding(false)
  }

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    handleAddToCart()
  }

  return (
    <>
      <div className="flex flex-col gap-y-4" ref={actionsRef}>
        <form
          method="post"
          action={`/${countryCode}/cart/add`}
          onSubmit={handleSubmit}
          className="flex flex-col gap-y-4"
          {...{
            toolname: "add_to_cart",
            tooldescription:
              "Add the selected product variant to the shopping cart",
          }}
        >
          <input type="hidden" name="product_id" value={product.id} />
          <input
            type="hidden"
            name="variant_id"
            value={isValidVariant ? selectedVariant?.id ?? "" : ""}
          />
          <input type="hidden" name="quantity" value="1" />
          <ProductPrice product={product} variant={selectedVariant} />

          {(product.variants?.length ?? 0) > 1 && (
            <div className="flex flex-col gap-y-4">
              {(product.options || []).map((option) => {
                return (
                  <div key={option.id}>
                    <OptionSelect
                      option={option}
                      current={options[option.id]}
                      updateOption={setOptionValue}
                      title={option.title ?? ""}
                      name={`options[${option.id}]`}
                      data-testid="product-options"
                      disabled={!!disabled || isAdding}
                      isValueUnavailable={(value) =>
                        isValueUnavailable(option.id, value)
                      }
                    />
                  </div>
                )
              })}
            </div>
          )}

          {product.description && (
            <p
              className="whitespace-pre-line text-brand-ink2"
              data-testid="product-description"
            >
              {product.description}
            </p>
          )}

          <button
            type="submit"
            disabled={
              !inStock ||
              !selectedVariant ||
              !!disabled ||
              isAdding ||
              !isValidVariant
            }
            className="h-12 w-full rounded-full bg-brand-ink font-semibold text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
            data-testid="add-product-button"
          >
            {!selectedVariant
              ? "Select variant"
              : !inStock || !isValidVariant
              ? "Out of stock"
              : `Add to bag${selectedPrice ? ` · ${selectedPrice.calculated_price}` : ""}`}
          </button>
        </form>
        <div className="mt-2 flex items-center gap-x-2 rounded-xl border border-dashed border-brand-line px-4 py-3 text-sm text-brand-ink2">
          <span className="text-brand-accent">✦</span>
          <span>Not sure about the size?</span>
          <button
            type="button"
            onClick={() =>
              openAssistant({
                product: { handle: product.handle ?? "", title: product.title },
              })
            }
            className="font-semibold text-brand-accent hover:underline"
            data-testid="product-ask-agent"
          >
            Ask {agentName}
          </button>
        </div>
        {policyLine && (
          <p className="text-sm text-brand-ink2" data-testid="product-policy-line">
            {policyLine}
          </p>
        )}
        <MobileActions
          product={product}
          variant={selectedVariant}
          options={options}
          updateOptions={setOptionValue}
          inStock={inStock}
          handleAddToCart={handleAddToCart}
          isAdding={isAdding}
          show={!inView}
          optionsDisabled={!!disabled || isAdding}
        />
      </div>
    </>
  )
}
