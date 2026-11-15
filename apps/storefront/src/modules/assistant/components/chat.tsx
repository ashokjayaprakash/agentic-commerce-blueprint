"use client"

import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import { useParams, usePathname } from "next/navigation"
import { useBrand } from "../brand"
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"

import {
  CartCard,
  CartRailView,
  CheckoutDetails,
  ContactShipping,
  isDetailsMessage,
  isRefusal,
  Markdown,
  orderNumber,
  OrderConfirmed,
  OrderStatus,
  PaidRow,
  PaymentCard,
  ProductDetail,
  ProductGrid,
  RefusalCard,
  ReturnChoice,
  ReturnConfirmed,
  ReturnQuote,
  StepChip,
  Suggestions,
  type Address,
  type CartData,
  type OrderData,
  type Paid,
  type PurchaseCompleted,
  type ReturnChoiceData,
  type ReturnQuoteData,
  type ReturnResult,
  type Product,
  type Send,
  type VariantLookup,
} from "./cards"

type State = {
  cap?: { amount: number; currency: string } | null
  canPurchase: boolean
  payment?: "stripe" | "manual"
  pending: { total: number; currency: string } | null
  hasConsent: boolean
  orders?: Array<{ orderId: string; total: number; currency: string }>
}

type ToolPart = { type: string; state?: string; input?: unknown; output?: unknown }

const toolName = (p: ToolPart) => p.type.slice("tool-".length)
const CART_TOOLS = ["addToCart", "getCart", "removeFromCart"]

type Thread = {
  email?: string
  address?: Address
  lookup: VariantLookup
  cart?: CartData
  /** Index of the message holding the latest checkout-ready result not yet followed by a completed purchase. */
  readyIndex: number
}

/** What the cards need from earlier tool calls: catalog photos and sizes, the buyer's email, the latest cart. */
const readThread = (messages: Array<{ parts: unknown[] }>): Thread => {
  const lookup: VariantLookup = new Map()
  let email: string | undefined
  let address: Address | undefined
  let cart: CartData | undefined
  let readyIndex = -1
  for (let mi = 0; mi < messages.length; mi++) {
    const m = messages[mi]
    for (const part of m.parts as ToolPart[]) {
      if (!part.type.startsWith("tool-") || part.state !== "output-available" || isRefusal(part.output)) continue
      const name = toolName(part)
      const out = part.output as Partial<CartData> & { products?: Product[] }
      for (const p of out.products ?? []) {
        for (const v of p.variants) lookup.set(v.variantId, { title: p.title, size: v.title, image: p.image })
      }
      if (CART_TOOLS.includes(name) && out.lines) cart = out as CartData
      if (name === "purchase" && (part.output as { status?: string }).status === "completed") readyIndex = -1
      if ((name === "planCheckout" || name === "setShippingAddress") && out.readyToPay) readyIndex = mi
      if (name === "planCheckout" || name === "setShippingAddress") {
        address = out.buyer?.address ?? (part.input as { address?: Address } | undefined)?.address ?? address
      }
      if (name === "planCheckout") email = out.buyer?.email ?? (part.input as { buyerEmail?: string } | undefined)?.buyerEmail ?? email
    }
  }
  return { email, address, lookup, cart, readyIndex }
}

function ToolResult({
  part,
  thread,
  onSend,
  disabled,
  compact,
}: {
  part: ToolPart
  thread: Thread
  onSend: Send
  disabled: boolean
  compact?: boolean
}) {
  const output = part.output as
    | (Partial<CartData> & { products?: Product[]; status?: string; needsDetails?: boolean; pos?: boolean })
    | undefined
  if (isRefusal(output)) return <RefusalCard refusal={output} />
  const name = toolName(part)
  if (name === "planCheckout" && output?.needsDetails) {
    return <CheckoutDetails signIn onSend={onSend} disabled={disabled} />
  }
  if (name === "searchCatalog" && output?.products?.length) {
    return <ProductGrid products={output.products} onSend={onSend} disabled={disabled} compact={compact} />
  }
  if (name === "getProduct" && output?.products?.[0]) {
    return <ProductDetail product={output.products[0]} onSend={onSend} disabled={disabled} />
  }
  if (CART_TOOLS.includes(name) && output?.lines) {
    return <CartCard cart={output as CartData} lookup={thread.lookup} onSend={onSend} disabled={disabled} />
  }
  if ((name === "planCheckout" || name === "setShippingAddress") && output?.lines && !output.pos) {
    return (
      <ContactShipping
        email={output.buyer?.email ?? thread.email}
        name={output.buyer?.name}
        address={output.buyer?.address ?? (part.input as { address?: Address } | undefined)?.address}
        cart={output as CartData}
        onSend={onSend}
        disabled={disabled}
      />
    )
  }
  if (name === "purchase" && output?.status === "completed") {
    return (
      <OrderConfirmed
        purchase={output as unknown as PurchaseCompleted}
        lookup={thread.lookup}
        onSend={onSend}
        disabled={disabled}
      />
    )
  }
  if (name === "startReturn" || name === "confirmReturn") {
    const result = output as unknown as Partial<ReturnResult> | undefined
    if (result?.return) return <ReturnConfirmed result={result as ReturnResult & { return: NonNullable<ReturnResult["return"]> }} />
    if (result?.quote && "returnable" in result.quote) {
      return <ReturnChoice choice={result.quote as ReturnChoiceData} onSend={onSend} disabled={disabled} />
    }
    if (result?.quote) return <ReturnQuote quote={result.quote as ReturnQuoteData} onSend={onSend} disabled={disabled} />
  }
  if (name === "getOrder" && (output as Partial<OrderData> | undefined)?.orderId) {
    return <OrderStatus order={output as unknown as OrderData} onSend={onSend} disabled={disabled} />
  }
  return null
}

