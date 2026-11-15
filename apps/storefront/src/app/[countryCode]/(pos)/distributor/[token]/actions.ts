"use server"

const BACKEND = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL ?? "http://localhost:9000"

export type SendResult = { ok: true } | { ok: false; message: string }

// Posts Distributor A's answer to the backend; the token in the URL is the only credential.
export async function sendQuote(token: string, _prev: SendResult | null, form: FormData): Promise<SendResult> {
  const skus = form.getAll("sku").map(String)
  const lines = skus.flatMap((sku, i) => {
    const price = Number(form.getAll("price")[i])
    const date = String(form.getAll("date")[i])
    const scheme = String(form.getAll("scheme")[i]).trim()
    return price > 0 && date ? [{ sku, price, delivery_date: date, ...(scheme ? { scheme } : {}) }] : []
  })
  if (!lines.length) return { ok: false, message: "Enter a price and a date for at least one item." }
  const res = await fetch(`${BACKEND}/distributors/a/quotes/${encodeURIComponent(token)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ lines }),
    cache: "no-store",
  })
  if (res.ok) return { ok: true }
  const body = (await res.json().catch(() => ({}))) as { message?: string }
  return { ok: false, message: body.message ?? "Could not send the quote." }
}
