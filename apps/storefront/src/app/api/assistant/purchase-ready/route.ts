import { NextResponse } from "next/server"

import { atLeast } from "@lib/ai/policy"
import { getConsents } from "@lib/ai/consent-client"
import { getPaymentAdapter } from "@lib/payment"
import { sessionFromRequest } from "@lib/ai/wallet"
import { storyline } from "@lib/storyline"

/** The per-transaction agent cap, for display only (the backend enforces it). Null when the env isn't set here. */
const agentCap = () => {
  const amount = Number(process.env.AGENT_MAX_TRANSACTION_EUR)
  return amount > 0 ? { amount, currency: storyline.region.currencyCode.toUpperCase() } : null
}

/** What the chat UI needs to render the checkout card. Never returns ids or secrets. */
export async function GET() {
  const { session } = await sessionFromRequest()
  const { pending, buyerEmail } = session
  const { consent, receipts } = buyerEmail
    ? await getConsents(buyerEmail).catch(() => ({ consent: null, receipts: [] }))
    : { consent: null, receipts: [] }
  return NextResponse.json({
    cap: agentCap(),
    payment: getPaymentAdapter().id,
    canPurchase: atLeast("L2"),
    pending: pending ? { total: pending.quotedTotalMinor / 100, currency: pending.currency } : null,
    hasConsent: !!consent && consent.checkout_ref === pending?.sessionId,
    orders: receipts.map((r) => ({ orderId: r.order_id, total: r.amount_minor / 100, currency: r.currency })),
  })
}
