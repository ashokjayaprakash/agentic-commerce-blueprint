"use client"

import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js"
import type { Stripe } from "@stripe/stripe-js"
import { loadStripe } from "@stripe/stripe-js/pure"
import { useParams } from "next/navigation"
import { useState } from "react"
import { useBrand } from "../brand"

import { formatMoney } from "@lib/util/money"

/** Cards render tool output only, never model text (DESIGN §2 principle 4). */

export type Variant = { variantId: string; title: string; price: string; inStock: boolean }

export type Product = {
  productId: string
  title: string
  description?: string
  image?: string
  link: string
  variants: Variant[]
}

export type Refusal = { refusal: true; message: string; code?: string; buyLink?: string }

export const isRefusal = (o: unknown): o is Refusal => (o as Refusal | undefined)?.refusal === true

export type Send = (text: string) => void

const btnPrimary =
  "rounded-full bg-brand-ink px-4 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 disabled:opacity-50"
const btnOutline =
  "rounded-full border border-brand-line bg-white px-4 py-2 text-sm font-semibold text-brand-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 disabled:opacity-50"

/** ---------- assistant text: a small markdown subset, rendered as elements (never as HTML) ---------- */

const INLINE = /\*\*(.+?)\*\*|\*(.+?)\*|\[([^\]]+)\]\(([^)\s]+)\)/g

function Inline({ text, countryCode }: { text: string; countryCode: string }) {
  const out: React.ReactNode[] = []
  let last = 0
  for (const m of Array.from(text.matchAll(INLINE))) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1] !== undefined) out.push(<strong key={m.index}>{m[1]}</strong>)
    else if (m[2] !== undefined) out.push(<em key={m.index}>{m[2]}</em>)
    else {
      const url = m[4]
      const internal = url.startsWith("/") && !url.startsWith("//")
      if (internal || /^https?:\/\//.test(url)) {
        const href = internal && !url.startsWith(`/${countryCode}`) && !url.startsWith("/api") ? `/${countryCode}${url}` : url
        out.push(
          <a key={m.index} href={href} className="text-brand-accent underline" {...(internal ? {} : { target: "_blank", rel: "noreferrer" })}>
            {m[3]}
          </a>
        )
      } else out.push(m[0])
    }
    last = m.index + m[0].length
  }
  if (last < text.length) out.push(text.slice(last))
  return <>{out}</>
}

export function Markdown({ text }: { text: string }) {
  const { countryCode } = useParams<{ countryCode: string }>()
  const blocks: Array<{ list: boolean; lines: string[] }> = []
  for (const line of text.split("\n")) {
    if (!line.trim()) {
      blocks.push({ list: false, lines: [] })
      continue
    }
    const item = line.match(/^\s*(?:[-*]|\d+\.)\s+(.*)$/)
    const prev = blocks[blocks.length - 1]
    if (item) {
      if (prev?.list) prev.lines.push(item[1])
      else blocks.push({ list: true, lines: [item[1]] })
    } else if (prev && !prev.list && prev.lines.length) prev.lines.push(line)
    else blocks.push({ list: false, lines: [line] })
  }
  return (
    <div className="space-y-2 text-sm text-brand-ink">
      {blocks
        .filter((b) => b.lines.length)
        .map((b, i) =>
          b.list ? (
            <ul key={i} className="list-disc space-y-1 pl-5">
              {b.lines.map((l, j) => (
                <li key={j}>
                  <Inline text={l} countryCode={countryCode} />
                </li>
              ))}
            </ul>
          ) : (
            <p key={i}>
              {b.lines.map((l, j) => (
                <span key={j}>
                  {j > 0 && <br />}
                  <Inline text={l} countryCode={countryCode} />
                </span>
              ))}
            </p>
          )
        )}
    </div>
  )
}

/** ---------- step chips and suggestions (§6.4) ---------- */

const STEP_LABELS: Record<string, string> = {
  searchCatalog: "Searched catalog",
  getProduct: "Checked product",
  addToCart: "Added to cart",
  getCart: "Checked cart",
  removeFromCart: "Removed from cart",
  planCheckout: "Prepared checkout",
  setShippingAddress: "Saved address",
  purchase: "Placed order",
  getOrder: "Looked up order",
  getPolicy: "Checked policy",
  startReturn: "Checked return",
  confirmReturn: "Return requested",
}

const PURCHASE_LABELS: Record<string, string> = {
  completed: "Placed order",
  needs_buyer_payment: "Ready to pay",
  price_changed: "Price changed",
  declined: "Payment declined",
}

export function StepChip({ tool, running, status }: { tool: string; running: boolean; status?: string }) {
  const label = tool === "purchase" && status ? (PURCHASE_LABELS[status] ?? STEP_LABELS[tool]) : STEP_LABELS[tool]
  if (!label) return null
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-brand-line bg-white px-3 py-1 text-xs text-brand-ink2">
      {running ? (
        <span className="h-3 w-3 animate-spin rounded-full border-2 border-brand-line border-t-brand-ink2" />
      ) : (
        <span className="h-2 w-2 rounded-full bg-brand-ok" />
      )}
      {label}
      {running && "…"}
    </div>
  )
}

