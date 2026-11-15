/**
 * Stripe agentic commerce helpers.
 *
 * Shared between the two modules that extend the agentic commerce plugin with
 * real Stripe payment rails:
 *
 * - `src/modules/stripe-agentic-payment` - Medusa payment provider that
 *   settles agent payments by charging a Stripe Shared Payment Token (SPT).
 * - `src/modules/stripe-agentic-payment-handler` - UCP/ACP payment handler
 *   adapter that advertises Stripe to agents in protocol responses.
 *
 * Seller flow reference (UCP `com.stripe.payments` handler):
 * https://docs.stripe.com/agentic-commerce/ucp/stripe-payments-handler
 *
 * The agent completes a UCP checkout with:
 *
 *   payment.instruments[] = [{ handler_id: "stripe_payments", type: "card",
 *     credential: { type: "stripe_payment_token", token: "spt_..." } }]
 *
 * The credential is an SPT scoped to the seller's Stripe profile, the checkout
 * total and currency, and a time window. The seller creates and confirms a
 * PaymentIntent with `payment_method_data[shared_payment_granted_token]` and
 * charges it - that call lives in the provider's `initiatePayment`.
 *
 * The agentic commerce plugin funnels whatever credential the agent sent into
 * its workflow payment data, so the provider reads the credential back from
 * the payment session `data`. Both protocol shapes land there as
 * `eip3009_authorization` (verified against plugin v1.1.6):
 *
 * - UCP complete: `payment.instruments[0].credential.authorization` (the
 *   plain non-empty string slot). `credential.token` is NOT read by the UCP
 *   route, so agents must send the SPT in `authorization`.
 * - ACP complete: `payment_data.instrument.credential.authorization` falls
 *   back to `.token` when `authorization` is absent (either works).
 */

import crypto from "crypto"

export const STRIPE_AGENTIC_HANDLER_NAMESPACE = "com.stripe.payments"

/** Handler entry `id` inside `com.stripe.payments` - must match instruments[].handler_id on complete */
export const STRIPE_AGENTIC_HANDLER_ID = "stripe_payments"

/** Stripe payment handler schema version */
export const STRIPE_AGENTIC_HANDLER_VERSION = "2026-06-25"

export const STRIPE_AGENTIC_HANDLER_SPEC_URL =
  "https://docs.stripe.com/agentic-commerce/protocols/ucp/stripe-payments-handler"

export const STRIPE_AGENTIC_HANDLER_SCHEMA_URL =
  "https://ucp.stripe.com/payments/2026-06-25/schema.json"

/** Preview API version that accepts `payment_method_data[shared_payment_granted_token]` */
export const STRIPE_AGENTIC_API_VERSION = "2026-09-30.preview"

/** Card SPT credential type advertised to agents */
export const STRIPE_AGENTIC_CREDENTIAL_TYPE = "stripe_payment_token"

export const STRIPE_AGENTIC_DEFAULT_CARD_BRANDS = [
  "visa",
  "mastercard",
  "amex",
  "discover",
]

export type StripeAgenticEnvironment = "testmode" | "livemode"

export function stripeAgenticEnvironmentOf(
  apiKey: string
): StripeAgenticEnvironment {
  return apiKey.startsWith("sk_live_") || apiKey.startsWith("pk_live_")
    ? "livemode"
    : "testmode"
}

/**
 * Read the delegated payment token the agentic checkout wrote into the
 * payment session data. Returns null when this session was not paid with an
 * agent-provided credential (normal storefront Stripe flow).
 */
export function delegatedStripeCredentialOf(
  sessionData: unknown
): { token: string } | null {
  const record = sessionData as Record<string, unknown> | null | undefined
  if (!record || typeof record !== "object") {
    return null
  }
  const sharedPaymentToken = record.shared_payment_token
  if (typeof sharedPaymentToken === "string" && sharedPaymentToken.length > 0) {
    return { token: sharedPaymentToken }
  }
  // The ACP/UCP complete routes store the raw credential string here. Only
  // SPT-shaped values belong to the Stripe handler - an x402/EIP-3009
  // authorization JSON is not chargeable by this provider and must not be
  // mistaken for one.
  const authorization = record.eip3009_authorization
  if (typeof authorization === "string" && authorization.startsWith("spt_")) {
    return { token: authorization }
  }
  return null
}

/** Short deterministic digest of the SPT, used as the Stripe idempotency key. */
export function stripeAgenticTokenDigest(token: string): string {
  return crypto
    .createHash("sha256")
    .update(token)
    .digest("hex")
    .slice(0, 24)
}