const lastTool = (parts: ToolPart[]) => {
  const tools = parts.filter(
    (p) =>
      p.type.startsWith("tool-") &&
      p.state === "output-available" &&
      (toolName(p) !== "purchase" || (p.output as { status?: string } | undefined)?.status === "completed")
  )
  return tools.length ? toolName(tools[tools.length - 1]) : undefined
}

type Assistant = {
  messages: ReturnType<typeof useChat>["messages"]
  busy: boolean
  send: Send
  state?: State
  thread: Thread
  /** Completed host-side purchases, each placed after the message that asked for payment. */
  paid: Array<Paid & { afterIndex: number }>
  onOutcome: (outcome: { paid: Paid } | { text: string }) => void
  /** The product page the shopper is on; sent with every request as `pageProduct`. */
  setPageProduct: (product: PageProduct | undefined) => void
  /** First name (or email) of the signed-in store customer. */
  signedInAs?: string
}

export type PageProduct = { handle: string; title: string }

const AssistantContext = createContext<Assistant | null>(null)

export const useAssistant = () => {
  const ctx = useContext(AssistantContext)
  if (!ctx) throw new Error("AssistantChat and CartRail must sit inside AssistantProvider")
  return ctx
}

/** Owns the conversation so the thread and the cart rail read the same state. */
export function AssistantProvider({ children }: { children: React.ReactNode }) {
  const { countryCode } = useParams<{ countryCode: string }>()
  const pageProduct = useRef<PageProduct | undefined>(undefined)
  const setPageProduct = useCallback((product: PageProduct | undefined) => {
    pageProduct.current = product
  }, [])
  const transport = useMemo(
    () => new DefaultChatTransport({ api: "/api/assistant", body: { countryCode } }),
    [countryCode]
  )
  const [state, setState] = useState<State>()
  const pathname = usePathname()
  const [signedInAs, setSignedInAs] = useState<string>()

  useEffect(() => {
    fetch("/api/assistant/me")
      .then((r) => r.json())
      .then((me: { firstName?: string } | null) => setSignedInAs(me?.firstName))
      .catch(() => setSignedInAs(undefined))
  }, [pathname])

  const refresh = useCallback(async () => {
    try {
      setState(await (await fetch("/api/assistant/purchase-ready")).json())
    } catch {
      /* the card just stays hidden */
    }
  }, [])

  const { messages, sendMessage, status } = useChat({ transport, onFinish: refresh })
  const busy = status === "submitted" || status === "streaming"
  const send: Send = useCallback(
    (text) => sendMessage({ text }, { body: { pageProduct: pageProduct.current } }),
    [sendMessage]
  )
  const thread = useMemo(() => readThread(messages), [messages])
  const [paid, setPaid] = useState<Assistant["paid"]>([])

  const onOutcome = useCallback<Assistant["onOutcome"]>(
    (outcome) => {
      refresh()
      if ("text" in outcome) return send(outcome.text)
      setPaid((p) => [...p, { ...outcome.paid, afterIndex: messages.length - 1 }])
      send(`I paid. Order ${orderNumber(outcome.paid.purchase.displayId, outcome.paid.purchase.orderId)} (${outcome.paid.purchase.total}).`)
    },
    [messages.length, refresh, send]
  )

  return (
    <AssistantContext.Provider value={{ messages, busy, send, state, thread, paid, onOutcome, setPageProduct, signedInAs }}>
      {children}
    </AssistantContext.Provider>
  )
}

export function SignedInAs() {
  const { signedInAs } = useAssistant()
  return signedInAs ? <span className="text-xs text-brand-ink2">Signed in as {signedInAs}</span> : null
}