const SUGGESTIONS: Record<string, string[]> = {
  searchCatalog: ["Show cheaper", "Only in M", "Compare these"],
  addToCart: ["Checkout", "Add matching joggers", "Show my cart"],
  purchase: ["Where's my order?", "Start a return"],
  confirmReturn: ["Where's my order?", "Return policy"],
}

export function Suggestions({ lastTool, onSend, disabled }: { lastTool?: string; onSend: Send; disabled: boolean }) {
  const items = lastTool ? SUGGESTIONS[lastTool] : undefined
  if (!items) return null
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((s) => (
        <button key={s} disabled={disabled} onClick={() => onSend(s)} className={`${btnOutline} !px-3 !py-1 !text-xs`}>
          {s}
        </button>
      ))}
    </div>
  )
}

/** ---------- product cards (§6.5) ---------- */

const productHref = (link: string, countryCode: string) =>
  link.startsWith(`/${countryCode}`) ? link : `/${countryCode}${link}`

function SizeChips({
  variants,
  selected,
  onSelect,
}: {
  variants: Variant[]
  selected?: string
  onSelect: (id: string) => void
}) {
  return (
    <div className="flex flex-wrap gap-1">
      {variants.map((v) => (
        <button
          key={v.variantId}
          type="button"
          disabled={!v.inStock}
          aria-pressed={selected === v.variantId}
          onClick={() => onSelect(v.variantId)}
          className={`rounded-full border px-2.5 py-0.5 text-xs focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent ${
            selected === v.variantId ? "border-brand-ink bg-brand-ink text-white" : "border-brand-line bg-white text-brand-ink"
          } ${!v.inStock ? "cursor-not-allowed text-brand-ink2 line-through opacity-50" : ""}`}
        >
          {v.title}
        </button>
      ))}
    </div>
  )
}

function ProductTile({ product, onSend, disabled, large }: { product: Product; onSend: Send; disabled: boolean; large?: boolean }) {
  const { countryCode } = useParams<{ countryCode: string }>()
  const [selected, setSelected] = useState<string>()
  const chosen = product.variants.find((v) => v.variantId === selected)
  const inStock = product.variants.some((v) => v.inStock)
  return (
    <div className="flex flex-col gap-2 text-sm">
      <div className="aspect-square overflow-hidden rounded-xl bg-brand-soft">
        {/* eslint-disable-next-line @next/next/no-img-element -- catalog photos come from arbitrary hosts */}
        {product.image && <img src={product.image} alt={product.title} className="h-full w-full object-cover" />}
      </div>
      <a href={productHref(product.link, countryCode)} className="font-semibold text-brand-ink hover:underline">
        {product.title}
      </a>
      <div className="flex items-baseline justify-between">
        <span className="font-bold text-brand-ink">{product.variants[0]?.price ?? ""}</span>
        <span className={`text-xs ${inStock ? "text-brand-ok" : "text-brand-warn"}`}>{inStock ? "In stock" : "Sold out"}</span>
      </div>
      {large && product.description && <p className="line-clamp-3 text-brand-ink2">{product.description}</p>}
      <SizeChips variants={product.variants} selected={selected} onSelect={setSelected} />
      <button
        disabled={disabled || !chosen}
        onClick={() => chosen && onSend(`Add the ${product.title} in ${chosen.title} to my cart`)}
        className={`${btnPrimary} !py-1.5`}
      >
        {chosen ? "Add to cart" : "Pick a size"}
      </button>
    </div>
  )
}

export function ProductGrid({
  products,
  onSend,
  disabled,
  compact,
}: {
  products: Product[]
  onSend: Send
  disabled: boolean
  compact?: boolean
}) {
  return (
    <div className="grid gap-3" style={{ gridTemplateColumns: compact ? "minmax(0, 1fr)" : "repeat(auto-fill, minmax(150px, 1fr))" }}>
      {products.slice(0, 6).map((p) => (
        <ProductTile key={p.productId} product={p} onSend={onSend} disabled={disabled} />
      ))}
    </div>
  )
}

export function ProductDetail({ product, onSend, disabled }: { product: Product; onSend: Send; disabled: boolean }) {
  return (
    <div className="max-w-xs">
      <ProductTile product={product} onSend={onSend} disabled={disabled} large />
    </div>
  )
}

/** ---------- refusal ---------- */

export function RefusalCard({ refusal }: { refusal: Refusal }) {
  const { countryCode } = useParams<{ countryCode: string }>()
  return (
    <div className="rounded-xl bg-brand-soft p-3 text-sm text-brand-ink">
      {refusal.code && <div className="mb-1 font-mono text-xs text-brand-error">{refusal.code}</div>}
      <p>{refusal.message}</p>
      {refusal.buyLink && (
        <a className="mt-1 inline-block text-brand-accent underline" href={`/${countryCode}${refusal.buyLink}`}>
          Continue in the store
        </a>
      )}
    </div>
  )
}

