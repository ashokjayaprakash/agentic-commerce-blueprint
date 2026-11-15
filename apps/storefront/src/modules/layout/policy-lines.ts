import { convertToLocale } from "@lib/util/money"
import { StorePolicies } from "@lib/util/store-policies"

/** "Free shipping" / "10.00 shipping" (store currency); null when the region has no policies. */
export const shippingLine = (
  policies: StorePolicies | null,
  currencyCode: string
): string | null => {
  if (!policies) {
    return null
  }
  return policies.shippingRate === 0
    ? "Free shipping"
    : `${convertToLocale({
        amount: policies.shippingRate,
        currency_code: currencyCode,
      })} shipping`
}

/** "30-day free returns" / "30-day returns"; null when the region has no policies. */
export const returnsLine = (policies: StorePolicies | null): string | null =>
  policies
    ? `${policies.returnWindowDays}-day ${policies.freeReturns ? "free " : ""}returns`
    : null