export function CartRail() {
  const { thread, state, busy, send } = useAssistant()
  const spentMinor = Math.round((state?.orders ?? []).reduce((n, o) => n + o.total, 0) * 100)
  const capMinor = state?.cap ? Math.round(state.cap.amount * 100) : undefined
  return (
    <CartRailView
      cart={thread.cart}
      lookup={thread.lookup}
      spentMinor={spentMinor}
      capMinor={capMinor}
      onSend={send}
      disabled={busy}
    />
  )
}

export function AssistantChat({ compact = false }: { compact?: boolean }) {
  const { agentName } = useBrand()
  const { messages, busy, send, state, thread, paid, onOutcome } = useAssistant()
  const [input, setInput] = useState("")
  const lastPaidAt = paid.length ? paid[paid.length - 1].afterIndex : -1
  const showCheckout =
    state?.canPurchase && state.pending && !state.hasConsent && thread.readyIndex > lastPaidAt
  const end = useRef<HTMLDivElement>(null)
  const inputEl = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (compact) end.current?.scrollIntoView({ block: "end" })
  }, [compact, messages, busy])

  useEffect(() => {
    const el = inputEl.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${el.scrollHeight}px`
  }, [input])

  return (
    <div className={compact ? "flex h-full min-h-0 flex-col" : "flex min-h-[70vh] flex-col"}>
      <div className={compact ? "flex-1 space-y-3 overflow-y-auto px-4 py-3" : "mb-6 flex-1 space-y-3"}>
        {messages.map((m, mi) => (
          <div key={m.id} className="space-y-2">
            {m.parts.map((part, i) => {
              if (part.type === "text") {
                return m.role === "user" ? (
                  <div key={i} className="flex justify-end">
                    <div className="w-fit max-w-[85%] whitespace-pre-wrap rounded-[14px_14px_4px_14px] bg-brand-ink px-3 py-2 text-sm text-white">
                      {isDetailsMessage(part.text) ? "Checkout details sent" : part.text}
                    </div>
                  </div>
                ) : (
                  <Markdown key={i} text={part.text} />
                )
              }
              const tool = part as ToolPart
              if (!tool.type.startsWith("tool-")) return null
              if (tool.state === "output-error") return null
              const done = tool.state === "output-available"
              return (
                <div key={i} className="space-y-2">
                  {(m.parts[i - 1] as ToolPart | undefined)?.type !== tool.type && (
                    <StepChip
                      tool={toolName(tool)}
                      running={!done}
                      status={(tool.output as { status?: string } | undefined)?.status}
                    />
                  )}
                  {done && <ToolResult part={tool} thread={thread} onSend={send} disabled={busy} compact={compact} />}
                </div>
              )
            })}
            {paid
              .filter((p) => p.afterIndex === mi)
              .map((p) => (
                <div key={p.purchase.orderId} className="space-y-2">
                  <PaidRow total={p.purchase.total} />
                  <OrderConfirmed
                    purchase={p.purchase}
                    card={p.card}
                    lookup={thread.lookup}
                    onSend={send}
                    disabled={busy}
                  />
                </div>
              ))}
            {showCheckout && mi === messages.length - 1 && (
              <PaymentCard
                total={state!.pending!.total}
                currency={state!.pending!.currency}
                capMinor={state?.cap ? Math.round(state.cap.amount * 100) : undefined}
                knownEmail={thread.email}
                country={thread.address?.address_country}
                postalCode={thread.address?.postal_code}
                manual={state?.payment === "manual"}
                onOutcome={onOutcome}
              />
            )}
            {mi === messages.length - 1 && m.role === "assistant" && !busy && (
              <Suggestions lastTool={
                  lastTool(m.parts as ToolPart[]) ??
                  (paid.length > 0 && mi > paid[paid.length - 1].afterIndex ? "purchase" : undefined)
                } onSend={send} disabled={busy} />
            )}
          </div>
        ))}
        {busy && <div className="text-sm text-brand-ink2">Working…</div>}
        <div ref={end} />
      </div>

      <form
        className={compact ? "flex items-end gap-2 border-t border-brand-line bg-white px-4 py-3" : "sticky bottom-0 flex items-end gap-2 bg-white py-3"}
        onSubmit={(e) => {
          e.preventDefault()
          if (!input.trim() || busy) return
          send(input)
          setInput("")
        }}
      >
        <textarea
          ref={inputEl}
          rows={1}
          className="max-h-32 min-w-0 flex-1 resize-none rounded-[20px] border border-brand-line bg-brand-soft px-4 py-2 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent"
          name="assistant-message"
          inputMode="text"
          autoComplete="off"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              e.currentTarget.form?.requestSubmit()
            }
          }}
          placeholder={`Ask ${agentName} anything…`}
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-brand-ink px-5 py-2 text-sm font-semibold text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-accent focus-visible:ring-offset-2 disabled:opacity-50"
        >
          Send
        </button>
      </form>
    </div>
  )
}
