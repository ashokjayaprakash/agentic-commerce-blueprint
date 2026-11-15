"use client"

import Link from "next/link"
import { useParams, usePathname } from "next/navigation"
import { useEffect, useRef, useState } from "react"

import type { OpenAssistant } from "../open"
import { AssistantChat, useAssistant, type PageProduct } from "./chat"

function Panel() {
  const { countryCode } = useParams<{ countryCode: string }>()
  const pathname = usePathname()
  const { send, setPageProduct, signedInAs } = useAssistant()
  const [open, setOpen] = useState(false)
  const [product, setProduct] = useState<PageProduct>()
  const closeRef = useRef<HTMLButtonElement>(null)
  const returnTo = useRef<HTMLElement | null>(null)

  // The full page is the assistant already, so the panel stays shut there.
  const onFullPage = pathname.endsWith("/assistant")
  const visible = open && !onFullPage

  useEffect(() => {
    const onOpen = (e: Event) => {
      const { prompt, product } = (e as CustomEvent<OpenAssistant>).detail ?? {}
      returnTo.current = document.activeElement as HTMLElement | null
      setProduct(product)
      setPageProduct(product)
      setOpen(true)
      if (prompt) send(prompt)
    }
    window.addEventListener("mira:assistant", onOpen)
    return () => window.removeEventListener("mira:assistant", onOpen)
  }, [send, setPageProduct])

  const close = () => setOpen(false)

  useEffect(() => {
    if (!visible) return
    closeRef.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false)
    window.addEventListener("keydown", onKey)
    const back = returnTo.current
    return () => {
      window.removeEventListener("keydown", onKey)
      back?.focus()
    }
  }, [visible])

  return (
    <div
      role="dialog"
      aria-label="Mira assistant"
      aria-hidden={!visible}
      className={`fixed inset-y-0 right-0 z-50 flex w-full flex-col border-l border-mira-line bg-white shadow-[-8px_0_24px_rgba(17,17,16,0.08)] transition-transform duration-200 sm:w-[380px] ${
        visible ? "translate-x-0" : "invisible translate-x-full"
      }`}
    >
      <header className="flex items-center gap-3 border-b border-mira-line px-4 py-3">
        <h2 className="flex-1 text-sm font-bold text-mira-ink">
          <span className="text-mira-accent">✦</span> Mira assistant
          {signedInAs && <span className="block text-[11px] font-normal text-mira-ink2">Signed in as {signedInAs}</span>}
        </h2>
        <Link
          href={`/${countryCode}/assistant`}
          onClick={close}
          className="rounded-full text-xs font-semibold text-mira-accent focus:outline-none focus-visible:ring-2 focus-visible:ring-mira-accent"
        >
          Full screen
        </Link>
        <button
          ref={closeRef}
          type="button"
          aria-label="Close assistant"
          onClick={close}
          className="rounded-full px-2 text-mira-ink2 focus:outline-none focus-visible:ring-2 focus-visible:ring-mira-accent"
        >
          ✕
        </button>
      </header>
      {product && (
        <div className="px-4 pt-3">
          <span className="inline-block rounded-full bg-mira-accentSoft px-3 py-1 text-xs font-semibold text-mira-accent">
            Looking at: {product.title}
          </span>
        </div>
      )}
      <div className="min-h-0 flex-1">
        {!onFullPage && <AssistantChat compact />}
      </div>
      <p className="px-4 pb-3 text-[11px] text-mira-ink2">
        Answers can be wrong. Check the product details before you buy.
      </p>
    </div>
  )
}

/** Reads the conversation from the AssistantProvider in the main layout. */
export default function AssistantPanel() {
  return <Panel />
}
