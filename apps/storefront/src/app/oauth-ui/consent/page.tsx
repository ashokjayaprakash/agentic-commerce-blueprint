"use client"

import { useBrand } from "@modules/assistant/brand"
import { useEffect, useState } from "react"

// TRD 6.3 scope table. offline_access and openid are plumbing, not shown.
const SCOPES: Record<
  string,
  { label: string; reversible: boolean; personal: boolean }
> = {
  "catalog.read": {
    label: "Search products and check availability",
    reversible: true,
    personal: false,
  },
  "cart.write": {
    label: "Create and update your carts",
    reversible: true,
    personal: true,
  },
  "checkout.complete": {
    label: "Complete a purchase with your recorded consent",
    reversible: false,
    personal: true,
  },
  "profile.read": {
    label: "Read your name, email and default address",
    reversible: true,
    personal: true,
  },
}

type Agent = { client_id?: string; client_name?: string }

function Wordmark() {
  const { storeName } = useBrand()
  return (
    <div className="flex items-center gap-x-2.5">
      <span className="inline-block h-2.5 w-2.5 rounded-full bg-brand-accent" />
      <span className="text-[26px] font-bold leading-none text-brand-ink">
        {storeName}
      </span>
    </div>
  )
}

// AS-6: shows who is asking and for what, then posts BA's consent endpoint.
export default function OAuthConsent() {
  const [agent, setAgent] = useState<Agent>({})
  const [scopes, setScopes] = useState<string[]>([])
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    setScopes((params.get("scope") ?? "").split(" ").filter((s) => s in SCOPES))
    const clientId = params.get("client_id")
    if (!clientId) return
    fetch(
      `/oauth/oauth2/public-client?client_id=${encodeURIComponent(clientId)}`,
      {
        credentials: "same-origin",
      }
    )
      .then((r) => (r.ok ? r.json() : {}))
      .then(setAgent)
      .catch(() => undefined)
  }, [])

  async function answer(accept: boolean) {
    setBusy(true)
    setError(undefined)
    const response = await fetch("/oauth/oauth2/consent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        accept,
        oauth_query: window.location.search.slice(1),
      }),
    })
    const data = await response.json().catch(() => ({}))
    if (response.ok && typeof data.url === "string") {
      window.location.href = data.url
      return
    }
    setError(data.message ?? "Could not record your answer")
    setBusy(false)
  }

  const origin = (() => {
    try {
      return new URL(agent.client_id ?? "").origin
    } catch {
      return undefined
    }
  })()

  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 font-sans">
      <div className="flex w-full max-w-md flex-col gap-y-6 rounded-2xl border border-brand-line bg-white p-8">
        <Wordmark />
        <div>
          <h1 className="text-xl font-semibold text-brand-ink">
            Allow {agent.client_name ?? "this agent"}?
          </h1>
          {origin && <p className="mt-1 text-xs text-brand-ink2">{origin}</p>}
          <p className="mt-2 text-sm text-brand-ink2">It is asking to:</p>
        </div>
        <ul className="flex flex-col gap-y-3">
          {scopes.map((scope) => (
            <li key={scope} className="rounded-xl border border-brand-line p-3">
              <p className="text-sm text-brand-ink">{SCOPES[scope].label}</p>
              <p className="mt-1 text-xs text-brand-ink2">
                {SCOPES[scope].reversible
                  ? "Can be undone."
                  : "Cannot be undone."}{" "}
                {SCOPES[scope].personal
                  ? "Uses your personal data."
                  : "No personal data."}
              </p>
            </li>
          ))}
        </ul>
        {error && <p className="text-xs text-brand-error">{error}</p>}
        <div className="flex gap-x-3">
          <button
            type="button"
            disabled={busy}
            onClick={() => answer(true)}
            className="flex-1 rounded-full bg-brand-ink px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            Allow
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => answer(false)}
            className="flex-1 rounded-full border border-brand-line px-4 py-2 text-sm font-medium text-brand-ink disabled:opacity-50"
          >
            Deny
          </button>
        </div>
        <p className="text-center text-xs text-brand-ink2">
          Demo store, test accounts only.
        </p>
      </div>
    </div>
  )
}
