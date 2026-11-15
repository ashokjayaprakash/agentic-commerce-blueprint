import { HttpTypes } from "@medusajs/types"
import { clx } from "@modules/common/components/ui"
import { sortSizes } from "@modules/products/lib/product-facts"
import React from "react"

type OptionSelectProps = {
  option: HttpTypes.StoreProductOption
  current: string | undefined
  updateOption: (title: string, value: string) => void
  title: string
  name: string
  disabled: boolean
  /** Values that can't be bought (out of stock): shown struck through and disabled. */
  isValueUnavailable?: (value: string) => boolean
  "data-testid"?: string
}

const OptionSelect: React.FC<OptionSelectProps> = ({
  option,
  current,
  updateOption,
  title,
  name,
  "data-testid": dataTestId,
  disabled,
  isValueUnavailable,
}) => {
  const values = (option.values ?? []).map((v) => v.value)
  const filteredOptions =
    option.title?.toLowerCase() === "size" ? sortSizes(values) : values

  return (
    <fieldset className="flex flex-col gap-y-3" disabled={disabled}>
      <legend className="mb-1 text-sm font-semibold text-brand-ink">
        {title}
      </legend>
      <div
        className="flex flex-wrap gap-2"
        data-testid={dataTestId}
      >
        {filteredOptions.map((v) => {
          const id = `${name}-${v}`.replace(/[^A-Za-z0-9_-]/g, "-")
          const unavailable = !!isValueUnavailable?.(v)
          return (
            <label
              key={v}
              htmlFor={id}
              className={clx(
                "flex h-10 min-w-12 items-center justify-center rounded-full border px-4 text-sm font-semibold focus-within:ring-2 focus-within:ring-offset-1",
                {
                  "cursor-pointer": !unavailable,
                  "cursor-not-allowed": unavailable,
                  "border-brand-ink bg-brand-ink text-white": v === current,
                  "border-brand-line bg-white text-brand-ink hover:border-brand-ink":
                    v !== current && !unavailable,
                  "border-brand-line bg-white text-brand-ink2 line-through opacity-60":
                    unavailable,
                }
              )}
              data-testid="option-button"
            >
              <input
                type="radio"
                id={id}
                name={name}
                value={v}
                checked={v === current}
                disabled={unavailable}
                onChange={() => updateOption(option.id, v)}
                className="sr-only"
              />
              {v}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

export default OptionSelect
