import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { getAuth, OAUTH_SCOPES, PUBLIC_ORIGIN } from "../../../../lib/better-auth"

// RFC 8414 metadata for issuer `${PUBLIC_ORIGIN}/oauth`: Better Auth's document
// merged with the Poppy fields. token and revocation endpoints are served by our
// Poppy facade (T4.3a) at /oauth/token and /oauth/revoke.
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  const auth = await getAuth()
  const base = await auth.api.getOAuthServerConfig()
  const issuer = `${PUBLIC_ORIGIN}/oauth`
  const host = new URL(PUBLIC_ORIGIN).host

  res.setHeader("Cache-Control", "max-age=300")
  res.json({
    ...base,
    issuer,
    authorization_endpoint: `${issuer}/oauth2/authorize`,
    token_endpoint: `${issuer}/token`,
    revocation_endpoint: `${issuer}/revoke`,
    jwks_uri: `${issuer}/jwks`,
    scopes_supported: OAUTH_SCOPES.filter((s) => s !== "openid"),
    grant_types_supported: [
      "authorization_code",
      "refresh_token",
      "urn:ietf:params:oauth:grant-type:jwt-bearer",
    ],
    token_endpoint_auth_methods_supported: ["private_key_jwt"],
    token_endpoint_auth_signing_alg_values_supported: ["ES256", "RS256"],
    dpop_signing_alg_values_supported: ["ES256"],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    poppy_domains: Array.from(new Set([host, "localhost"])),
  })
}
