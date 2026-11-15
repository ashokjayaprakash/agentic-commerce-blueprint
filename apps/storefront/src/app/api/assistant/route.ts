import {
  convertToModelMessages,
  createUIMessageStream,
  createUIMessageStreamResponse,
  generateId,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai"
import { NextRequest, NextResponse } from "next/server"

import { storyline } from "@lib/storyline"
import { modelFor } from "@lib/ai/config"
import { POS_CHANNEL } from "@lib/ai/config"
import { autonomyLevel } from "@lib/ai/policy"
import { buildTools, runReturnStep } from "@lib/ai/tools"
import { retrieveCustomer } from "@lib/data/customer"
import { sessionFromRequest } from "@lib/ai/wallet"

export const dynamic = "force-dynamic"

const MAX_STEPS = 10
const RATE_LIMIT = { perMinute: 20 }

const hits = new Map<string, number[]>()
const rateLimited = (key: string) => {
  const now = Date.now()
  const recent = (hits.get(key) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  hits.set(key, recent)
  return recent.length > RATE_LIMIT.perMinute
}

const WEB_PURCHASE_FLOW = `
PURCHASE FLOW (L2): searchCatalog → addToCart → show the cart and ask to proceed → planCheckout → (setShippingAddress when the shopper filled in the details card) → state the final total and ask the buyer to confirm → purchase.
- Never ask for email or address in chat. Call planCheckout with just cartId: signed-in shoppers get their saved details applied; for signed-out shoppers it returns needsDetails and the app shows a details form. Don't describe or list its fields.
- When the shopper's message starts with "Checkout details:", it holds JSON (email, firstName, lastName, street, city, postalCode, country). Call planCheckout with that email, then setShippingAddress with the address (first_name, last_name, street_address, address_locality, postal_code, address_country), without asking anything.
- When the shopper says "Use these details", state the total and ask them to confirm; the payment card appears for them.
`.trim()

const POS_PURCHASE_FLOW = `
PURCHASE FLOW (L2, counter sale): searchCatalog → addToCart → show the cart and ask to proceed → planCheckout → state the final total and ask the buyer to confirm → purchase.
- This is a counter sale: collected at the counter, no delivery. Never ask for an address, email, name or phone, and never mention shipping. Call planCheckout with just cartId; the order is placed for a walk-in customer.
- When the shopper confirms, state the total; the Place order card appears for them. Never ask for card details.
`.trim()

const instructions = (pageProduct?: { handle: string; title: string }, firstName?: string) => {
  const purchaseFlow = POS_CHANNEL ? POS_PURCHASE_FLOW : WEB_PURCHASE_FLOW
  return `
Your name is ${storyline.brand.agentName}. ${storyline.brand.persona} All prices are in ${storyline.region.currencyCode.toUpperCase()}.

GROUNDING (never break):
- Mention products, variants, prices, stock, shipping and return terms only if a tool returned them in this conversation. Otherwise say you don't know.
- Never invent ids. Cart tools accept only variantIds returned by searchCatalog/getProduct.
- Catalog search is literal: if it returns nothing, retry once with a shorter or singular term (e.g. "sweatshirt") before saying nothing matches.
- Prices in tool results are already formatted as money; quote them as given, don't recompute.

AUTONOMY: ${autonomyLevel()}
- L0: discovery only. Recommend products with their links; don't add to a cart.
- L1: you may build and edit the agent cart.
- L2: you may also check out and pay (the buyer's first payment needs their Pay button).

${purchaseFlow}
- Never promise emails, notifications or deliveries the tools did not confirm (the store sends no confirmation email); point the shopper to the order card instead.
- If purchase returns needs_buyer_payment, tell the buyer to press Pay on the checkout card. Never ask for card details.
- If purchase returns price_changed, show the new total and ask again.
- If it returns declined with retryable, offer one retry; never loop.
- After completing, give the order id and total.
- If the buyer's message starts with "I paid. Order", the host already completed the purchase. Confirm that order id and total; do not call purchase again.

REFUSALS: if a tool returns {refusal} or {error}, explain it plainly in one or two sentences and point to the buyLink when present. Don't retry the same call.

AFTER PURCHASE: whenever the shopper asks about an order ("Where's my order?", "Track it", an order number), call getOrder and let its card answer; use getPolicy for shipping/returns questions.

RETURNS: when the shopper wants to return something (including "Return the … from order #…"), call startReturn right away with the order number, item and reason they gave, omitting what they didn't say. Never ask for a reason, item or order in chat: the card has buttons for them; its card shows the items, refund and reason buttons, so reply in one short sentence asking them to check the reason and press Confirm return (nothing is returned yet). A message like "Change the reason to …" means call startReturn again with that reason. Only when their message starts with "Confirm return", call confirmReturn with the order, item and reason in that message. After it, confirm in one sentence using the return number (R-…), never the return_… id. Never ask for order ids or addresses; the store finds them.${
    firstName
      ? `\nThe shopper is signed in as ${firstName}. Use their saved email and default address; don't ask for them.`
      : ""
  }${
    pageProduct ? `\nThe shopper is looking at ${pageProduct.title} (${pageProduct.handle}).` : ""
  }
`.trim()
}

/** The return card buttons' fixed phrases (cards.tsx) → the step they stand for. */
const cardReturnStep = (text: string) => {
  let m = text.match(/^Confirm return: the (.+) from order #(\d+), reason: (.+)$/i)
  if (m) return { tool: "confirmReturn" as const, input: { item: m[1], order: m[2], reason: m[3] } }
  m = text.match(/^Change the reason to (.+) for the (.+) from order #(\d+)$/i)
  if (m) return { tool: "startReturn" as const, input: { reason: m[1], item: m[2], order: m[3] } }
  m = text.match(/^Return the (.+) from order #(\d+)$/i)
  if (m) return { tool: "startReturn" as const, input: { item: m[1], order: m[2] } }
  return undefined
}

const returnReply = (tool: "startReturn" | "confirmReturn", output: unknown) => {
  const o = output as { message?: string; quote?: { returnable?: unknown }; return?: { return_id: string; display_id?: number } }
  if (o.message) return o.message
  if (tool === "confirmReturn" && o.return) {
    const number = o.return.display_id ? `R-${o.return.display_id}` : "Your return"
    return `${number} is requested. Use the free label above; the refund follows once the item arrives.`
  }
  return o.quote?.returnable ? "Pick the item you'd like to return." : "Check the reason, then press Confirm return."
}

export async function POST(req: NextRequest) {
  let body: { messages?: unknown[]; countryCode?: string; pageProduct?: { handle?: unknown; title?: unknown } }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "invalid_json" }, { status: 400 })
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return NextResponse.json({ error: "messages_required" }, { status: 400 })
  }

  const { sid, session } = await sessionFromRequest()
  if (rateLimited(sid)) return NextResponse.json({ error: "rate_limited" }, { status: 429 })

  // A fresh conversation (one message) must not inherit the previous one's cart or checkout; consent and receipts stay.
  if (body.messages.length === 1) {
    session.pending = undefined
    session.carts.clear()
  }

  const customer = await retrieveCustomer().catch(() => null)
  const saved = customer?.addresses?.find((a) => a.is_default_shipping) ?? customer?.addresses?.[0]
  session.customer = customer
    ? {
        email: customer.email,
        firstName: customer.first_name ?? "",
        lastName: customer.last_name ?? "",
        address:
          saved?.address_1 && saved.city && saved.postal_code && saved.country_code
            ? {
                first_name: saved.first_name || customer.first_name || "",
                last_name: saved.last_name || customer.last_name || "",
                street_address: saved.address_1,
                address_locality: saved.city,
                postal_code: saved.postal_code,
                address_country: saved.country_code.toUpperCase(),
              }
            : undefined,
      }
    : undefined

  const countryCode = /^[a-z]{2}$/i.test(body.countryCode ?? "")
    ? body.countryCode!.toLowerCase()
    : (process.env.NEXT_PUBLIC_DEFAULT_REGION ?? "dk")

  const last = (body.messages as UIMessage[]).at(-1)
  const lastUserText =
    last?.role === "user" ? last.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ") : undefined

  const step = cardReturnStep(lastUserText?.trim() ?? "")
  if (step) {
    const output = await runReturnStep(step.tool, step.input)
    const stream = createUIMessageStream({
      execute: ({ writer }) => {
        const toolCallId = generateId()
        const textId = generateId()
        writer.write({ type: "start" })
        writer.write({ type: "start-step" })
        writer.write({ type: "tool-input-available", toolCallId, toolName: step.tool, input: step.input })
        writer.write({ type: "tool-output-available", toolCallId, output })
        writer.write({ type: "finish-step" })
        writer.write({ type: "start-step" })
        writer.write({ type: "text-start", id: textId })
        writer.write({ type: "text-delta", id: textId, delta: returnReply(step.tool, output) })
        writer.write({ type: "text-end", id: textId })
        writer.write({ type: "finish-step" })
        writer.write({ type: "finish" })
      },
    })
    return createUIMessageStreamResponse({ stream })
  }

  const { handle, title } = body.pageProduct ?? {}
  const pageProduct = typeof handle === "string" && typeof title === "string" ? { handle, title } : undefined

  const result = streamText({
    model: modelFor(),
    instructions: instructions(pageProduct, customer?.first_name || customer?.email),
    messages: await convertToModelMessages(body.messages as UIMessage[]),
    tools: buildTools({ session, countryCode, lastUserText }),
    stopWhen: isStepCount(MAX_STEPS),
  })

  return createUIMessageStreamResponse({ stream: toUIMessageStream({ stream: result.stream }) })
}
