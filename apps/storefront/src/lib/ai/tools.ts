import "server-only"

import { tool } from "ai"
import { z } from "zod"

import { getAuthHeaders } from "@lib/data/cookies"
import { getStorePolicies } from "@lib/data/store-policies"
import { atLeast, autonomyRefusal, backendRefusal, PolicyRefusal } from "./policy"
import { clearConsent, getConsents, markConsentUsed, recordConsent } from "./consent-client"
import { AGENTIC_UCP_BASE_URL } from "./config"
import { UcpError, ucpGet, ucpPost, ucpPut } from "./ucp-client"
import { convertToLocale, formatMoney } from "@lib/util/money"
import { storyline } from "@lib/storyline"
import { rememberVariant, type Session } from "./wallet"

/**
 * The shopper agent's commerce surface over backend /ucp/*.
 *
 * Invariants: the model only ever sees opaque ids and display strings. Session
 * secrets, payment-method ids and Stripe tokens stay in `Session` and this file.
 */
type CatalogProduct = {
  id: string
  title: string
  handle: string
  description?: string
  categories?: string[]
  media?: Array<{ url: string }>
  variants?: Array<{
    id: string
    title: string
    price?: { amount: number }
    availability?: { available: boolean }
  }>
}

export type ToolCtx = {
  session: Session
  countryCode: string
  /** The shopper's latest message, so confirmReturn only runs on their own "Confirm return". */
  lastUserText?: string
}

type UcpLine = { id: string; item: { id: string; title: string; price: number }; quantity: number }
type UcpResource = {
  id: string
  status?: string
  currency: string
  line_items: UcpLine[]
  totals: Array<{ type: string; amount: number }>
  messages?: Array<{ type: string; code: string; content: string }>
  order?: { id: string; display_id?: number | null; payment?: { transaction?: string } }
  display_id?: number | null
  fulfillment_status?: string
  created_at?: string
}

const money = (minor: number, currency = storyline.region.currencyCode) =>
  formatMoney(minor, currency, storyline.region.locale)
const totalMinor = (r: UcpResource) => r.totals.find((t) => t.type === "total")?.amount ?? 0
const subtotalMinor = (r: UcpResource) => r.totals.find((t) => t.type === "subtotal")?.amount ?? 0

const summary = (r: UcpResource) => ({
  id: r.id,
  status: r.status,
  lines: r.line_items.map((l) => ({
    variantId: l.item.id,
    title: l.item.title,
    quantity: l.quantity,
    unitPrice: money(l.item.price, r.currency),
  })),
  subtotal: money(subtotalMinor(r), r.currency),
  total: money(totalMinor(r), r.currency),
  needs: (r.messages ?? []).filter((m) => m.type === "error").map((m) => m.code),
})

/** Turn typed refusals and UCP failures into results the model can explain and the UI can render. */
const guard =
  <A, R>(fn: (args: A) => Promise<R>) =>
  async (args: A) => {
    try {
      return await fn(args)
    } catch (error) {
      if (error instanceof PolicyRefusal) return error.toResult()
      if (error instanceof UcpError) {
        const refusal = backendRefusal(error.code, error.message)
        return refusal ? refusal.toResult() : { error: error.code, message: error.message }
      }
      throw error
    }
  }

const ownCart = (ctx: ToolCtx, cartId: string) => {
  const secret = ctx.session.carts.get(cartId)
  if (!secret) throw new PolicyRefusal("agent_unknown_cart", "That cart isn't one this conversation created.")
  return secret
}

/** Provenance gate only; spend, item and category caps are enforced by the backend at completion. */
const checkCartPolicy = (ctx: ToolCtx, lines: Array<{ variantId: string; quantity: number }>) => {
  for (const { variantId } of lines) {
    if (!ctx.session.provenance.get(variantId)) {
      throw new PolicyRefusal(
        "agent_provenance",
        "I can only add items I found in this conversation's catalog results. Search again, then add."
      )
    }
  }
}

const cancelPending = async (ctx: ToolCtx) => {
  const pending = ctx.session.pending
  ctx.session.pending = undefined
  if (!pending) return
  await ucpPost(`/ucp/checkout-sessions/${pending.sessionId}/cancel`, {}, { secret: pending.secret }).catch(
    () => undefined
  )
}