/** ---------- money helpers (display strings come from tools, formatted in the store locale) ---------- */

export const toMinor = (s: string | undefined) => Math.round(parseFloat((s ?? "").replace(/[^0-9.]/g, "") || "0") * 100)
const STORE_CURRENCY = process.env.NEXT_PUBLIC_STORE_CURRENCY ?? "usd"
const STORE_LOCALE = process.env.NEXT_PUBLIC_STORE_LOCALE ?? "en-US"
export const fmt = (minor: number, currency: string = STORE_CURRENCY) => formatMoney(minor, currency, STORE_LOCALE)
/** A major-unit amount (e.g. "25.00" or 25) in the given currency. */
const fmtMajor = (amount: string | number, currency?: string) => fmt(Math.round(Number(amount) * 100), currency)

/** What a card knows about a variant, learned from earlier catalog results. */
export type VariantInfo = { title: string; size: string; image?: string }
export type VariantLookup = Map<string, VariantInfo>

export type CartLine = { variantId: string; title: string; quantity: number; unitPrice: string }
export type CartData = {
  id?: string
  lines: CartLine[]
  subtotal: string
  total: string
  readyToPay?: boolean
  buyer?: Buyer
}

/** Shipping = total - subtotal once the checkout has an address; before that the cart has none. */
const shippingOf = (cart: Pick<CartData, "subtotal" | "total">) => {
  const diff = toMinor(cart.total) - toMinor(cart.subtotal)
  return diff > 0 ? fmt(diff) : undefined
}

function LineItems({ lines, lookup }: { lines: CartLine[]; lookup: VariantLookup }) {
  return (
    <ul className="divide-y divide-brand-line">
      {lines.map((l) => {
        const info = lookup.get(l.variantId)
        const size = info?.size ?? (l.title.includes(" / ") ? l.title.split(" / ").pop() : undefined)
        return (
          <li key={l.variantId} className="flex items-center gap-3 py-2 text-sm">
            <div className="h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-brand-soft">
              {/* eslint-disable-next-line @next/next/no-img-element -- catalog photos come from arbitrary hosts */}
              {info?.image && <img src={info.image} alt={info.title} className="h-full w-full object-cover" />}
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-brand-ink">{info?.title ?? l.title.split(" / ")[0]}</div>
              <div className="text-xs text-brand-ink2">
                {size ? `Size ${size} · ` : ""}Qty {l.quantity}
              </div>
            </div>
            <div className="font-semibold text-brand-ink">{fmt(toMinor(l.unitPrice) * l.quantity)}</div>
          </li>
        )
      })}
    </ul>
  )
}

function Totals({ cart }: { cart: CartData }) {
  const shipping = shippingOf(cart)
  return (
    <dl className="space-y-1 border-t border-brand-line pt-2 text-sm">
      <div className="flex justify-between text-brand-ink2">
        <dt>Subtotal</dt>
        <dd>{cart.subtotal}</dd>
      </div>
      <div className="flex justify-between text-brand-ink2">
        <dt>Shipping</dt>
        <dd>{shipping ?? "At checkout"}</dd>
      </div>
      <div className="flex justify-between font-bold text-brand-ink">
        <dt>Total</dt>
        <dd>{cart.total}</dd>
      </div>
    </dl>
  )
}

export function CartCard({
  cart,
  lookup,
  onSend,
  disabled,
}: {
  cart: CartData
  lookup: VariantLookup
  onSend: Send
  disabled: boolean
}) {
  return (
    <div className="max-w-sm rounded-xl border border-brand-line bg-white p-3">
      <LineItems lines={cart.lines} lookup={lookup} />
      <Totals cart={cart} />
      <button disabled={disabled || !cart.lines.length} onClick={() => onSend("Checkout")} className={`${btnPrimary} mt-3 w-full`}>
        Checkout · {cart.total}
      </button>
    </div>
  )
}

export type Address = {
  first_name: string
  last_name: string
  street_address: string
  address_locality: string
  postal_code: string
  address_country: string
}

export type Buyer = { email: string; name?: string; address?: Address }

/** The structured message the details form sends; the chat route's prompt tells the model to parse it. */
const detailsMessage = (email: string, a: Address) =>
  `Checkout details: ${JSON.stringify({
    email,
    firstName: a.first_name,
    lastName: a.last_name,
    street: a.street_address,
    city: a.address_locality,
    postalCode: a.postal_code,
    country: a.address_country,
  })}`

export const isDetailsMessage = (text: string) => text.startsWith("Checkout details:")

const COUNTRIES = ["DK", "DE", "SE", "NO", "FI", "NL", "FR", "ES", "IT", "GB"]
const field =
  "w-full rounded-lg border border-brand-line bg-white px-3 py-1.5 text-sm text-brand-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent"

