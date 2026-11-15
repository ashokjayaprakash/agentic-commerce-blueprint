import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type AgentTrustModuleService from "../../modules/agent-trust/service"
import { loadClient, verifyClientJwt } from "./clients"
import type { PoppyClient } from "./clients"
import { verifyDpopProof } from "./dpop"
import { callBetterAuth, hashToken, readUser } from "./ba-bridge"
import { findOrCreateCustomer } from "./customer"
import { decodeJwt, JwtError } from "./jwt"
import { issueSessionToken, PoppyHttpError, SESSION_TOKEN_TTL_SECONDS } from "./session"

const JWT_BEARER = "urn:ietf:params:oauth:grant-type:jwt-bearer"
const CLIENT_ASSERTION_TYPE = "urn:ietf:params:oauth:client-assertion-type:jwt-bearer"

function oauthError(status: number, error: string, description?: string, headers: Record<string, string> = {}) {
  return new PoppyHttpError(
    status,
    { error, ...(description ? { error_description: description } : {}) },
    headers
  )
}

/** Authenticates the client with private_key_jwt (client_id is the URL of its metadata). */
async function authenticateClient(form: URLSearchParams): Promise<PoppyClient> {
  const assertion = form.get("client_assertion")
  if (form.get("client_assertion_type") !== CLIENT_ASSERTION_TYPE || !assertion) {
    throw oauthError(401, "invalid_client", "private_key_jwt client authentication required")
  }
  try {
    const clientId = form.get("client_id") ?? (decodeJwt(assertion).claims.iss as string)
    let client = await loadClient(clientId)
    let claims
    try {
      claims = verifyClientJwt(assertion, client, "client-assertion")
    } catch (error) {
      // The client may have rotated its keys since the JWKS was cached: refetch once.
      if (!(error instanceof JwtError) || error.message !== "bad signature") throw error
      client = await loadClient(clientId, true)
      claims = verifyClientJwt(assertion, client, "client-assertion")
    }
    if (claims.sub !== client.clientId) throw new JwtError("sub must be the client_id")
    return client
  } catch (error) {
    if (error instanceof JwtError) throw oauthError(401, "invalid_client", error.message)
    throw oauthError(401, "invalid_client", "client metadata could not be loaded")
  }
}

function proofKey(req: MedusaRequest): string {
  try {
    return verifyDpopProof(req.headers.dpop as string | undefined, req.method, req.originalUrl)
  } catch (error) {
    if (error instanceof JwtError) {
      throw oauthError(400, "invalid_dpop_proof", error.message, { "WWW-Authenticate": 'DPoP error="invalid_dpop_proof"' })
    }
    throw error
  }
}

async function loadSession(trust: AgentTrustModuleService, client: PoppyClient, sessionId: string | null) {
  const session = sessionId ? await trust.retrievePoppySession(sessionId).catch(() => null) : null
  if (!session || session.ended || session.client_id !== client.clientId) throw oauthError(400, "invalid_session")
  return session
}

function tokenResponse(accessToken: string, sessionId: string, scope: string, signedIn: boolean, refreshToken?: string) {
  return {
    access_token: accessToken,
    token_type: "DPoP",
    expires_in: SESSION_TOKEN_TTL_SECONDS,
    scope,
    session_id: sessionId,
    signed_in: signedIn,
    ...(refreshToken ? { refresh_token: refreshToken } : {}),
  }
}

/**
 * authorization_code and refresh_token (T4.3b): the client assertion and DPoP are
 * checked here, then Better Auth is called as its public client. We answer with
 * our own Session Token and BA's refresh token as the Account Token.
 */
