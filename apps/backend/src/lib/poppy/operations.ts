import { randomBytes } from "crypto"
import type { MedusaRequest } from "@medusajs/framework/http"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import type AgentTrustModuleService from "../../modules/agent-trust/service"
import { PUBLIC_ORIGIN } from "../better-auth"
import { formatMajor } from "../money"
import { describeReturn, isQuote, placeReturn, quoteReturn, type ReturnQuote } from "../returns"
import { resolveShippingAddress } from "./customer"
import { PoppyHttpError, type SessionContext } from "./session"

/**
 * Poppy Operations extension, version 1 (PAP-3, PAP-4, PC-4). Prototype: the
 * operation records live in memory (lost on restart); the payment consent is
 * stored in payment_consent. The checkout is the plugin's own UCP checkout,
 * driven over loopback as first_party.
 */

export type OperationState = "proposed" | "in_progress" | "succeeded" | "failed" | "cancelled" | "expired"

export type Operation = {
  operation_id: string
  revision: number
  state: OperationState
  summary: string
  terms: OrderTerms | ReturnTerms
  expires_at: string | null
  user_approval_required: boolean
  url: string
  confirmation: { revision: number; approved_by: string; confirmed_at: string } | null
  result: { summary: string; data?: Record<string, unknown> } | null
}

export type OrderInput = {
  items: Array<{ variant_id: string; quantity: number }>
  /** Omitted for signed-in users: the default shipping address is used. */
  shipping_address?: OrderAddress
}

type OrderAddress = {
    first_name: string
    last_name: string
    street_address: string
    address_locality: string
    postal_code: string
    address_country: string
}

type ResolvedOrderInput = OrderInput & { shipping_address: OrderAddress }

type LineTerm = { variant_id: string; title: string; quantity: number; unit_amount: string }

export type OrderTerms = {
  items: LineTerm[]
  total: { amount: string; currency: string }
  ship_to: OrderAddress
  /** The agent shows Stripe's card field with this key and posts the PaymentMethod to `{url}/payment-method`. */
  payment: { provider: "stripe"; mode: "test"; publishable_key: string; method: string }
}

export type ReturnTerms = {
  return_items: Array<{ title: string; variant: string; quantity: number; unit_amount: string }>
  order: string
  reason: string
  refund: { amount: string; currency: string; to: string }
  method: string
  return_by: string
}

type OpRecord = {
  operation: Operation
  sessionId: string
  clientId: string
  userId: string
  account: string
  expiresAt: number
} & (
  | {
      kind: "order"
      input: ResolvedOrderInput
      checkoutId: string
      secret: string
      totalMinor: number
      itemCount: number
      /** The PaymentMethod (pm_…) the user entered on the approval card, and what it shows as. */
      paymentMethod?: string
      card?: string
    }
  | { kind: "return"; quote: ReturnQuote }
)

const records = new Map<string, OpRecord>()
const idempotent = new Map<string, string>()

const BACKEND = `http://localhost:${process.env.PORT ?? 9000}`
const UCP_AGENT = `profile="${PUBLIC_ORIGIN}/.well-known/ucp"`

type UcpResource = {
  id: string
  status: string
  currency: string
  totals: Array<{ type: string; amount: number }>
  line_items: Array<{ item: { id: string; title?: string; price?: number }; quantity: number }>
  order?: { id: string }
}

async function ucp(
  method: string,
  path: string,
  opts: { body?: unknown; secret?: string; key?: string } = {}
): Promise<{ data: UcpResource; secret?: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "UCP-Agent": UCP_AGENT,
    "Request-Id": randomBytes(8).toString("hex"),
    Authorization: `Agent ${process.env.AGENT_FIRST_PARTY_KEY ?? ""}`,
  }
  if (opts.secret) headers["UCP-Session-Secret"] = opts.secret
  if (method !== "GET") headers["Idempotency-Key"] = opts.key ?? randomBytes(8).toString("hex")
  const res = await fetch(`${BACKEND}${path}`, {
    method,
    headers,
    body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
  })
  const text = await res.text()
  const data = text ? JSON.parse(text) : {}
  if (!res.ok) {
    throw new PoppyHttpError(res.status === 404 ? 404 : 422, {
      error: "checkout_failed",
      error_description: data?.messages?.[0]?.content ?? `UCP ${res.status} on ${method} ${path}`,
    })
  }
  return { data, secret: res.headers.get("UCP-Session-Secret") ?? undefined }
}