/** ---------- payment (sandbox adapter) ---------- */

const isTestmode = () => (process.env.STRIPE_API_KEY ?? "").startsWith("sk_test_")

/**
 * The buyer's one-time consent. Sandbox: the PaymentMethod made from the test card the
 * buyer typed into Stripe Elements. Live card capture needs Stripe Agentic Commerce Suite
 * enrollment (see apps/backend/docs/stripe-agentic-payments.md) and plugs in here.
 */
export const grantConsent = async (session: Session, buyerEmail: string, paymentMethodId: string) => {
  if (!isTestmode()) {
    throw new PolicyRefusal(
      "agent_live_payments_unavailable",
      "Live card capture for agent purchases isn't enabled yet. Please check out in the store."
    )
  }
  const pending = session.pending
  if (!pending) throw new PolicyRefusal("agent_no_checkout", "There's no checkout ready to pay for yet.")
  session.buyerEmail = buyerEmail
  await recordConsent({
    customer_email: buyerEmail,
    payment_method_ref: paymentMethodId,
    amount_minor: pending.quotedTotalMinor,
    currency: pending.currency,
    checkout_ref: pending.sessionId,
  })
}

/** A fresh SPT per purchase: the backend ledger rejects a reused token (409). */
const mintToken = async (paymentMethodId: string, amountMinor: number, currency: string) => {
  const res = await fetch("https://api.stripe.com/v1/test_helpers/shared_payment/granted_tokens", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.STRIPE_API_KEY}`,
      "Stripe-Version": "2026-09-30.preview",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      payment_method: paymentMethodId,
      "usage_limits[currency]": currency.toLowerCase(),
      "usage_limits[max_amount]": String(amountMinor),
      "usage_limits[expires_at]": String(Math.floor(Date.now() / 1000) + 30 * 60),
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.id) console.error("[assistant] token mint failed:", data.error?.message)
  if (!res.ok || !data.id) throw new UcpError(502, "payment_token_failed", "Couldn't prepare the payment.")
  return data.id as string
}

export type PurchaseResult =
  | {
      status: "completed"
      orderId: string
      displayId?: number
      /** Stripe PaymentIntent id (pi_…) of the charge, from the UCP order's payment.transaction. */
      stripePaymentId?: string
      total: string
      lines: Array<{ variantId: string; title: string; quantity: number; unitPrice: string }>
    }
  | { status: "needs_buyer_payment"; total: string }
  | { status: "price_changed"; quoted: string; total: string }
  | { status: "declined"; retryable: boolean; message: string }

/**
 * Completes the pending checkout. Called by the `purchase` tool (consent already on
 * file) and by the host's /api/assistant/purchase route (after the Pay click).
 */
export const confirmPurchase = async (ctx: ToolCtx): Promise<PurchaseResult> => {
  const { session } = ctx
  if (!atLeast("L2")) throw autonomyRefusal("L2")

  const pending = session.pending
  if (!pending) throw new PolicyRefusal("agent_no_checkout", "There's no checkout ready to pay for yet.")

  const live = (await ucpGet(`/ucp/checkout-sessions/${pending.sessionId}`, pending.secret)).data as UcpResource
  const total = totalMinor(live)

  if (live.status !== "ready_for_complete") {
    throw new PolicyRefusal("agent_checkout_incomplete", "The checkout still needs a shipping address.")
  }
  // Consent lives in the backend (payment_consent); only one recorded for this checkout counts.
  const found = session.buyerEmail ? (await getConsents(session.buyerEmail)).consent : null
  const consent = found?.checkout_ref === pending.sessionId ? found : null
  if (!consent) return { status: "needs_buyer_payment", total: money(total, live.currency) }

  // Price moved since the buyer saw it → re-quote and ask again instead of charging.
  if (total !== pending.quotedTotalMinor) {
    const quoted = money(pending.quotedTotalMinor, live.currency)
    pending.quotedTotalMinor = total
    await clearConsent(consent.id)
    return { status: "price_changed", quoted, total: money(total, live.currency) }
  }

  pending.attempts += 1
  const token = await mintToken(consent.payment_method_ref, total, live.currency)

  let done: UcpResource
  try {
    done = (
      await ucpPost(
        `/ucp/checkout-sessions/${pending.sessionId}/complete`,
        {
          payment: {
            instruments: [
              {
                id: "instr_1",
                handler_id: "stripe_payments",
                type: "card",
                selected: true,
                // The backend plugin reads the SPT from `authorization` (see backend docs).
                credential: { type: "stripe_payment_token", authorization: token },
              },
            ],
          },
        },
        { secret: pending.secret, idempotencyKey: `purchase:${pending.sessionId}:${pending.attempts}` }
      )
    ).data
  } catch (error) {
    if (error instanceof UcpError && error.code.includes("declined")) {
      if (pending.attempts >= 2) {
        await cancelPending(ctx)
        throw new PolicyRefusal(
          "agent_payment_declined",
          "The payment was declined twice, so I've stopped. You can check out yourself in the store."
        )
      }
      return { status: "declined", retryable: true, message: error.message }
    }
    throw error
  }

  const orderId = done.order?.id
  if (done.status !== "completed" || !orderId) {
    throw new UcpError(502, "order_not_created", "The checkout finished without an order.")
  }

  await markConsentUsed(consent.id, token, orderId) // the consent is single-use; the next purchase asks for the card again
  session.orderSecrets.set(orderId, pending.secret)
  session.pending = undefined
  // The customer-facing order number: on the completed checkout's order, else read the order back.
  const displayId =
    done.order?.display_id ??
    ((await ucpGet(`/ucp/orders/${orderId}`, pending.secret).catch(() => undefined))?.data as UcpResource | undefined)
      ?.display_id ??
    undefined
  return {
    status: "completed",
    orderId,
    displayId,
    stripePaymentId: done.order?.payment?.transaction,
    total: money(totalMinor(done), done.currency),
    lines: done.line_items.map((l) => ({
      variantId: l.item.id,
      title: l.item.title,
      quantity: l.quantity,
      unitPrice: money(l.item.price, done.currency),
    })),
  }
}

/** ---------- tool set ---------- */

const addressSchema = z.object({
  first_name: z.string(),
  last_name: z.string(),
  street_address: z.string(),
  address_locality: z.string().describe("City"),
  postal_code: z.string(),
  address_country: z.string().describe("ISO 3166-1 alpha-2, e.g. DK"),
})

type StoreVariantStock = {
  id: string
  inventory_quantity?: number
  manage_inventory?: boolean
  allow_backorder?: boolean
}

/**
 * UCP availability ignores stock levels, so ask the store which variants can actually be bought.
 * Returns variant id → purchasable; empty when the store can't be reached (UCP's answer is used then).
 */
const storeStock = async (productIds: string[], countryCode: string) => {
  const stock = new Map<string, boolean>()
  if (!productIds.length) return stock
  try {
    const url = new URL("/store/products", AGENTIC_UCP_BASE_URL)
    productIds.forEach((id) => url.searchParams.append("id[]", id))
    url.searchParams.set("country_code", countryCode)
    url.searchParams.set("fields", "variants.id,variants.inventory_quantity,variants.manage_inventory,variants.allow_backorder")
    const res = await fetch(url, {
      headers: { "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "" },
      cache: "no-store",
    })
    if (!res.ok) return stock
    const body = (await res.json()) as { products?: Array<{ variants?: StoreVariantStock[] }> }
    for (const p of body.products ?? []) {
      for (const v of p.variants ?? []) {
        stock.set(v.id, v.manage_inventory === false || v.allow_backorder === true || (v.inventory_quantity ?? 0) > 0)
      }
    }
  } catch {
    /* fall back to UCP availability */
  }
  return stock
}

/** The store's return quote (or the return itself with confirm), as the signed-in shopper. */
const storeReturn = async (body: Record<string, unknown>) => {
  const auth = await getAuthHeaders()
  if (!("authorization" in auth)) {
    throw new PolicyRefusal("agent_sign_in_required", "Please sign in so I can find your orders and start a return.")
  }
  const res = await fetch(new URL("/store/customers/me/returns", AGENTIC_UCP_BASE_URL), {
    method: "POST",
    headers: {
      ...auth,
      "Content-Type": "application/json",
      "x-publishable-api-key": process.env.NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY ?? "",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) return { error: "return_refused", message: data.message ?? "The store couldn't start that return." }
  return data as { quote: Record<string, unknown>; return?: { return_id: string; display_id?: number } }
}

const returnInput = z.object({
  order: z.string().optional().describe("Order number the shopper named, e.g. 46. Omit for their latest order."),
  item: z.string().optional().describe("The product to return in the shopper's words, e.g. joggers"),
  reason: z.string().optional().describe("Why, in the shopper's words, e.g. too small"),
})

/**
 * The return card's buttons send fixed phrases; the host runs their step directly (the local
 * model can't be made to call a tool), so a tap always shows the store's answer.
 */
export const runReturnStep = (name: "startReturn" | "confirmReturn", input: z.infer<typeof returnInput>) =>
  guard(async (i: z.infer<typeof returnInput>) => storeReturn(name === "confirmReturn" ? { ...i, confirm: true } : i))(input)

export const buildTools = (ctx: ToolCtx) => {
  const { session } = ctx

  const learn = async (products: CatalogProduct[]) => {
    const stock = await storeStock(
      products.map((p) => p.id),
      ctx.countryCode
    )
    return products.map((p) => {
      for (const v of p.variants ?? []) {
        rememberVariant(session, v.id, {
          title: `${p.title} / ${v.title}`,
          priceMinor: v.price?.amount ?? 0,
          categories: p.categories ?? [],
        })
      }
      return {
        productId: p.id,
        title: p.title,
        description: String(p.description ?? "").slice(0, 200),
        categories: p.categories,
        image: p.media?.[0]?.url,
        link: `/${ctx.countryCode}/products/${p.handle}`,
        variants: (p.variants ?? []).map((v) => ({
          variantId: v.id,
          title: v.title,
          price: money(v.price?.amount ?? 0),
          inStock: stock.get(v.id) ?? v.availability?.available === true,
        })),
      }
    })
  }

  return {
    searchCatalog: tool({
      description: "Search the product catalog. Always search before recommending or adding products.",
      inputSchema: z.object({ query: z.string() }),
      execute: guard(async ({ query }) => {
        const { data } = await ucpPost("/ucp/catalog/search", { query })
        return { products: await learn(((data.products ?? []) as CatalogProduct[]).slice(0, 8)) }
      }),
    }),

    getProduct: tool({
      description: "Get full details for a product id returned by searchCatalog.",
      inputSchema: z.object({ productId: z.string() }),
      execute: guard(async ({ productId }) => {
        const { data } = await ucpPost("/ucp/catalog/lookup", { ids: [productId] })
        return { products: await learn((data.products ?? []) as CatalogProduct[]) }
      }),
    }),

    addToCart: tool({
      description:
        "Add items to the agent cart (autonomy L1+). Pass cartId to add to the existing cart, omit it to start one. Only variantIds from searchCatalog/getProduct.",
      inputSchema: z.object({
        items: z.array(z.object({ variantId: z.string(), quantity: z.number().int().min(1).max(100) })).min(1),
        cartId: z.string().optional(),
      }),
      execute: guard(async ({ items, cartId }) => {
        if (!atLeast("L1")) throw autonomyRefusal("L1")

        let lines = items
        if (cartId) {
          const current = (await ucpGet(`/ucp/carts/${cartId}`, ownCart(ctx, cartId))).data as UcpResource
          const merged = new Map(current.line_items.map((l) => [l.item.id, l.quantity]))
          for (const i of items) merged.set(i.variantId, (merged.get(i.variantId) ?? 0) + i.quantity)
          lines = Array.from(merged).map(([variantId, quantity]) => ({ variantId, quantity }))
        }
        checkCartPolicy(ctx, lines)

        const line_items = lines.map((l) => ({ item: { id: l.variantId }, quantity: l.quantity }))
        let cart: UcpResource
        if (cartId) {
          cart = (await ucpPut(`/ucp/carts/${cartId}`, { line_items }, ownCart(ctx, cartId))).data
        } else {
          const res = await ucpPost("/ucp/carts", {
            context: { address_country: ctx.countryCode },
            line_items,
          })
          cart = res.data
          if (res.secret) session.carts.set(cart.id, res.secret)
        }
        return summary(cart)
      }),
    }),

    getCart: tool({
      description: "View the agent cart.",
      inputSchema: z.object({ cartId: z.string() }),
      execute: guard(async ({ cartId }) =>
        summary((await ucpGet(`/ucp/carts/${cartId}`, ownCart(ctx, cartId))).data)
      ),
    }),

    removeFromCart: tool({
      description: "Remove a variant from the agent cart (autonomy L1+).",
      inputSchema: z.object({ cartId: z.string(), variantId: z.string() }),
      execute: guard(async ({ cartId, variantId }) => {
        if (!atLeast("L1")) throw autonomyRefusal("L1")
        const secret = ownCart(ctx, cartId)
        const current = (await ucpGet(`/ucp/carts/${cartId}`, secret)).data as UcpResource
        const line_items = current.line_items
          .filter((l) => l.item.id !== variantId)
          .map((l) => ({ item: { id: l.item.id }, quantity: l.quantity }))
        return summary((await ucpPut(`/ucp/carts/${cartId}`, { line_items }, secret)).data)
      }),
    }),

    planCheckout: tool({
      description:
        "Turn the agent cart into a checkout (autonomy L2). Signed-in shopper: call it with just cartId; their saved email and default address are used and the address is set for you. Signed-out shopper: if you don't have their email yet, call it with just cartId; it returns needsDetails and the app shows a details card, so never ask for email or address in chat. Once the shopper submits that card, call planCheckout with their email, then setShippingAddress with their address.",
      inputSchema: z.object({ cartId: z.string(), buyerEmail: z.string().email().optional() }),
      execute: guard(async ({ cartId, buyerEmail: given }) => {
        if (!atLeast("L2")) throw autonomyRefusal("L2")
        const customer = session.customer
        const buyerEmail = customer?.email ?? given
        if (!buyerEmail) return { needsDetails: true as const }
        const cart = (await ucpGet(`/ucp/carts/${cartId}`, ownCart(ctx, cartId))).data as UcpResource
        checkCartPolicy(
          ctx,
          cart.line_items.map((l) => ({ variantId: l.item.id, quantity: l.quantity }))
        )

        await cancelPending(ctx)
        const res = await ucpPost("/ucp/checkout-sessions", {
          line_items: cart.line_items.map((l) => ({ item: { id: l.item.id }, quantity: l.quantity })),
          buyer: { email: buyerEmail },
        })
        if (!res.secret) throw new UcpError(502, "missing_session_secret", "Checkout could not be secured.")
        session.buyerEmail = buyerEmail
        session.pending = {
          sessionId: res.data.id,
          secret: res.secret,
          quotedTotalMinor: totalMinor(res.data),
          currency: res.data.currency,
          attempts: 0,
        }
        if (!customer) return summary(res.data)

        // Signed in: no questions, so the default address goes on the checkout right away.
        const buyer = { email: buyerEmail, name: `${customer.firstName} ${customer.lastName}`.trim(), address: customer.address }
        if (!customer.address) return { ...summary(res.data), buyer }
        const withAddress = (
          await ucpPut(`/ucp/checkout-sessions/${res.data.id}`, { shipping_address: customer.address }, res.secret)
        ).data as UcpResource
        session.pending.quotedTotalMinor = totalMinor(withAddress)
        return { ...summary(withAddress), readyToPay: withAddress.status === "ready_for_complete", buyer }
      }),
    }),

    setShippingAddress: tool({
      description: "Set the shipping address on the pending checkout (autonomy L2). Not needed for a signed-in shopper (planCheckout already did it). Otherwise use the address from the shopper's submitted details card; never ask for it in chat.",
      inputSchema: z.object({ address: addressSchema }),
      execute: guard(async ({ address }) => {
        if (!atLeast("L2")) throw autonomyRefusal("L2")
        const pending = session.pending
        if (!pending) throw new PolicyRefusal("agent_no_checkout", "Run planCheckout first.")

        const res = (await ucpPut(`/ucp/checkout-sessions/${pending.sessionId}`, { shipping_address: address }, pending.secret))
          .data as UcpResource

        pending.quotedTotalMinor = totalMinor(res)
        return { ...summary(res), readyToPay: res.status === "ready_for_complete" }
      }),
    }),

    purchase: tool({
      description:
        "Complete the pending checkout. Only after the buyer confirmed the total (autonomy L2). If the buyer hasn't paid before it returns needs_buyer_payment: tell them to use the Pay button.",
      inputSchema: z.object({}),
      execute: guard(() => confirmPurchase(ctx)),
    }),

    getOrder: tool({
      description:
        "Status of an order this agent placed. Omit orderId for the latest. orderId can be the order id or the order number the buyer sees (with or without the #). Orders placed any other way can't be read here.",
      inputSchema: z.object({ orderId: z.string().optional() }),
      execute: guard(async ({ orderId }) => {
        const receipts = (session.buyerEmail ? (await getConsents(session.buyerEmail)).receipts : []).filter(
          (r): r is typeof r & { order_id: string } => !!r.order_id
        )
        let receipt = orderId ? receipts.find((r) => r.order_id === orderId) : receipts[0]
        const number = orderId?.match(/^#?\s*(\d+)$/)?.[1]
        if (!receipt && number) {
          for (const r of receipts) {
            const secret = session.orderSecrets.get(r.order_id)
            if (!secret) continue
            const o = (await ucpGet(`/ucp/orders/${r.order_id}`, secret).catch(() => undefined))?.data as
              | UcpResource
              | undefined
            if (String(o?.display_id) === number) {
              receipt = r
              break
            }
          }
        }
        const secret = receipt && session.orderSecrets.get(receipt.order_id)
        if (!receipt || !secret) {
          return {
            error: "order_not_found",
            message: "No agent order with that id in this session. Use the confirmation email or contact the store.",
            orders: receipts.map((r) => r.order_id),
          }
        }
        try {
          const o = (await ucpGet(`/ucp/orders/${receipt.order_id}`, secret)).data as UcpResource
          return {
            orderId: receipt.order_id,
            displayId: o.display_id ?? undefined,
            status: o.status,
            fulfillment: o.fulfillment_status,
            placedAt: o.created_at,
            total: money(totalMinor(o), o.currency),
            lines: o.line_items.map((l) => ({ title: l.item.title, quantity: l.quantity })),
          }
        } catch (error) {
          if (error instanceof UcpError && [401, 404].includes(error.status)) {
            return { error: "order_unreadable", message: "I can't read that order any more. Please contact the store." }
          }
          throw error
        }
      }),
    }),

    startReturn: tool({
      description:
        "Start a return for the signed-in shopper: the store checks the order and return window and quotes the refund. The app shows the quote (or the order's items to pick from) as a card; don't repeat it in prose. Never asks for anything in chat.",
      inputSchema: returnInput,
      execute: guard(async (input) => storeReturn(input)),
    }),

    confirmReturn: tool({
      description:
        "Create the return the shopper confirmed on the return card (their message starts with \"Confirm return\"). Pass the same order, item and reason as the quote.",
      inputSchema: returnInput,
      execute: guard(async (input) => {
        if (!/^confirm return/i.test(ctx.lastUserText?.trim() ?? "")) {
          return { error: "not_confirmed", message: "The shopper hasn't pressed Confirm return yet. Call startReturn to show the quote." }
        }
        return storeReturn({ ...input, confirm: true })
      }),
    }),

    getPolicy: tool({
      description: "The store's shipping or returns policy. Answer policy questions only from this.",
      inputSchema: z.object({ topic: z.enum(["shipping", "returns"]) }),
      execute: guard(async ({ topic }) => {
        const { current } = await getStorePolicies(ctx.countryCode)
        if (!current) return { error: "policy_unavailable", message: "Policy details aren't published; contact the store." }
        const page = `/${ctx.countryCode}/${topic}`
        return topic === "shipping"
          ? {
              page,
              shippingRate: convertToLocale({
                amount: current.shippingRate,
                currency_code: storyline.region.currencyCode,
                locale: storyline.region.locale,
              }),
              handlingDays: current.handlingDays,
              transitDays: current.transitDays,
            }
          : { page, returnWindowDays: current.returnWindowDays, freeReturns: current.freeReturns }
      }),
    }),
  }
}