async function signInGrant(req: MedusaRequest, form: URLSearchParams, client: PoppyClient) {
  const jkt = proofKey(req)
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  const session = await loadSession(trust, client, form.get("session_id"))

  const forward = new URLSearchParams()
  for (const [name, value] of form) {
    if (!name.startsWith("client_assertion") && name !== "session_id") forward.set(name, value)
  }
  forward.set("client_id", client.clientId)
  // Better Auth would narrow the rotated Account Token to a requested scope too, losing
  // offline_access; so it refreshes the full grant and only our Session Token is narrowed.
  const narrowed = form.get("grant_type") === "refresh_token" ? form.get("scope") : null
  if (narrowed) forward.delete("scope")
  const ba = await callBetterAuth("/oauth2/token", forward)
  if (ba.status !== 200) {
    const error = typeof ba.body.error === "string" ? ba.body.error : "invalid_grant"
    const status = error === "invalid_client" ? 401 : 400
    throw oauthError(status, error, String(ba.body.error_description ?? ""))
  }
  let account
  try {
    account = await readUser(ba.body)
  } catch (error) {
    if (error instanceof JwtError) throw oauthError(400, "invalid_grant", error.message)
    throw error
  }
  // One account per Session, for good (R5).
  if (session.account_email && session.account_email !== account.email) {
    throw oauthError(400, "account_mismatch")
  }
  const customerId = await findOrCreateCustomer(req.scope, account.email, account.name)
  await trust.updatePoppySessions({
    id: session.id,
    account_email: account.email,
    customer_id: customerId,
    scope: account.scope,
    refresh_hash: hashToken(account.refreshToken),
  })
  const granted = account.scope.split(" ")
  if (narrowed && !narrowed.split(" ").every((s) => granted.includes(s))) throw oauthError(400, "invalid_scope")
  const scope = narrowed ?? account.scope
  const accessToken = await issueSessionToken(trust, session.id, jkt, scope)
  return tokenResponse(accessToken, session.id, scope, true, account.refreshToken)
}

/** POST /oauth/token (AS-8): the Poppy token endpoint. */
export async function tokenEndpoint(req: MedusaRequest, form: URLSearchParams): Promise<Record<string, unknown>> {
  const grantType = form.get("grant_type")
  if (grantType !== JWT_BEARER && grantType !== "authorization_code" && grantType !== "refresh_token") {
    throw oauthError(400, "unsupported_grant_type")
  }
  const client = await authenticateClient(form)
  if (grantType !== JWT_BEARER) return signInGrant(req, form, client)

  const jkt = proofKey(req)

  const assertion = form.get("assertion")
  if (!assertion) throw oauthError(400, "invalid_request", "assertion required")
  let userId: string
  try {
    const claims = verifyClientJwt(assertion, client, "session-assertion")
    if (typeof claims.sub !== "string" || !claims.sub) throw new JwtError("sub required")
    userId = claims.sub
  } catch (error) {
    if (error instanceof JwtError) throw oauthError(400, "invalid_grant", error.message)
    throw error
  }

  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  const sessionId = form.get("session_id")
  let session
  if (sessionId) {
    session = await trust.retrievePoppySession(sessionId).catch(() => null)
    if (!session || session.ended || session.client_id !== client.clientId || session.user_id !== userId) {
      throw oauthError(400, "invalid_session")
    }
  } else {
    session = await trust.createPoppySessions({ client_id: client.clientId, user_id: userId })
  }

  // A signed-out Session has no scope; a signed-in one keeps its sign-in scope.
  const signedIn = !!session.account_email
  const scope = signedIn ? session.scope : ""
  const accessToken = await issueSessionToken(trust, session.id, jkt, scope)
  return tokenResponse(accessToken, session.id, scope, signedIn)
}

/** POST /oauth/revoke (AS-7): revokes the Account Token in Better Auth and signs out the Sessions that came from it. */
export async function revokeEndpoint(req: MedusaRequest, form: URLSearchParams): Promise<Record<string, unknown>> {
  const client = await authenticateClient(form)
  const token = form.get("token")
  if (!token) return {}
  const forward = new URLSearchParams({ token, client_id: client.clientId })
  const hint = form.get("token_type_hint")
  if (hint) forward.set("token_type_hint", hint)
  await callBetterAuth("/oauth2/revoke", forward).catch(() => undefined)

  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  const origin = await trust.listPoppySessions({ client_id: client.clientId, refresh_hash: hashToken(token) })
  const accounts = new Set(origin.map((s) => s.account_email))
  const signedIn = await trust.listPoppySessions({ client_id: client.clientId })
  for (const session of signedIn) {
    if (session.account_email && accounts.has(session.account_email)) {
      await trust.updatePoppySessions({ id: session.id, account_email: null, scope: "", refresh_hash: null })
    }
  }
  return {}
}

export function respondError(res: MedusaResponse, error: PoppyHttpError) {
  for (const [name, value] of Object.entries(error.headers)) res.setHeader(name, value)
  res.setHeader("Cache-Control", "no-store")
  res.status(error.status).json(error.body)
}
