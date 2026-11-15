import { storyline } from "./storyline"

/** Format minor units using the currency's own minor-unit digits, in the storyline's locale. */
export const formatMoney = (minor: number, currency: string, locale: string = storyline.region.locale): string => {
  const formatter = new Intl.NumberFormat(locale, { style: "currency", currency })
  const digits = formatter.resolvedOptions().maximumFractionDigits ?? 2
  return formatter.format(minor / 10 ** digits)
}

/** Format a major-unit amount string such as "25.00". */
export const formatMajor = (amount: string | number, currency: string): string =>
  formatMoney(Math.round(Number(amount) * 100), currency)
