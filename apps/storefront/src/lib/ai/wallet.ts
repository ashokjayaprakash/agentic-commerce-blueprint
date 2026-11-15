import "server-only"

import crypto from "crypto"
import { cookies } from "next/headers"

/**
 * Server-side agent wallet, keyed by an opaque HttpOnly session cookie.
 *
 * Why not an encrypted cookie vault: tools run while the response is already
 * streaming, where cookies can no longer be set. State lives in process memory
 * instead (v1, single instance); swap `store` for Redis before multi-instance
 * deploys. Nothing here is ever returned to the model: carts and checkouts
 * are referred to by id only, and secrets/payment ids stay in this file's
 * callers (tools.ts).
 */
const SESSION_COOKIE = "_agent_sid"
const TTL_MS = 24 * 60 * 60 * 1000
const MAX_PROVENANCE = 500

export type KnownVariant = { title: string; priceMinor: number; categories: string[] }

export type PendingCheckout = {
  sessionId: string
  secret: string
  quotedTotalMinor: number
  currency: string
  attempts: number
}

/** The signed-in store customer, refreshed from the auth cookie on every chat request. */
export type SessionCustomer = {
  email: string
  firstName: string
  lastName: string
  address?: {
    first_name: string
    last_name: string
    street_address: string
    address_locality: string
    postal_code: string
    address_country: string
  }
}

export type Session = {
  touched: number
  customer?: SessionCustomer
  /** Variants returned by catalog tools (provenance gate for cart writes). */
  provenance: Map<string, KnownVariant>
  carts: Map<string, string> // cart id → UCP-Session-Secret
  /** Buyer email from planCheckout; the key to their consent and receipts in the backend. */
  buyerEmail?: string
  pending?: PendingCheckout
  /** Order id → checkout session secret (the only way to read an order back). Consent and receipts live in the backend. */
  orderSecrets: Map<string, string>
}

const g = globalThis as unknown as { __agentSessions?: Map<string, Session> }
const store = (g.__agentSessions ??= new Map<string, Session>())

const prune = () => {
  const now = Date.now()
  store.forEach((s, id) => {
    if (now - s.touched > TTL_MS) store.delete(id)
  })
}

/** Route handlers only (before streaming starts): reads or creates the session cookie. */
export const sessionFromRequest = async (): Promise<{ sid: string; session: Session }> => {
  const jar = await cookies()
  let sid = jar.get(SESSION_COOKIE)?.value
  if (!sid || !/^[a-f0-9]{48}$/.test(sid)) {
    sid = crypto.randomBytes(24).toString("hex")
    jar.set(SESSION_COOKIE, sid, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: TTL_MS / 1000,
      path: "/",
    })
  }
  prune()
  let session = store.get(sid)
  if (!session) {
    session = { touched: Date.now(), provenance: new Map(), carts: new Map(), orderSecrets: new Map() }
    store.set(sid, session)
  }
  session.touched = Date.now()
  return { sid, session }
}

export const rememberVariant = (session: Session, id: string, variant: KnownVariant) => {
  if (session.provenance.size < MAX_PROVENANCE) session.provenance.set(id, variant)
}