const totalOf = (r: UcpResource): number => r.totals.find((t) => t.type === "total")?.amount ?? 0
const money = (minor: number) => (minor / 100).toFixed(2)

/** Summary and terms come from one object (R8). */
function describe(checkout: UcpResource, input: ResolvedOrderInput) {
  const totalMinor = totalOf(checkout)
  const terms: OrderTerms = {
    items: checkout.line_items.map((l) => ({
      variant_id: l.item.id,
      title: l.item.title ?? l.item.id,
      quantity: l.quantity,
      unit_amount: money(l.item.price ?? 0),
    })),
    total: { amount: money(totalMinor), currency: checkout.currency.toUpperCase() },
    ship_to: input.shipping_address,
    payment: {
      provider: "stripe",
      mode: "test",
      publishable_key: process.env.STRIPE_PUBLISHABLE_KEY ?? "",
      method: "Card entered on approval, charged once via Stripe",
    },
  }
  const lines = terms.items.map((i) => `${i.quantity} x ${i.title}`).join(", ")
  const a = terms.ship_to
  const summary =
    `Buy ${lines} for ${terms.total.amount} ${terms.total.currency} total (shipping included), ` +
    `shipped to ${a.first_name} ${a.last_name}, ${a.street_address}, ${a.postal_code} ${a.address_locality}, ${a.address_country}, ` +
    `paid by card via Stripe (test mode), entered when you approve.`
  return { terms, summary, totalMinor }
}

function trust(req: MedusaRequest): AgentTrustModuleService {
  return req.scope.resolve<AgentTrustModuleService>("agentTrust")
}

function checkPolicyOrThrow(refusal: { type: string; message: string } | null) {
  if (refusal) {
    throw new PoppyHttpError(403, { error: "policy_refused", type: refusal.type, error_description: refusal.message })
  }
}

export async function proposeOrder(
  req: MedusaRequest,
  session: SessionContext,
  rawInput: OrderInput,
  idempotencyKey: string
): Promise<Operation> {
  const known = idempotent.get(`${session.sessionId}:${idempotencyKey}`)
  if (known && records.has(known)) return records.get(known)!.operation

  const account = session.account as string
  const shipping_address = rawInput.shipping_address ?? (await resolveShippingAddress(req.scope, account))
  if (!shipping_address) throw new PoppyHttpError(400, { error: "invalid_request" })
  const input: ResolvedOrderInput = { ...rawInput, shipping_address }
  const lineItems = input.items.map((i) => ({ item: { id: i.variant_id }, quantity: i.quantity }))
  const created = await ucp("POST", "/ucp/checkout-sessions", {
    body: { line_items: lineItems, buyer: { email: account } },
  })
  if (!created.secret) throw new PoppyHttpError(502, { error: "checkout_failed" })
  const path = `/ucp/checkout-sessions/${created.data.id}`
  const shipped = (await ucp("PUT", path, { secret: created.secret, body: { shipping_address: input.shipping_address } })).data
  if (shipped.status !== "ready_for_complete") {
    throw new PoppyHttpError(422, { error: "checkout_incomplete", error_description: `Checkout is ${shipped.status}` })
  }

  const { terms, summary, totalMinor } = describe(shipped, input)
  const itemCount = input.items.reduce((n, i) => n + i.quantity, 0)
  checkPolicyOrThrow(
    await trust(req).checkPolicy(
      { tier: "default", clientId: session.clientId },
      { totalMinor, items: itemCount, categories: [] }
    )
  )

  const id = `ord_op_${randomBytes(6).toString("hex")}`
  const expiresAt = Date.now() + 10 * 60_000
  const operation: Operation = {
    operation_id: id,
    revision: 1,
    state: "proposed",
    summary,
    terms,
    expires_at: new Date(expiresAt).toISOString(),
    user_approval_required: true,
    url: `${PUBLIC_ORIGIN}/poppy/operations/${id}`,
    confirmation: null,
    result: null,
  }
  records.set(id, {
    kind: "order",
    operation,
    input,
    sessionId: session.sessionId,
    clientId: session.clientId,
    userId: session.userId,
    account,
    checkoutId: shipped.id,
    secret: created.secret,
    totalMinor,
    itemCount,
    expiresAt,
  })
  idempotent.set(`${session.sessionId}:${idempotencyKey}`, id)
  return operation
}

