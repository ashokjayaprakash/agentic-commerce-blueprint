"use client"

import { useBrand } from "@modules/assistant/brand"
import { useEffect, useState } from "react"

// AS-6: Better Auth sends the browser here with the signed authorize query.
// Sign in (or sign up), then BA answers with the URL that continues the flow.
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

export default function OAuthSignIn() {
  const [mode, setMode] = useState<"sign-in" | "sign-up">("sign-in")
  const [agent, setAgent] = useState<string>("An agent")
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const query = window.location.search.slice(1)
    const clientId = new URLSearchParams(query).get("client_id")
    if (!clientId) return
    fetch("/oauth/oauth2/public-client-prelogin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: clientId, oauth_query: query }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((c) => c?.client_name && setAgent(c.client_name))
      .catch(() => undefined)
  }, [])

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError(undefined)
    const form = new FormData(event.currentTarget)
    const email = String(form.get("email"))
    const password = String(form.get("password"))
    const response = await fetch(`/oauth/${mode}/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({
        email,
        password,
        ...(mode === "sign-up"
          ? { name: String(form.get("name") || email) }
          : {}),
        oauth_query: window.location.search.slice(1),
      }),
    })
    const data = await response.json().catch(() => ({}))
    if (response.ok && typeof data.url === "string") {
      window.location.href = data.url
      return
    }
    setError(data.message ?? "Could not sign you in")
    setBusy(false)
  }

  const input =
    "w-full rounded-xl border border-brand-line bg-brand-soft px-3 py-2 text-sm text-brand-ink outline-none focus:border-brand-accent"
  return (
    <div className="flex min-h-screen items-center justify-center bg-white px-6 font-sans">
      <div className="flex w-full max-w-sm flex-col gap-y-6 rounded-2xl border border-brand-line bg-white p-8">
        <Wordmark />
        <div>
          <h1 className="text-xl font-semibold text-brand-ink">
            {mode === "sign-in" ? "Sign in" : "Create an account"}
          </h1>
          <p className="mt-2 text-sm text-brand-ink2">
            {agent} wants to act on your behalf in this store.
          </p>
        </div>
        <form onSubmit={submit} className="flex flex-col gap-y-3">
          {mode === "sign-up" && (
            <input
              name="name"
              placeholder="Name"
              autoComplete="name"
              className={input}
            />
          )}
          <input
            name="email"
            type="email"
            required
            placeholder="Email"
            autoComplete="email"
            className={input}
          />
          <input
            name="password"
            type="password"
            required
            minLength={8}
            placeholder="Password"
            autoComplete={
              mode === "sign-in" ? "current-password" : "new-password"
            }
            className={input}
          />
          {error && <p className="text-xs text-brand-error">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="rounded-full bg-brand-ink px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
          >
            {mode === "sign-in" ? "Sign in" : "Sign up"}
          </button>
        </form>
        <button
          type="button"
          onClick={() => setMode(mode === "sign-in" ? "sign-up" : "sign-in")}
          className="text-xs text-brand-ink2 underline"
        >
          {mode === "sign-in"
            ? "No account yet? Sign up"
            : "Have an account? Sign in"}
        </button>
        <p className="text-center text-xs text-brand-ink2">
          Demo store, test accounts only.
        </p>
      </div>
    </div>
  )
}
