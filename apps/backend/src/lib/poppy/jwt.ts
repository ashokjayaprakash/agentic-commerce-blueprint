import { createHash, createPublicKey, verify } from "crypto"
import type { JsonWebKey } from "crypto"

// Node crypto only: jose is ESM-only and the backend is CommonJS.

export type Jwk = JsonWebKey & { kid?: string }
export type JwtParts = {
  header: Record<string, unknown>
  claims: Record<string, unknown>
  signingInput: string
  signature: Buffer
}

export class JwtError extends Error {}

export function b64url(buffer: Buffer): string {
  return buffer.toString("base64url")
}

export function sha256b64url(value: string): string {
  return b64url(createHash("sha256").update(value).digest())
}

export function decodeJwt(token: string): JwtParts {
  const parts = token.split(".")
  if (parts.length !== 3) throw new JwtError("not a JWT")
  try {
    return {
      header: JSON.parse(Buffer.from(parts[0], "base64url").toString()),
      claims: JSON.parse(Buffer.from(parts[1], "base64url").toString()),
      signingInput: `${parts[0]}.${parts[1]}`,
      signature: Buffer.from(parts[2], "base64url"),
    }
  } catch {
    throw new JwtError("not a JWT")
  }
}

/** ES256 signature check against a public EC P-256 JWK. */
export function verifyEs256(jwt: JwtParts, jwk: Jwk): boolean {
  try {
    const key = createPublicKey({ key: { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y }, format: "jwk" })
    return verify(
      "sha256",
      Buffer.from(jwt.signingInput),
      { key, dsaEncoding: "ieee-p1363" },
      jwt.signature
    )
  } catch {
    return false
  }
}

/** RFC 7638 thumbprint of an EC key. */
export function jwkThumbprint(jwk: Jwk): string {
  return sha256b64url(
    JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y })
  )
}

// Single-use identifiers (jti), held in memory until their window passes.
const seen = new Map<string, number>()

/** True the first time a jti is offered in a namespace. */
export function freshJti(namespace: string, jti: unknown, ttlSeconds = 600): boolean {
  if (typeof jti !== "string" || !jti) return false
  const now = Date.now()
  for (const [key, expires] of seen) {
    if (expires <= now) seen.delete(key)
  }
  const key = `${namespace}:${jti}`
  if (seen.has(key)) return false
  seen.set(key, now + ttlSeconds * 1000)
  return true
}
