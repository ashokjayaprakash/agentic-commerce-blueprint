import { createHash } from "crypto"
import { getAuth, OAUTH_BASE_PATH, PUBLIC_ORIGIN } from "../better-auth"
import type { PoppyClient } from "./clients"
import { decodeJwt, JwtError } from "./jwt"

/** Scopes only Better Auth needs (user id in an id_token, refresh token): never shown to Poppy clients. */
const INTERNAL_SCOPES = ["openid", "offline_access"]

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("base64url")
}

export function poppyScope(scope: unknown): string {
  return String(scope ?? "")
    .split(" ")
    .filter((s) => s && !INTERNAL_SCOPES.includes(s))
    .join(" ")
}

/**
 * AS-8: registers (or refreshes) a Poppy client as a Better Auth public PKCE
 * client, so BA's authorize endpoint accepts its request. The facade has
 * already verified the client's metadata; BA never sees its keys.
 */
export async function registerPublicClient(client: PoppyClient): Promise<void> {
  const { adapter } = await (await getAuth()).$context
  const where = [{ field: "clientId", value: client.clientId }]
  const existing = await adapter.findOne<{ id: string }>({ model: "oauthClient", where })
  const data = {
    name: client.name,
    redirectUris: client.redirectUris,
    tokenEndpointAuthMethod: "none",
    requirePKCE: true,
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    updatedAt: new Date(),
  }
  if (existing) {
    await adapter.update({ model: "oauthClient", where, update: data })
  } else {
    await adapter.create({
      model: "oauthClient",
      data: { clientId: client.clientId, createdAt: new Date(), ...data },
    })
  }
}

/** Adds the scopes BA needs to an authorize query (R4): openid for the user id, offline_access for the refresh token. */
export function withInternalScopes(search: string): string {
  const params = new URLSearchParams(search)
  const scopes = new Set((params.get("scope") ?? "").split(" ").filter(Boolean))
  INTERNAL_SCOPES.forEach((s) => scopes.add(s))
  params.set("scope", [...scopes].join(" "))
  return params.toString()
}

export type BaTokens = {
  refreshToken: string
  scope: string
  userId: string
  email: string
  name: string
}

/** Calls a Better Auth OAuth endpoint in-process as the public client (no client assertion, no DPoP). */
export async function callBetterAuth(
  endpoint: string,
  form: URLSearchParams
): Promise<{ status: number; body: Record<string, unknown> }> {
  const auth = await getAuth()
  const response = await auth.handler(
    new Request(`${PUBLIC_ORIGIN}${OAUTH_BASE_PATH}${endpoint}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: form.toString(),
    })
  )
  const text = await response.text()
  return { status: response.status, body: text ? (JSON.parse(text) as Record<string, unknown>) : {} }
}

/** Reads the BA user out of a token response's id_token (we just received it from BA in-process). */
export async function readUser(body: Record<string, unknown>): Promise<BaTokens> {
  const idToken = body.id_token
  if (typeof idToken !== "string" || typeof body.refresh_token !== "string") {
    throw new JwtError("Better Auth returned no id_token or refresh_token")
  }
  const sub = decodeJwt(idToken).claims.sub
  const { internalAdapter } = await (await getAuth()).$context
  const user = typeof sub === "string" ? await internalAdapter.findUserById(sub) : null
  if (!user) throw new JwtError("unknown user")
  return {
    refreshToken: body.refresh_token,
    scope: poppyScope(body.scope),
    userId: user.id,
    email: user.email.toLowerCase(),
    name: user.name,
  }
}