/** Only the owner (agent, User, account) may use an operation (Ops 3.2). */
export function ownedOperation(session: SessionContext, id: string): OpRecord {
  const record = records.get(id)
  if (
    !record ||
    record.clientId !== session.clientId ||
    record.userId !== session.userId ||
    record.account !== session.account
  ) {
    throw new PoppyHttpError(404, { error: "operation_not_found" })
  }
  if (record.operation.state === "proposed" && record.expiresAt <= Date.now()) {
    record.operation.state = "expired"
    record.operation.result = { summary: "The offer expired. Nothing was changed." }
  }
  return record
}

/**
 * The card the user typed into Stripe's field on the approval card, as a PaymentMethod
 * (pm_…). Keyed by the unguessable operation id: the browser has no Session token.
 * Prototype only.
 */
export async function attachPaymentMethod(id: string, paymentMethod: unknown) {
  const record = records.get(id)
  if (!record || record.kind !== "order" || record.operation.state !== "proposed") {
    throw new PoppyHttpError(404, { error: "operation_not_found" })
  }
  if (typeof paymentMethod !== "string" || !/^pm_\w+$/.test(paymentMethod)) {
    throw new PoppyHttpError(400, { error: "invalid_request" })
  }
  const res = await fetch(`https://api.stripe.com/v1/payment_methods/${paymentMethod}`, {
    headers: { Authorization: `Bearer ${process.env.STRIPE_API_KEY ?? ""}` },
  })
  const pm = (await res.json()) as { card?: { brand?: string; last4?: string } }
  if (!res.ok || !pm.card) throw new PoppyHttpError(400, { error: "invalid_payment_method" })
  const brand = pm.card.brand ? pm.card.brand[0].toUpperCase() + pm.card.brand.slice(1) : "Card"
  record.paymentMethod = paymentMethod
  record.card = `${brand} •••• ${pm.card.last4}`
  return { card: record.card }
}