/** Signed out (or "Change"): sign-in link plus a short details form. */
export function CheckoutDetails({
  initial,
  signIn,
  onSend,
  disabled,
}: {
  initial?: Buyer
  signIn?: boolean
  onSend: Send
  disabled: boolean
}) {
  const { countryCode } = useParams<{ countryCode: string }>()
  const region = (initial?.address?.address_country ?? countryCode ?? "dk").toUpperCase()
  const [name, first] = [initial?.name?.split(" ") ?? [], initial?.address]
  const [v, setV] = useState({
    email: initial?.email ?? "",
    first: first?.first_name ?? name[0] ?? "",
    last: first?.last_name ?? name.slice(1).join(" "),
    street: first?.street_address ?? "",
    city: first?.address_locality ?? "",
    zip: first?.postal_code ?? "",
    country: region,
  })
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value })
  const countries = COUNTRIES.includes(region) ? COUNTRIES : [region, ...COUNTRIES]
  const input = (k: keyof typeof v, label: string, type = "text") => (
    <label className="block text-xs text-brand-ink2">
      {label}
      <input required type={type} value={v[k]} onChange={set(k)} className={`${field} mt-0.5`} />
    </label>
  )
  return (
    <form
      className="max-w-sm space-y-2 rounded-xl border border-brand-line bg-white p-3 text-sm"
      onSubmit={(e) => {
        e.preventDefault()
        onSend(
          detailsMessage(v.email.trim(), {
            first_name: v.first.trim(),
            last_name: v.last.trim(),
            street_address: v.street.trim(),
            address_locality: v.city.trim(),
            postal_code: v.zip.trim(),
            address_country: v.country,
          })
        )
      }}
    >
      {signIn && (
        <>
          <a href={`/${countryCode}/account`} className={`${btnOutline} block w-full text-center`}>
            Sign in for faster checkout
          </a>
          <p className="text-[11px] text-brand-ink2">
            Sign-in opens your account page; come back to the assistant afterwards.
          </p>
        </>
      )}
      {input("email", "Email", "email")}
      <div className="grid grid-cols-2 gap-2">
        {input("first", "First name")}
        {input("last", "Last name")}
      </div>
      {input("street", "Street")}
      <div className="grid grid-cols-2 gap-2">
        {input("city", "City")}
        {input("zip", "Postal code")}
      </div>
      <label className="block text-xs text-brand-ink2">
        Country
        <select value={v.country} onChange={set("country")} className={`${field} mt-0.5`}>
          {countries.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={disabled} className={`${btnPrimary} w-full`}>
        Continue
      </button>
    </form>
  )
}

export function ContactShipping({
  email,
  address,
  name,
  cart,
  onSend,
  disabled,
}: {
  email?: string
  address?: Address
  name?: string
  cart: CartData
  onSend: Send
  disabled: boolean
}) {
  const [editing, setEditing] = useState(false)
  const shipping = shippingOf(cart)
  if (editing) {
    return <CheckoutDetails initial={{ email: email ?? "", name, address }} onSend={onSend} disabled={disabled} />
  }
  return (
    <div className="max-w-sm space-y-2 rounded-xl border border-brand-line bg-white p-3 text-sm">
      <div>
        <div className="text-xs text-brand-ink2">Email</div>
        <div className="font-semibold text-brand-ink">{email ?? "Not set yet"}</div>
      </div>
      <div>
        <div className="text-xs text-brand-ink2">Ship to</div>
        {address ? (
          <div className="font-semibold text-brand-ink">
            {address.first_name} {address.last_name}, {address.street_address}, {address.postal_code} {address.address_locality},{" "}
            {address.address_country}
          </div>
        ) : (
          <div className="font-semibold text-brand-ink">Not set yet</div>
        )}
      </div>
      {address && (
        <div className="flex justify-between">
          <span className="text-brand-ink2">Delivery</span>
          <span className="font-semibold text-brand-ink">{shipping ?? "Free"}</span>
        </div>
      )}
      {cart.readyToPay && (
        <div className="flex gap-2">
          <button disabled={disabled} onClick={() => onSend("Use these details")} className={`${btnPrimary} flex-1`}>
            Use these details
          </button>
          <button disabled={disabled} onClick={() => setEditing(true)} className={btnOutline}>
            Change
          </button>
        </div>
      )}
    </div>
  )
}

/** ---------- cart rail (full page, §6.6) ---------- */

