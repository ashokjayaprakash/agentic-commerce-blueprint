"use client"

import { useActionState } from "react"
import { sendQuote, type SendResult } from "./actions"

export type QuoteItem = { sku: string; title: string; qty: number; unit: string }

const unitLabel = (i: QuoteItem) => (i.unit === "unit" ? "" : ` ${i.unit}${i.qty > 1 ? "s" : ""}`)

export default function QuoteForm({ token, items, defaultDate }: { token: string; items: QuoteItem[]; defaultDate: string }) {
  const [state, action, pending] = useActionState<SendResult | null, FormData>(sendQuote.bind(null, token), null)
  if (state?.ok) {
    return <p className="rounded bg-green-50 p-4 text-green-800">Quote sent. Thank you!</p>
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      {items.map((i) => (
        <fieldset key={i.sku} className="rounded border border-gray-300 p-3">
          <legend className="px-1 font-semibold">
            {i.title}: {i.qty}
            {unitLabel(i)}
          </legend>
          <input type="hidden" name="sku" value={i.sku} />
          <label className="mt-1 block text-sm">
            Price per {i.unit} (₹)
            <input name="price" type="number" min="0" step="any" inputMode="decimal" className="mt-1 w-full rounded border border-gray-300 p-2" />
          </label>
          <label className="mt-2 block text-sm">
            Delivery date
            <input name="date" type="date" defaultValue={defaultDate} className="mt-1 w-full rounded border border-gray-300 p-2" />
          </label>
          <label className="mt-2 block text-sm">
            Scheme (optional)
            <input name="scheme" type="text" placeholder="e.g. 1 free per 10" className="mt-1 w-full rounded border border-gray-300 p-2" />
          </label>
        </fieldset>
      ))}
      {state && !state.ok && <p className="text-red-700">{state.message}</p>}
      <button type="submit" disabled={pending} className="rounded bg-blue-900 p-3 font-semibold text-white disabled:opacity-50">
        {pending ? "Sending..." : "Send quote"}
      </button>
    </form>
  )
}