/** Testmode only: a fresh SPT limited to the exact total, 30 minutes (PC-1, PC-4). */
async function mintToken(paymentMethod: string, amountMinor: number, currency: string): Promise<string> {
  const key = process.env.STRIPE_API_KEY ?? ""
  if (!key.startsWith("sk_test_")) {
    throw new PoppyHttpError(403, { error: "payment_refused", error_description: "Test payments only." })
  }
  const res = await fetch("https://api.stripe.com/v1/test_helpers/shared_payment/granted_tokens", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${key}`,
      "Stripe-Version": "2026-09-30.preview",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      payment_method: paymentMethod,
      "usage_limits[currency]": currency.toLowerCase(),
      "usage_limits[max_amount]": String(amountMinor),
      "usage_limits[expires_at]": String(Math.floor(Date.now() / 1000) + 30 * 60),
    }),
  })
  const data = (await res.json()) as { id?: string; error?: { message?: string } }
  if (!res.ok || !data.id) {
    throw new PoppyHttpError(502, { error: "payment_token_failed", error_description: data.error?.message })
  }
  return data.id
}

export type ConfirmResult = { status: number; body: Record<string, unknown> | Operation; retryAfter?: boolean }

export async function confirmOperation(
  req: MedusaRequest,
  session: SessionContext,
  id: string,
  body: { revision?: unknown; approved_by?: unknown }
): Promise<ConfirmResult> {
  const record = ownedOperation(session, id)
  const op = record.operation
  if (typeof body.revision !== "number" || !Number.isInteger(body.revision)) {
    return { status: 400, body: { error: "invalid_request", error_description: "revision is required" } }
  }
  if (op.state !== "proposed") return { status: 200, body: op }
  if (body.revision !== op.revision) return { status: 409, body: { error: "terms_changed", operation: op } }
  if (body.approved_by !== "user") return { status: 400, body: { error: "invalid_request" } }
  if (record.kind === "return") return { status: 200, body: await completeReturn(req, op, record.quote) }
  const paymentMethod = record.paymentMethod
  if (!paymentMethod) {
    return {
      status: 402,
      body: { error: "payment_required", error_description: "Enter a card on the approval card, then approve again." },
    }
  }

  // Re-check the live total (PAP-4). A move is a new revision, never an edit in place.
  const live = (await ucp("GET", `/ucp/checkout-sessions/${record.checkoutId}`, { secret: record.secret })).data
  const { terms, summary, totalMinor } = describe(live, record.input)
  if (totalMinor !== record.totalMinor) {
    op.revision += 1
    op.summary = summary
    op.terms = terms
    record.totalMinor = totalMinor
    record.expiresAt = Date.now() + 10 * 60_000
    op.expires_at = new Date(record.expiresAt).toISOString()
    return { status: 409, body: { error: "terms_changed", operation: op } }
  }

  const service = trust(req)
  checkPolicyOrThrow(
    await service.checkPolicy(
      { tier: "default", clientId: session.clientId },
      { totalMinor, items: record.itemCount, categories: [] }
    )
  )

  op.confirmation = { revision: op.revision, approved_by: "user", confirmed_at: new Date().toISOString() }
  op.state = "in_progress"
  const consent = await service.recordConsent({
    principal_type: "poppy_client",
    agent_client_id: session.clientId,
    customer_email: record.account,
    payment_method_ref: paymentMethod,
    amount_minor: totalMinor,
    currency: live.currency,
    checkout_ref: record.checkoutId,
  })
  try {
    const token = await mintToken(paymentMethod, totalMinor, live.currency)
    const done = (
      await ucp("POST", `/ucp/checkout-sessions/${record.checkoutId}/complete`, {
        secret: record.secret,
        key: `poppy:${op.operation_id}`,
        body: {
          payment: {
            instruments: [
              {
                id: "instr_1",
                handler_id: "stripe_payments",
                type: "card",
                selected: true,
                credential: { type: "stripe_payment_token", authorization: token },
              },
            ],
          },
        },
      })
    ).data
    const orderId = done.order?.id
    if (done.status !== "completed" || !orderId) throw new PoppyHttpError(502, { error: "order_not_created" })
    await service.markConsentUsed(consent.id, token, orderId)
    const { data: placed } = await req.scope
      .resolve(ContainerRegistrationKeys.QUERY)
      .graph({ entity: "order", fields: ["id", "display_id", "payment_collections.payments.data"], filters: { id: orderId } })
    const displayId = placed[0]?.display_id
    const intent = placed[0]?.payment_collections?.[0]?.payments?.[0]?.data as
      | { id?: string; transaction_reference?: string }
      | undefined
    const stripePaymentId = intent?.id ?? intent?.transaction_reference
    op.state = "succeeded"
    op.result = {
      summary: `Order ${displayId ? `#${displayId}` : orderId} placed. Paid ${formatMajor(terms.total.amount, terms.total.currency)} with ${record.card} via Stripe (test mode).`,
      data: { order_id: orderId, display_id: displayId, total: terms.total, card: record.card, stripe_payment_id: stripePaymentId },
    }
  } catch (error) {
    await service.clearConsent(consent.id)
    op.state = "failed"
    op.result = {
      summary: "The payment could not be completed. Nothing was charged.",
      data: { reason: error instanceof PoppyHttpError ? String(error.body.error) : "error" },
    }
    if (!(error instanceof PoppyHttpError)) console.error("[poppy] confirm failed:", error)
  }
  return { status: 200, body: op }
}

/** proposeReturn: the store quotes the return; the user approves it in the agent like an order. */
export async function proposeReturn(
  req: MedusaRequest,
  session: SessionContext,
  input: { order?: string; item: string; quantity?: number; reason?: string },
  idempotencyKey: string
): Promise<Operation> {
  const known = idempotent.get(`${session.sessionId}:${idempotencyKey}`)
  if (known && records.has(known)) return records.get(known)!.operation

  const account = session.account as string
  let quote
  try {
    quote = await quoteReturn(req.scope, account, input)
  } catch (error) {
    throw new PoppyHttpError(422, { error: "return_refused", error_description: (error as Error).message })
  }
  if (!isQuote(quote)) {
    const items = quote.returnable.map((i) => `${i.title} (${i.variant})`).join(", ")
    throw new PoppyHttpError(422, {
      error: "item_unclear",
      error_description: `Name one item of order #${quote.display_id} to return: ${items}.`,
    })
  }

  const id = `ret_op_${randomBytes(6).toString("hex")}`
  const expiresAt = Date.now() + 10 * 60_000
  const operation: Operation = {
    operation_id: id,
    revision: 1,
    state: "proposed",
    summary: describeReturn(quote),
    terms: {
      return_items: quote.items.map((i) => ({ title: i.title, variant: i.variant, quantity: i.quantity, unit_amount: i.unit_price })),
      order: `#${quote.display_id}`,
      reason: quote.reason.label,
      refund: quote.refund,
      method: quote.method,
      return_by: quote.return_by,
    },
    expires_at: new Date(expiresAt).toISOString(),
    user_approval_required: true,
    url: `${PUBLIC_ORIGIN}/poppy/operations/${id}`,
    confirmation: null,
    result: null,
  }
  records.set(id, {
    kind: "return",
    operation,
    quote,
    sessionId: session.sessionId,
    clientId: session.clientId,
    userId: session.userId,
    account,
    expiresAt,
  })
  idempotent.set(`${session.sessionId}:${idempotencyKey}`, id)
  return operation
}