export function CartRailView({
  cart,
  lookup,
  spentMinor,
  capMinor,
  onSend,
  disabled,
}: {
  cart?: CartData
  lookup: VariantLookup
  spentMinor: number
  capMinor?: number
  onSend: Send
  disabled: boolean
}) {
  const { agentName } = useBrand()
  const count = cart?.lines.reduce((n, l) => n + l.quantity, 0) ?? 0
  const pct = capMinor ?  Math.min(100, Math.round((spentMinor / capMinor) * 100)) : 0
  return (
    <aside className="space-y-4 rounded-xl border border-brand-line bg-white p-4">
      <h3 className="text-sm font-bold text-brand-ink">
        Your cart · {count} {count === 1 ? "item" : "items"}
      </h3>
      {cart && cart.lines.length ? (
        <>
          <LineItems lines={cart.lines} lookup={lookup} />
          <Totals cart={cart} />
        </>
      ) : (
        <p className="text-sm text-brand-ink2">Your cart is empty. Ask {agentName} for something to wear.</p>
      )}
      {capMinor ? (
      <div className="rounded-xl bg-brand-soft p-3 text-xs text-brand-ink2">
        <div className="mb-1 font-semibold text-brand-ink">Agent spending limit</div>
        <div className="mb-1 h-1.5 overflow-hidden rounded-full bg-brand-line">
          <div className="h-full bg-brand-ok" style={{ width: `${pct}%` }} />
        </div>
        <div className="mb-1 text-brand-ink">
          {fmt(spentMinor)} of {fmt(capMinor)}
        </div>
        The agent can pay only after you add a card and confirm.
      </div>
      ) : null}
      {cart && cart.lines.length > 0 && (
        <button disabled={disabled} onClick={() => onSend("Checkout")} className={`${btnPrimary} w-full`}>
          Checkout · {cart.total}
        </button>
      )}
    </aside>
  )
}

/** ---------- payment (§6.5) ---------- */

const stripeKey = process.env.NEXT_PUBLIC_STRIPE_KEY
let stripePromise: Promise<Stripe | null> | undefined
/** Stripe.js loads only when a payment card mounts, so its Link accessory never attaches to the chat input. */
const getStripe = () => (stripePromise ??= loadStripe(stripeKey as string, { developerTools: { assistant: { enabled: false } } }))

export type PurchaseCompleted = {
  status: "completed"
  orderId: string
  displayId?: string | number
  stripePaymentId?: string
  total: string
  lines?: Array<{ variantId: string; title: string; quantity: number; unitPrice: string }>
}

/** Result of the Pay click: the completed purchase plus the card that paid, when Stripe told us. */
export type Paid = { purchase: PurchaseCompleted; card?: string }

type PayOutcome = { paid: Paid } | { text: string }

function PayForm({
  total,
  capMinor,
  knownEmail,
  country,
  postalCode,
  onOutcome,
}: {
  total: number
  capMinor?: number
  knownEmail?: string
  country?: string
  postalCode?: string
  onOutcome: (outcome: PayOutcome) => void
}) {
  const stripe = useStripe()
  const elements = useElements()
  const [email, setEmail] = useState(knownEmail ?? "")
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const cap = fmtMajor(total)
  const limit = capMinor ? `up to ${fmt(capMinor)}` : "up to the agent spending limit"

  const pay = async () => {
    if (!stripe || !elements) return
    setBusy(true)
    setError(undefined)
    try {
      const submitted = await elements.submit()
      if (submitted.error) throw new Error(submitted.error.message ?? "Check your card details.")
      const pm = await stripe.createPaymentMethod({ elements, params: { billing_details: { email, address: { country: country?.toUpperCase(), postal_code: postalCode } } } })
      if (pm.error) throw new Error(pm.error.message ?? "Card details were rejected.")

      const consent = await fetch("/api/assistant/payment-method", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buyerEmail: email, paymentMethodId: pm.paymentMethod.id }),
      })
      if (!consent.ok) throw new Error((await consent.json()).message ?? "Payment isn't available.")

      const res = await fetch("/api/assistant/purchase", { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message ?? "The purchase couldn't be completed.")

      if (data.status === "completed") {
        const card = pm.paymentMethod.card
        onOutcome({ paid: { purchase: data, card: card ? `${card.brand.charAt(0).toUpperCase()}${card.brand.slice(1)} ••••${card.last4}` : undefined } })
      } else if (data.status === "price_changed") {
        onOutcome({ text: `The total changed from ${data.quoted} to ${data.total}.` })
      } else {
        setError(data.message ?? "The card was declined.")
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3">
      {!knownEmail && (
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email for the order"
          className="w-full rounded-full border border-brand-line bg-brand-soft px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent"
        />
      )}
      <PaymentElement
        options={{
          wallets: { applePay: "never", googlePay: "never", link: "never" },
          fields: {
            billingDetails: {
              address: { country: country ? "never" : "auto", postalCode: postalCode ? "never" : "auto" },
            },
          },
        }}
        onReady={() => setReady(true)}
        onLoadError={(e) => setError(e.error.message ?? "The payment form couldn't load.")}
      />
      <p className="flex items-center gap-1.5 text-xs text-brand-ink2">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden>
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        Secured by Stripe · Test mode
      </p>
      <p className="text-xs text-brand-ink2">
        The assistant can charge this card {limit} for purchases you confirm in this chat.
      </p>
      <details className="text-xs text-brand-ink2">
        <summary className="cursor-pointer">Details</summary>
        Sandbox: use the Stripe test card 4242 4242 4242 4242, any future expiry and any CVC.
      </details>
      <button onClick={pay} disabled={busy || !stripe || !ready || !email.includes("@")} className={`${btnPrimary} w-full`}>
        {busy ? "Paying…" : `Pay ${cap}`}
      </button>
      {error && <p className="text-sm text-brand-error">{error}</p>}
    </div>
  )
}

