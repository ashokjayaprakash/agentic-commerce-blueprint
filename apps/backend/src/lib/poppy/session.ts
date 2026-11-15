import { randomBytes } from "crypto"
import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import type AgentTrustModuleService from "../../modules/agent-trust/service"
import { verifyDpopProof } from "./dpop"
import { JwtError, sha256b64url } from "./jwt"

export const SESSION_TOKEN_TTL_SECONDS = 3600

/** An HTTP error in Poppy's wire format (OAuth JSON, plus WWW-Authenticate at resources). */
export class PoppyHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: Record<string, unknown>,
    readonly headers: Record<string, string> = {}
  ) {
    super(String(body.error))
  }
}

export function resourceError(
  status: number,
  error: string,
  extra: { scope?: string } = {}
): PoppyHttpError {
  const challenge = `DPoP error="${error}"${extra.scope ? `, scope="${extra.scope}"` : ""}`
  return new PoppyHttpError(
    status,
    { error, ...(extra.scope ? { scope: extra.scope } : {}) },
    { "WWW-Authenticate": challenge }
  )
}

export type SessionContext = {
  sessionId: string
  clientId: string
  userId: string
  signedIn: boolean
  account: string | null
  scope: string[]
}

function trustService(req: MedusaRequest): AgentTrustModuleService {
  return req.scope.resolve<AgentTrustModuleService>("agentTrust")
}

/** Creates a Session Token bound to a DPoP key; the token itself is never stored. */
export async function issueSessionToken(
  trust: AgentTrustModuleService,
  sessionId: string,
  jkt: string,
  scope: string
): Promise<string> {
  const token = `at_${randomBytes(24).toString("base64url")}`
  await trust.createPoppyTokens({
    token_hash: sha256b64url(token),
    session_id: sessionId,
    jkt,
    scope,
    expires_at: new Date(Date.now() + SESSION_TOKEN_TTL_SECONDS * 1000),
  })
  return token
}

/**
 * Authenticates a Poppy API call: `Authorization: DPoP <token>` plus a DPoP
 * proof with `ath`. Pass `scopes` for calls that need a signed-in Session.
 * Throws PoppyHttpError (use withPoppy to turn it into a response).
 * Key mismatch and expiry are `invalid_token` (R12).
 */
export async function requireSession(
  req: MedusaRequest,
  options: { scopes?: string[] } = {}
): Promise<SessionContext> {
  const authorization = req.headers.authorization ?? ""
  const match = /^DPoP\s+(\S+)$/i.exec(authorization)
  if (!match) throw resourceError(401, "invalid_token")
  const token = match[1]

  let jkt: string
  try {
    jkt = verifyDpopProof(
      req.headers.dpop as string | undefined,
      req.method,
      req.originalUrl,
      token
    )
  } catch (error) {
    if (error instanceof JwtError) throw resourceError(401, "invalid_dpop_proof")
    throw error
  }

  const trust = trustService(req)
  const [row] = await trust.listPoppyTokens({ token_hash: sha256b64url(token) })
  if (!row || row.jkt !== jkt || new Date(row.expires_at).getTime() <= Date.now()) {
    throw resourceError(401, "invalid_token")
  }
  const session = await trust.retrievePoppySession(row.session_id).catch(() => null)
  if (!session || session.ended) throw resourceError(401, "invalid_token")

  // Sign-out takes effect at once: the Session's account is checked at use time.
  const signedIn = !!session.account_email
  const scope = signedIn ? row.scope.split(" ").filter(Boolean) : []
  const context: SessionContext = {
    sessionId: session.id,
    clientId: session.client_id,
    userId: session.user_id,
    signedIn,
    account: session.account_email,
    scope,
  }
  const needed = options.scopes ?? []
  if (needed.length) {
    if (!signedIn) throw resourceError(403, "sign_in_required")
    if (!needed.every((s) => scope.includes(s))) {
      throw resourceError(403, "insufficient_scope", { scope: needed.join(" ") })
    }
  }
  if (req.agentPrincipal) {
    req.agentPrincipal = {
      ...req.agentPrincipal,
      type: "poppy_client",
      clientId: session.client_id,
      userId: session.user_id,
    }
  }
  return context
}

type Handler = (req: MedusaRequest, res: MedusaResponse) => Promise<void>

/** Wraps a Poppy route so PoppyHttpError becomes the right JSON response. */
export function withPoppy(handler: Handler): Handler {
  return async (req, res) => {
    try {
      await handler(req, res)
    } catch (error) {
      if (!(error instanceof PoppyHttpError)) throw error
      for (const [name, value] of Object.entries(error.headers)) res.setHeader(name, value)
      res.setHeader("Cache-Control", "no-store")
      res.status(error.status).json(error.body)
    }
  }
}
