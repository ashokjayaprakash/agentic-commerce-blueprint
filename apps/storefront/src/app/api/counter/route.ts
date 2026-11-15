import { NextRequest, NextResponse } from "next/server"

import { UcpError, ucpGet, ucpPost } from "@lib/ai/ucp-client"
import { manualAdapter } from "@lib/payment/manual"
import { storyline } from "@lib/storyline"

/**
 * Key actions of the counter page (TRD 7.3), so the owner's D and P keys work even when voice is down.
 * Same UCP calls as the voice worker, through ucp-client.ts (POS key) and the `manual` payment adapter.
 * Checkout secrets stay in this process, never in the browser.
 */
type Quote = {
  totals: Array<{ type: string; amount: number }>
  currency: string
}
type Checkout = Quote & { id: string; status?: string }
type Line = { variant_id: string; quantity: number }

const secrets = new Map<string, string>()
const totalOf = (r: Quote) =>
  r.totals.find((t) => t.type === "total")?.amount ?? 0

const fail = (error: unknown) => {
  if (error instanceof UcpError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    )
  }
  return NextResponse.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status: 500 }
  )
}

/** GET ?action=forecast -> the merchant forecast (lost sales this week, days of stock left). */
export async function GET(req: NextRequest) {
  if (req.nextUrl.searchParams.get("action") !== "forecast") {
    return NextResponse.json({ error: "unknown action" }, { status: 400 })
  }
  try {
    return NextResponse.json((await ucpGet("/merchant/forecast")).data)
  } catch (error) {
    return fail(error)
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as {
    action?: string
    lines?: Line[]
    checkout_id?: string
  }
  try {
    switch (body.action) {
      case "checkout": {
        const res = await ucpPost("/ucp/checkout-sessions", {
          line_items: (body.lines ?? []).map((l) => ({
            item: { id: l.variant_id },
            quantity: l.quantity,
          })),
          context: {
            address_country: storyline.region.countries[0],
            currency: storyline.region.currencyCode,
          },
        })
        const checkout = res.data as Checkout
        if (!res.secret) throw new Error("Checkout could not be secured.")
        secrets.set(checkout.id, res.secret)
        return NextResponse.json({
          id: checkout.id,
          total: totalOf(checkout),
          currency: checkout.currency,
        })
      }
      case "pay": {
        const id = body.checkout_id ?? ""
        const secret = secrets.get(id)
        if (!secret)
          return NextResponse.json(
            { error: "No open checkout." },
            { status: 400 }
          )
        const live = (await ucpGet(`/ucp/checkout-sessions/${id}`, secret))
          .data as Checkout
        const quote = { totalMinor: totalOf(live), currency: live.currency }
        const credential = await manualAdapter.createCredential({
          checkoutRef: id,
          amountMinor: quote.totalMinor,
          currency: quote.currency,
          paymentMethodRef: "manual",
        })
        await manualAdapter.verify(credential, quote)
        const done = await manualAdapter.settle(credential, {
          sessionId: id,
          secret,
          attempt: 1,
        })
        secrets.delete(id)
        return NextResponse.json({
          status: (done.data as Checkout).status,
          total: quote.totalMinor,
        })
      }
      case "cancel": {
        const id = body.checkout_id ?? ""
        const secret = secrets.get(id)
        if (secret)
          await ucpPost(`/ucp/checkout-sessions/${id}/cancel`, {}, { secret })
        secrets.delete(id)
        return NextResponse.json({ cancelled: true })
      }
      case "restock":
        return NextResponse.json((await ucpPost("/merchant/restock", { autoReplyA: true })).data)
      case "reset": // Reset data (the page button lands with F7)
        return NextResponse.json((await ucpPost("/merchant/demo/reset", {})).data)
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 })
    }
  } catch (error) {
    return fail(error)
  }
}
