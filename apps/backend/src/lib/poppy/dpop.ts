import { decodeJwt, freshJti, jwkThumbprint, JwtError, sha256b64url, verifyEs256 } from "./jwt"
import type { Jwk } from "./jwt"
import { PUBLIC_ORIGIN } from "../better-auth"

const WINDOW_SECONDS = 90

/**
 * Verifies a DPoP proof (RFC 9449) and returns the key thumbprint. `htu` is
 * built from PUBLIC_ORIGIN, never from the Host header: the backend sits
 * behind the storefront proxy and sees another host (R3). At the token
 * endpoint `accessToken` is undefined and the proof must not carry `ath`.
 */
export function verifyDpopProof(
  proof: string | undefined,
  method: string,
  originalUrl: string,
  accessToken?: string
): string {
  if (!proof) throw new JwtError("missing DPoP header")
  if (proof.includes(",")) throw new JwtError("more than one DPoP proof")
  const jwt = decodeJwt(proof)
  if (jwt.header.typ !== "dpop+jwt") throw new JwtError("typ is not dpop+jwt")
  if (jwt.header.alg !== "ES256") throw new JwtError("alg must be ES256")
  const jwk = jwt.header.jwk as Jwk | undefined
  if (!jwk || jwk.kty !== "EC" || "d" in jwk) throw new JwtError("jwk must be a public EC key")
  if (!verifyEs256(jwt, jwk)) throw new JwtError("bad signature")
  const { claims } = jwt
  const htu = `${PUBLIC_ORIGIN}${originalUrl.split("?")[0]}`
  if (claims.htm !== method) throw new JwtError(`htm ${String(claims.htm)} != ${method}`)
  if (claims.htu !== htu) throw new JwtError(`htu ${String(claims.htu)} != ${htu}`)
  const now = Math.floor(Date.now() / 1000)
  if (typeof claims.iat !== "number" || Math.abs(now - claims.iat) > WINDOW_SECONDS) {
    throw new JwtError("iat outside the acceptance window")
  }
  if (!freshJti("dpop", claims.jti)) throw new JwtError("jti reused")
  if (accessToken === undefined) {
    if ("ath" in claims) throw new JwtError("ath on a token request")
  } else if (claims.ath !== sha256b64url(accessToken)) {
    throw new JwtError("ath does not match the token")
  }
  return jwkThumbprint(jwk)
}
