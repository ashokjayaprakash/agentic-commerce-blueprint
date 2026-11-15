import "server-only"

import { PolicyRefusal } from "@lib/ai/policy"
import { UcpError } from "@lib/ai/ucp-client"
import { completeCheckout, verifyCredential, type AgentPaymentAdapter, type Consent } from "./shared"

const isTestmode = () => (process.env.STRIPE_API_KEY ?? "").startsWith("sk_test_")

/** A fresh SPT per purchase: the backend ledger rejects a reused token (409). */
const mintToken = async (paymentMethodId: string, amountMinor: number, currency: string, expiresAt: number) => {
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
      "usage_limits[expires_at]": String(expiresAt),
    }),
  })
  const data = await res.json()
  if (!res.ok || !data.id) console.error("[assistant] token mint failed:", data.error?.message)
  if (!res.ok || !data.id) throw new UcpError(502, "payment_token_failed", "Couldn't prepare the payment.")
  return data.id as string
}

/** Today's Stripe Shared Payment Token flow, unchanged: the buyer's card becomes a one-purchase SPT. */
export const stripeAdapter: AgentPaymentAdapter = {
  id: "stripe",
  requiresUserStep: true,
  assertReady() {
    if (!isTestmode()) {
      throw new PolicyRefusal(
        "agent_live_payments_unavailable",
        "Live card capture for agent purchases isn't enabled yet. Please check out in the store."
      )
    }
  },
  async createCredential(consent: Consent) {
    const expiresAt = Math.floor(Date.now() / 1000) + 30 * 60
    const token = await mintToken(consent.paymentMethodRef, consent.amountMinor, consent.currency, expiresAt)
    return {
      handlerId: "stripe_payments",
      instrumentType: "card",
      credentialType: "stripe_payment_token",
      authorization: token,
      reference: token,
      amountMinor: consent.amountMinor,
      currency: consent.currency,
      expiresAt,
    }
  },
  verify: verifyCredential,
  settle: completeCheckout,
}
