import "server-only"

import { ucpPost } from "@lib/ai/ucp-client"

/** What the buyer agreed to: one purchase, bound to an amount and currency (minor units). */
export type Consent = {
  checkoutRef: string
  amountMinor: number
  currency: string
  /** Adapter-specific reference recorded with the consent (Stripe: the pm_ id; manual: "manual"). */
  paymentMethodRef: string
}

/** A single-use payment credential, bound to amount, currency and expiry. Sent as the UCP instrument. */
export type Credential = {
  handlerId: string
  instrumentType: string
  credentialType: string
  authorization: string
  /** Id kept on the consent ledger once the credential is spent (Stripe: the SPT id). */
  reference: string
  amountMinor: number
  currency: string
  expiresAt: number
}

/** The quoted total of the live checkout. */
export type CartQuote = { totalMinor: number; currency: string }

/** The pending checkout a credential settles against. */
export type SettleTarget = { sessionId: string; secret: string; attempt: number }

export type SettleResult = Awaited<ReturnType<typeof ucpPost>>

export interface AgentPaymentAdapter {
  id: "stripe" | "manual"
  /** True when the buyer has to enter payment details (a card) before the agent can pay. */
  requiresUserStep: boolean
  /** Throws a PolicyRefusal when this adapter can't take payments in this environment. */
  assertReady(): void
  createCredential(consent: Consent): Promise<Credential>
  /** Throws when the credential doesn't match the cart or has expired. */
  verify(credential: Credential, cart: CartQuote): Promise<void>
  settle(credential: Credential, target: SettleTarget): Promise<SettleResult>
}

/** The UCP complete call both adapters share; only the credential differs. */
export const completeCheckout = (credential: Credential, target: SettleTarget): Promise<SettleResult> =>
  ucpPost(
    `/ucp/checkout-sessions/${target.sessionId}/complete`,
    {
      payment: {
        instruments: [
          {
            id: "instr_1",
            handler_id: credential.handlerId,
            type: credential.instrumentType,
            selected: true,
            // The backend plugin reads the credential from `authorization` (see backend docs).
            credential: { type: credential.credentialType, authorization: credential.authorization },
          },
        ],
      },
    },
    { secret: target.secret, idempotencyKey: `purchase:${target.sessionId}:${target.attempt}` }
  )

/** Shared verify: amount, currency and expiry must still match the cart. */
export const verifyCredential = async (credential: Credential, cart: CartQuote) => {
  if (credential.amountMinor !== cart.totalMinor || credential.currency.toLowerCase() !== cart.currency.toLowerCase()) {
    throw new Error("payment credential does not match the cart total")
  }
  if (credential.expiresAt * 1000 <= Date.now()) throw new Error("payment credential has expired")
}