/**
 * Medusa amounts are major units; Stripe wants the currency's smallest unit.
 * Mirrors @medusajs/payment-stripe/src/utils/get-smallest-unit.ts.
 */
const ZERO_DECIMAL_CURRENCIES = new Set([
  "bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg",
  "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf",
])
const THREE_DECIMAL_CURRENCIES = new Set([
  "bhd", "iqd", "jod", "kwd", "lyd", "omr", "tnd",
])

export function stripeSmallestUnitOf(
  amount: number,
  currencyCode: string
): number {
  const currency = currencyCode.toLowerCase()
  if (ZERO_DECIMAL_CURRENCIES.has(currency)) {
    return Math.round(amount)
  }
  if (THREE_DECIMAL_CURRENCIES.has(currency)) {
    return Math.round(amount * 1000)
  }
  return Math.round(amount * 100)
}

/**
 * Build the seller UCP handler entry for `com.stripe.payments`:
 * https://docs.stripe.com/agentic-commerce/ucp/stripe-payments-handler#business-profile-example
 */
export type StripeAgenticHandlerConfig = {
  environment: StripeAgenticEnvironment
  businessProfile?: string
  cardBrands?: string[]
  applePayMerchantIdentifiers?: string[]
}

export function stripeUcpPaymentHandlerEntry(
  config: StripeAgenticHandlerConfig
): Record<string, unknown> {
  const availableInstruments: Record<string, unknown>[] = [
    {
      type: "card",
      constraints: {
        properties: {
          brand: {
            enum:
              config.cardBrands && config.cardBrands.length > 0
                ? config.cardBrands
                : STRIPE_AGENTIC_DEFAULT_CARD_BRANDS,
          },
        },
      },
    },
  ]
  // Apple Pay tokens are submitted directly to completion; they are advertised
  // only when the store configured its Apple Pay merchant identifiers.
  if (config.applePayMerchantIdentifiers?.length) {
    availableInstruments.push({
      type: "apple_pay",
      config: {
        apple_pay_merchant_identifiers: config.applePayMerchantIdentifiers,
      },
    })
  }
  return {
    id: STRIPE_AGENTIC_HANDLER_ID,
    version: STRIPE_AGENTIC_HANDLER_VERSION,
    spec: STRIPE_AGENTIC_HANDLER_SPEC_URL,
    schema: STRIPE_AGENTIC_HANDLER_SCHEMA_URL,
    available_instruments: availableInstruments,
    config: {
      environment: config.environment,
      ...(config.businessProfile
        ? { business_profile: config.businessProfile }
        : {}),
    },
  }
}

/** What the handler adapter persists per checkout in the agent session */
export type StoredStripeAgenticPayment = {
  handler_id: typeof STRIPE_AGENTIC_HANDLER_ID
  environment: StripeAgenticEnvironment
  business_profile?: string
  currency_code: string
  amount?: number
  raw_amount?: number
  payment_handler_entry: Record<string, unknown>
}

/** ACP capability entry for capabilities.payment.handlers */
export function stripeAcpPaymentHandler(): Record<string, unknown> {
  return {
    id: STRIPE_AGENTIC_HANDLER_NAMESPACE,
    name: "Stripe",
    version: STRIPE_AGENTIC_HANDLER_VERSION,
    psp: "stripe",
    // ACP delegates the buyer payment to the platform and hands the seller a
    // shared payment token; this provider redeems it on complete.
    requires_delegate_payment: true,
    instrument_schemas: [
      {
        type: "card",
        credential: {
          type: STRIPE_AGENTIC_CREDENTIAL_TYPE,
          required_properties: ["token"],
        },
      },
    ],
  }
}

/**
 * Whether previously stored handler data is still valid for this checkout:
 * same handler, currency and total. Otherwise prepare rebuilds the entry.
 */
export function isStripeAgenticPaymentStored(
  stored: unknown,
  amount: {
    /** minor units when raw_total was provided, otherwise undefined */
    rawTotal?: number
    /** major units, only present when raw_total was absent */
    total?: number
    currency?: string
  }
): boolean {
  const remembered = stored as Partial<StoredStripeAgenticPayment> | undefined
  if (!remembered || remembered.handler_id !== STRIPE_AGENTIC_HANDLER_ID) {
    return false
  }
  if (amount.currency && remembered.currency_code !== amount.currency) {
    return false
  }
  if (typeof amount.rawTotal === "number") {
    return remembered.raw_amount === amount.rawTotal
  }
  if (typeof amount.total === "number") {
    return remembered.amount === amount.total
  }
  return false
}