/** Storylines with `payment: "manual"` have no card field: a plain confirm places the order. */
function ManualPayCard({
  total,
  capMinor,
  knownEmail,
  onOutcome,
}: {
  total: number
  capMinor?: number
  knownEmail?: string
  onOutcome: (outcome: PayOutcome) => void
}) {
  const [email, setEmail] = useState(knownEmail ?? "")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const limit = capMinor ? `up to ${fmt(capMinor)}` : "up to the agent spending limit"

  const place = async () => {
    setBusy(true)
    setError(undefined)
    try {
      const consent = await fetch("/api/assistant/payment-method", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buyerEmail: email }),
      })
      if (!consent.ok) throw new Error((await consent.json()).message ?? "Payment isn't available.")

      const res = await fetch("/api/assistant/purchase", { method: "POST" })
      const data = await res.json()
      if (!res.ok) throw new Error(data.message ?? "The purchase couldn't be completed.")

      if (data.status === "completed") onOutcome({ paid: { purchase: data } })
      else if (data.status === "price_changed") onOutcome({ text: `The total changed from ${data.quoted} to ${data.total}.` })
      else setError(data.message ?? "The order couldn't be placed.")
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4">
      <h3 className="text-sm font-bold text-brand-ink">Place order · {fmt(Math.round(total * 100))}</h3>
      {!knownEmail && (
        <input
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Email for the order"
          className="w-full rounded-full border border-brand-line bg-brand-soft px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent"
        />
      )}
      <p className="text-xs text-brand-ink2">No payment is taken in this demo. The assistant can place this order {limit}.</p>
      <button onClick={place} disabled={busy || !email.includes("@")} className={`${btnPrimary} w-full`}>
        {busy ? "Placing…" : "Place order"}
      </button>
      {error && <p className="text-sm text-brand-error">{error}</p>}
    </div>
  )
}

export function PaymentCard({
  total,
  currency,
  capMinor,
  knownEmail,
  country,
  postalCode,
  manual,
  onOutcome,
}: {
  total: number
  currency: string
  capMinor?: number
  knownEmail?: string
  country?: string
  postalCode?: string
  manual?: boolean
  onOutcome: (outcome: PayOutcome) => void
}) {
  if (manual) return <ManualPayCard total={total} capMinor={capMinor} knownEmail={knownEmail} onOutcome={onOutcome} />
  return (
    <div className="max-w-sm rounded-xl border border-brand-line bg-white p-4">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-sm font-bold text-brand-ink">Pay {fmtMajor(total, currency)}</h3>
        <span className="rounded-full bg-brand-accentSoft px-2 py-0.5 text-xs font-semibold text-brand-accent">Test mode</span>
      </div>
      {stripeKey ? (
        <Elements
          key={`${total}-${currency}`}
          stripe={getStripe()}
          options={{ mode: "payment", amount: Math.round(total * 100), currency: currency.toLowerCase(), paymentMethodCreation: "manual", paymentMethodTypes: ["card"] }}
        >
          <PayForm total={total} capMinor={capMinor} knownEmail={knownEmail} country={country} postalCode={postalCode} onOutcome={onOutcome} />
        </Elements>
      ) : (
        <p className="text-sm text-brand-error">Payments aren&apos;t configured for this demo.</p>
      )}
    </div>
  )
}

export function PaidRow({ total }: { total: string }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-full border border-brand-line bg-white px-3 py-1 text-xs text-brand-ink2">
      <span className="h-2 w-2 rounded-full bg-brand-ok" />
      Paid {total}
    </div>
  )
}

/** ---------- order cards (§6.5) ---------- */

/** `#{display_id}` when the store has one, otherwise the last 6 characters of the order id in caps. */
export const orderNumber = (displayId: string | number | undefined, orderId: string) =>
  displayId ? `#${displayId}` : orderId.slice(-6).toUpperCase()

