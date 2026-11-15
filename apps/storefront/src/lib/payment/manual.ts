import "server-only"

import { randomUUID } from "node:crypto"
import { completeCheckout, verifyCredential, type AgentPaymentAdapter, type Consent } from "./shared"

/**
 * No payment provider: the credential is a record of amount, currency and expiry, and the backend settles it with
 * Medusa's system payment provider (pp_system_default, local environments only).
 */
export const manualAdapter: AgentPaymentAdapter = {
  id: "manual",
  requiresUserStep: false,
  assertReady() {},
  async createCredential(consent: Consent) {
    const expiresAt = Math.floor(Date.now() / 1000) + 30 * 60
    const nonce = randomUUID()
    const record = { amount_minor: consent.amountMinor, currency: consent.currency, expires_at: expiresAt, nonce }
    return {
      handlerId: "manual",
      instrumentType: "manual",
      credentialType: "manual_payment_record",
      authorization: Buffer.from(JSON.stringify(record)).toString("base64"),
      reference: nonce,
      amountMinor: consent.amountMinor,
      currency: consent.currency,
      expiresAt,
    }
  },
  verify: verifyCredential,
  settle: completeCheckout,
}