async function completeReturn(req: MedusaRequest, op: Operation, quote: ReturnQuote): Promise<Operation> {
  op.confirmation = { revision: op.revision, approved_by: "user", confirmed_at: new Date().toISOString() }
  try {
    const placed = await placeReturn(req.scope, quote)
    const number = placed.display_id ? `R-${placed.display_id}` : placed.return_id
    op.state = "succeeded"
    op.result = {
      summary:
        `Return ${number} for order #${quote.display_id} accepted. ${quote.method}. ` +
        `${formatMajor(quote.refund.amount, quote.refund.currency)} will be refunded to ${quote.refund.to} once it arrives.`,
      data: {
        return_id: placed.return_id,
        return_number: number,
        order_display_id: quote.display_id,
        refund: quote.refund,
        return_by: quote.return_by,
      },
    }
  } catch (error) {
    console.error("[poppy] return failed:", error)
    op.state = "failed"
    op.result = { summary: "The return could not be created. Nothing was changed." }
  }
  return op
}

export function cancelOperation(session: SessionContext, id: string): Operation {
  const op = ownedOperation(session, id).operation
  if (op.state === "proposed") {
    op.state = "cancelled"
    op.result = { summary: "Declined. Nothing was changed." }
  }
  return op
}

/** getOrder: an order of the Session's customer. */
export async function readOrder(req: MedusaRequest, session: SessionContext, orderId: string) {
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "order",
    fields: ["id", "display_id", "status", "email", "currency_code", "total", "created_at", "items.title", "items.quantity"],
    filters: { id: orderId, email: session.account as string },
  })
  return data[0] ?? null
}
