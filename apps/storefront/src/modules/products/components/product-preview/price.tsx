import { VariantPrice } from "types/global"

export default async function PreviewPrice({ price }: { price: VariantPrice }) {
  if (!price) {
    return null
  }

  return (
    <>
      {price.price_type === "sale" && (
        <span
          className="font-normal line-through text-brand-ink2"
          data-testid="original-price"
        >
          {price.original_price}
        </span>
      )}
      <span data-testid="price">{price.calculated_price}</span>
    </>
  )
}