export function OrderConfirmed({
  purchase,
  card,
  lookup,
  onSend,
  disabled,
}: {
  purchase: PurchaseCompleted
  card?: string
  lookup: VariantLookup
  onSend: Send
  disabled: boolean
}) {
  const { countryCode } = useParams<{ countryCode: string }>()
  const lines = purchase.lines ?? []
  const itemsMinor = lines.reduce((n, l) => n + toMinor(l.unitPrice) * l.quantity, 0)
  const shippingMinor = toMinor(purchase.total) - itemsMinor
  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4 text-sm">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-ok text-white" aria-hidden>
          ✓
        </span>
        <div>
          <div className="font-bold text-brand-ink">Order placed</div>
          <div className="text-xs text-brand-ink2">
            Order {orderNumber(purchase.displayId, purchase.orderId)}
          </div>
          <div className="text-xs text-brand-ink2">{card ? `Paid with ${card} via Stripe` : "Paid via Stripe (test mode)"}</div>
          {purchase.stripePaymentId && (
            <div className="font-mono text-xs text-brand-ink2">Stripe payment pi_…{purchase.stripePaymentId.slice(-6)}</div>
          )}
        </div>
      </div>
      {lines.length > 0 && <LineItems lines={lines} lookup={lookup} />}
      <dl className="space-y-1 border-t border-brand-line pt-2">
        {lines.length > 0 && shippingMinor > 0 && (
          <div className="flex justify-between text-brand-ink2">
            <dt>Shipping</dt>
            <dd>{fmt(shippingMinor)}</dd>
          </div>
        )}
        <div className="flex justify-between font-bold text-brand-ink">
          <dt>Total paid</dt>
          <dd>{purchase.total}</dd>
        </div>
      </dl>
      <div className="flex gap-2">
        <a
          href={`/${countryCode}/account/orders/details/${purchase.orderId}`}
          className={`${btnOutline} flex-1 text-center`}
        >
          View order
        </a>
        <button disabled={disabled} onClick={() => onSend("Where's my order?")} className={`${btnPrimary} flex-1`}>
          Track it
        </button>
      </div>
    </div>
  )
}

export type OrderData = {
  orderId: string
  displayId?: string | number
  status?: string
  fulfillment?: string
  total: string
  lines?: Array<{ title: string; quantity: number }>
}

const STEPS = ["Placed", "Packed", "Shipped", "Delivered"]

/** How far along the 4-step bar an order is, from its real fulfilment state. */
const stepOf = (fulfillment?: string) => {
  const f = (fulfillment ?? "").toLowerCase()
  if (f.includes("deliver")) return 4
  if (f.includes("ship")) return 3
  if (f.includes("pack") || f === "fulfilled" || f.includes("partially")) return 2
  return 1
}

