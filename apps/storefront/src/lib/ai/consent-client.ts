import "server-only"

import { ucpGet, ucpPost } from "./ucp-client"

/** payment_consent over backend /agent/consents (first-party header added by ucp-client). */
export type ConsentRecord = {
  id: string
  payment_method_ref: string
  amount_minor: number
  currency: string
  checkout_ref: string
  order_id: string | null
}

export const recordConsent = async (input: {
  customer_email: string
  payment_method_ref: string
  amount_minor: number
  currency: string
  checkout_ref: string
}) => (await ucpPost("/agent/consents", input)).data as { id: string }

export const markConsentUsed = (id: string, sptId: string, orderId: string) =>
  ucpPost(`/agent/consents/${id}/use`, { spt_id: sptId, order_id: orderId })

export const clearConsent = (id: string) => ucpPost(`/agent/consents/${id}/clear`, {})

/** Latest granted consent and the customer's receipts (used consents), newest first. */
export const getConsents = async (customerEmail: string) =>
  (await ucpGet(`/agent/consents?customer_email=${encodeURIComponent(customerEmail)}`)).data as {
    consent: ConsentRecord | null
    receipts: ConsentRecord[]
  }

export const getSpentLast24hMinor = async (customerEmail: string) =>
  (await ucpGet(`/agent/spend?customer_email=${encodeURIComponent(customerEmail)}`)).data
    .spent_minor as number
