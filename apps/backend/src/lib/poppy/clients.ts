import { decodeJwt, freshJti, JwtError, verifyEs256 } from "./jwt"
import type { Jwk } from "./jwt"
import { PUBLIC_ORIGIN } from "../better-auth"

export const ISSUER = `${PUBLIC_ORIGIN}/oauth`

export type PoppyClient = {
  clientId: string
  name: string
  redirectUris: string[]
  jwks: Jwk[]
  supportsOperations: boolean
}

const CACHE_MS = 5 * 60 * 1000
const cache = new Map<string, { client: PoppyClient; at: number }>()

function isLoopback(url: URL): boolean {
  return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)
}

async function fetchJson(url: string): Promise<Record<string, unknown>> {
  // No redirects, and plain http only on loopback (R2: PDA's local client_id).
  const response = await fetch(url, { redirect: "manual", headers: { accept: "application/json" } })
  if (response.status !== 200) throw new JwtError(`${url} answered ${response.status}`)
  return (await response.json()) as Record<string, unknown>
}

/** Fetches and validates the client metadata document behind a `client_id` URL. */
export async function loadClient(clientId: string, fresh = false): Promise<PoppyClient> {
  const cached = cache.get(clientId)
  if (!fresh && cached && Date.now() - cached.at < CACHE_MS) return cached.client

  let url: URL
  try {
    url = new URL(clientId)
  } catch {
    throw new JwtError("client_id is not a URL")
  }
  if (url.protocol !== "https:" && !isLoopback(url)) throw new JwtError("client_id must be https")
  const doc = await fetchJson(clientId)
  if (doc.client_id !== clientId) throw new JwtError("client_id does not match its document")
  if (doc.token_endpoint_auth_method !== "private_key_jwt") {
    throw new JwtError("token_endpoint_auth_method must be private_key_jwt")
  }
  const sameHost = (value: unknown) => typeof value === "string" && new URL(value).host === url.host
  if (!sameHost(doc.jwks_uri)) throw new JwtError("jwks_uri must be on the client_id host")
  const redirectUris = Array.isArray(doc.redirect_uris) ? (doc.redirect_uris as unknown[]) : []
  if (!redirectUris.length || !redirectUris.every(sameHost)) {
    throw new JwtError("redirect_uris must be on the client_id host")
  }
  const jwks = await fetchJson(doc.jwks_uri as string)
  const keys = (Array.isArray(jwks.keys) ? jwks.keys : []) as Jwk[]
  const operations = (doc.extensions as { operations?: { version?: unknown } } | undefined)?.operations

  const client: PoppyClient = {
    clientId,
    name: typeof doc.client_name === "string" ? doc.client_name : clientId,
    redirectUris: redirectUris as string[],
    jwks: keys,
    supportsOperations: operations?.version === "1",
  }
  cache.set(clientId, { client, at: Date.now() })
  return client
}

/**
 * Verifies a client-signed JWT (client assertion or Session assertion):
 * ES256, signed by one of the client's keys, `aud` the issuer string, `exp`
 * within 300 s of `iat`, single-use `jti`. Returns the claims.
 */
export function verifyClientJwt(
  token: string,
  client: PoppyClient,
  namespace: string
): Record<string, unknown> {
  const jwt = decodeJwt(token)
  if (jwt.header.alg !== "ES256") throw new JwtError("alg must be ES256")
  const key =
    client.jwks.find((k) => k.kid === jwt.header.kid) ??
    (client.jwks.length === 1 && !jwt.header.kid ? client.jwks[0] : undefined)
  if (!key || !verifyEs256(jwt, key)) throw new JwtError("bad signature")
  const { claims } = jwt
  if (claims.iss !== client.clientId) throw new JwtError("iss must be the client_id")
  if (claims.aud !== ISSUER) throw new JwtError("aud must be the issuer")
  const now = Math.floor(Date.now() / 1000)
  const { iat, exp } = claims
  if (typeof iat !== "number" || typeof exp !== "number") throw new JwtError("iat and exp required")
  if (exp <= now) throw new JwtError("expired")
  if (exp - iat > 300) throw new JwtError("lifetime over 300 s")
  if (iat > now + 60) throw new JwtError("iat in the future")
  if (!freshJti(namespace, claims.jti, exp - now + 60)) throw new JwtError("jti reused")
  return claims
}
