import { NextRequest, NextResponse } from "next/server"
import { z } from "zod"

import { PolicyRefusal } from "@lib/ai/policy"
import { grantConsent } from "@lib/ai/tools"
import { getPaymentAdapter } from "@lib/payment"
import { sessionFromRequest } from "@lib/ai/wallet"

/**
 * The buyer's one-time payment consent, posted by our own checkout card.
 * Records the payment method as a payment_consent in the backend; the model never sees it.
 */
export async function POST(req: NextRequest) {
  const parsed = z
    .object({ buyerEmail: z.string().email(), paymentMethodId: z.string().startsWith("pm_").optional() })
    .safeParse(await req.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "buyer_email_required" }, { status: 400 })

  // A card is required unless the storyline's adapter takes no card (manual).
  if (!parsed.data.paymentMethodId && getPaymentAdapter().requiresUserStep) {
    return NextResponse.json({ error: "payment_method_required" }, { status: 400 })
  }

  const { session } = await sessionFromRequest()
  if (!session.pending) return NextResponse.json({ error: "no_pending_checkout" }, { status: 409 })

  try {
    await grantConsent(session, parsed.data.buyerEmail, parsed.data.paymentMethodId ?? "manual")
  } catch (error) {
    if (error instanceof PolicyRefusal) return NextResponse.json(error.toResult(), { status: 501 })
    throw error
  }
  return NextResponse.json({ status: "payment_ready" })
}