export function OrderStatus({ order, onSend, disabled }: { order: OrderData; onSend: Send; disabled: boolean }) {
  const step = stepOf(order.fulfillment)
  const status = (order.fulfillment ?? order.status ?? "placed").replace(/_/g, " ")
  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4 text-sm">
      <div className="flex items-center justify-between">
        <div className="font-bold text-brand-ink">Order {orderNumber(order.displayId, order.orderId)}</div>
        <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold capitalize text-brand-ink">{status}</span>
      </div>
      <ol className="flex gap-1">
        {STEPS.map((label, i) => (
          <li key={label} className="flex-1 text-center text-xs">
            <div className={`mb-1 h-1.5 rounded-full ${i < step ? "bg-brand-ok" : "bg-brand-line"}`} />
            <span className={i < step ? "font-semibold text-brand-ink" : "text-brand-ink2"}>{label}</span>
          </li>
        ))}
      </ol>
      {order.lines && order.lines.length > 0 && (
        <ul className="text-xs text-brand-ink2">
          {order.lines.map((l) => (
            <li key={l.title}>
              {l.quantity} × {l.title}
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <button
          disabled={disabled}
          onClick={() => onSend(`I'd like to return an item from order ${orderNumber(order.displayId, order.orderId)}`)}
          className={`${btnPrimary} flex-1`}
        >
          Start a return
        </button>
        <button disabled={disabled} onClick={() => onSend("What's the return policy?")} className={`${btnOutline} flex-1`}>
          Return policy
        </button>
      </div>
    </div>
  )
}

/** ---------- return cards (§6.8) ---------- */

export type ReturnItem = { id: string; title: string; variant: string; quantity: number; unit_price: string; thumbnail?: string }
export type ReturnQuoteData = {
  display_id: number
  items: ReturnItem[]
  reason: { value: string; label: string }
  refund: { amount: string; currency: string; to: string }
  method: string
  return_by: string
}
export type ReturnChoiceData = { display_id: number; returnable: ReturnItem[] }
export type ReturnResult = { quote: ReturnQuoteData | ReturnChoiceData; return?: { return_id: string; display_id?: number } }

const REASONS = ["Too small", "Too big", "Not as expected", "Changed my mind"]

const returnNumber = (r: { return_id: string; display_id?: number }) =>
  r.display_id ? `R-${r.display_id}` : r.return_id.slice(-6).toUpperCase()

function ReturnLine({ item }: { item: ReturnItem }) {
  return (
    <div className="flex items-center gap-3">
      {item.thumbnail ? (
        <img src={item.thumbnail} alt="" className="h-12 w-12 rounded-lg bg-brand-soft object-cover" />
      ) : (
        <div className="h-12 w-12 rounded-lg bg-brand-soft" />
      )}
      <div className="min-w-0 flex-1">
        <div className="truncate font-semibold text-brand-ink">{item.title}</div>
        <div className="text-xs text-brand-ink2">
          {item.variant && `Size ${item.variant} · `}
          {item.quantity} × {fmtMajor(item.unit_price)}
        </div>
      </div>
    </div>
  )
}

/** The order's returnable items when the shopper didn't name one. */
export function ReturnChoice({ choice, onSend, disabled }: { choice: ReturnChoiceData; onSend: Send; disabled: boolean }) {
  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4 text-sm">
      <div className="font-bold text-brand-ink">Which item from order #{choice.display_id}?</div>
      {choice.returnable.map((item) => (
        <div key={item.id} className="flex items-center gap-2">
          <div className="flex-1">
            <ReturnLine item={item} />
          </div>
          <button
            disabled={disabled}
            onClick={() => onSend(`Return the ${item.title} from order #${choice.display_id}`)}
            className={`${btnOutline} !px-3 !py-1 !text-xs`}
          >
            Return this
          </button>
        </div>
      ))}
    </div>
  )
}

/** The store's quote: item, reason chips, refund, method; Confirm sends it back to the assistant. */
export function ReturnQuote({ quote, onSend, disabled }: { quote: ReturnQuoteData; onSend: Send; disabled: boolean }) {
  const item = quote.items[0]
  const ask = (reason: string) => `Change the reason to ${reason} for the ${item.title} from order #${quote.display_id}`
  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4 text-sm">
      <div className="flex items-center justify-between">
        <div className="font-bold text-brand-ink">Return from order #{quote.display_id}</div>
        <span className="rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-semibold text-brand-ink">Free returns</span>
      </div>
      {quote.items.map((i) => (
        <ReturnLine key={i.id} item={i} />
      ))}
      <div>
        <div className="mb-1.5 text-xs text-brand-ink2">Reason</div>
        <div className="flex flex-wrap gap-1.5">
          {REASONS.map((r) => (
            <button
              key={r}
              disabled={disabled || r === quote.reason.label}
              onClick={() => onSend(ask(r))}
              className={`rounded-full border px-3 py-1 text-xs ${
                r === quote.reason.label
                  ? "border-brand-ink bg-brand-ink text-white"
                  : "border-brand-line bg-white text-brand-ink hover:border-brand-ink"
              }`}
            >
              {r}
            </button>
          ))}
        </div>
      </div>
      <dl className="space-y-1 border-t border-brand-line pt-2 text-brand-ink2">
        <div className="flex justify-between">
          <dt>Return method</dt>
          <dd className="text-right text-brand-ink">Free label</dd>
        </div>
        <div className="flex justify-between">
          <dt>Return by</dt>
          <dd className="text-brand-ink">{quote.return_by}</dd>
        </div>
        <div className="flex justify-between font-bold text-brand-ink">
          <dt>Refund</dt>
          <dd>{fmtMajor(quote.refund.amount, quote.refund.currency)}</dd>
        </div>
        <div className="text-xs">To your original payment (Stripe, test mode) once it arrives.</div>
      </dl>
      <button
        disabled={disabled}
        onClick={() => onSend(`Confirm return: the ${item.title} from order #${quote.display_id}, reason: ${quote.reason.label}`)}
        className={`${btnPrimary} w-full`}
      >
        Confirm return
      </button>
    </div>
  )
}

/** The return the store created, with its (demo) label. */
export function ReturnConfirmed({ result }: { result: ReturnResult & { return: { return_id: string; display_id?: number } } }) {
  const quote = result.quote as ReturnQuoteData
  return (
    <div className="max-w-sm space-y-3 rounded-xl border border-brand-line bg-white p-4 text-sm">
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-ok text-white" aria-hidden>
          ✓
        </span>
        <div>
          <div className="font-bold text-brand-ink">Return {returnNumber(result.return)} requested</div>
          <div className="text-xs text-brand-ink2">
            Order #{quote.display_id} · {quote.reason.label}
          </div>
        </div>
      </div>
      {quote.items.map((i) => (
        <ReturnLine key={i.id} item={i} />
      ))}
      <div className="flex items-center gap-3 rounded-lg border border-dashed border-brand-line p-3">
        <div className="grid h-12 w-12 grid-cols-4 gap-0.5" aria-hidden>
          {Array.from({ length: 16 }, (_, k) => (
            <span key={k} className={(k * 7) % 3 ? "bg-brand-ink" : "bg-white"} />
          ))}
        </div>
        <div className="text-xs text-brand-ink2">
          <div className="font-semibold text-brand-ink">Free return label</div>
          Show this code at any parcel shop by {quote.return_by}.
        </div>
      </div>
      <div className="flex justify-between border-t border-brand-line pt-2 font-bold text-brand-ink">
        <span>Refund on arrival</span>
        <span>{fmtMajor(quote.refund.amount, quote.refund.currency)}</span>
      </div>
      <div className="text-xs text-brand-ink2">Back to your original payment (Stripe, test mode).</div>
    </div>
  )
}
