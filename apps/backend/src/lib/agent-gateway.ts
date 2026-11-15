import { createHash, timingSafeEqual } from "crypto"
import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http"
import { hasWebBotAuthHeaders, verifyWebBotAuth } from "./web-bot-auth"
import { ContainerRegistrationKeys } from "@medusajs/framework/utils"
import type AgentTrustModuleService from "../modules/agent-trust/service"

export type AgentPrincipalType = "anonymous" | "verified" | "poppy_client" | "first_party"

export type AgentPrincipal = {
  id: string
  type: AgentPrincipalType
  tier: string
  clientId?: string
  userId?: string
}

declare module "@medusajs/framework/http" {
  interface MedusaRequest {
    agentPrincipal?: AgentPrincipal
  }
}

type Outcome = "allow" | "limit" | "deny"

// Requests per minute; null means unlimited.
const RATE_LIMITS: Record<AgentPrincipalType, number | null> = {
  anonymous: 30,
  verified: 120,
  poppy_client: 120,
  first_party: null,
}

// Principals allowed to complete a checkout (PC-3). poppy_client comes from an `Authorization: DPoP` Session Token.
const CAN_COMPLETE: AgentPrincipalType[] = ["verified", "poppy_client", "first_party"]

// Checkout completion routes of the agentic-commerce plugin (UCP and ACP).
const CHECKOUT_COMPLETE =
  /^\/(ucp\/checkout-sessions|acp\/checkout_sessions)\/[^/]+\/complete\/?$/

type Bucket = { tokens: number; updatedAt: number }
const buckets = new Map<string, Bucket>()

/** Token bucket; returns 0 when allowed, else seconds until a token is free. */
function consumeToken(key: string, perMinute: number): number {
  const now = Date.now()
  const bucket = buckets.get(key) ?? { tokens: perMinute, updatedAt: now }
  bucket.tokens = Math.min(
    perMinute,
    bucket.tokens + ((now - bucket.updatedAt) / 60000) * perMinute
  )
  bucket.updatedAt = now
  buckets.set(key, bucket)
  if (bucket.tokens >= 1) {
    bucket.tokens -= 1
    return 0
  }
  return Math.ceil(((1 - bucket.tokens) / perMinute) * 60)
}

const COMPLETE_SESSION_ID = /\/(?:checkout-sessions|checkout_sessions)\/([^/]+)\/complete/

type CartForPolicy = {
  total?: number
  items?: Array<{
    quantity?: number
    product?: { categories?: Array<{ name?: string | null } | null> | null } | null
  } | null>
}

/** Cart total (minor units), item count and product category names. The session id is the cart id. */
async function loadCartForPolicy(req: MedusaRequest, path: string) {
  const cartId = COMPLETE_SESSION_ID.exec(path)?.[1]
  if (!cartId) return null
  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY)
  const { data } = await query.graph({
    entity: "cart",
    fields: ["id", "total", "items.quantity", "items.product.categories.name"],
    filters: { id: cartId },
  })
  const cart = data[0] as CartForPolicy | undefined
  if (!cart) return null
  const items = (cart.items ?? []).filter((i) => !!i)
  const categories = items.flatMap((i) =>
    (i?.product?.categories ?? []).map((c) => c?.name).filter((n): n is string => !!n)
  )
  return {
    totalMinor: Math.round(Number(cart.total ?? 0) * 100),
    items: items.reduce((sum, i) => sum + (i?.quantity ?? 0), 0),
    categories,
  }
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest()
}

export function isFirstPartyKey(req: MedusaRequest): boolean {
  const expected = process.env.AGENT_FIRST_PARTY_KEY
  const authorization = req.headers.authorization
  if (!expected || !authorization?.startsWith("Agent ")) return false
  return timingSafeEqual(
    sha256(authorization.slice("Agent ".length).trim()),
    sha256(expected)
  )
}

function requestId(req: MedusaRequest): string {
  const value = req.headers["request-id"] ?? req.headers["x-request-id"]
  return (Array.isArray(value) ? value[0] : value) ?? "-"
}

export async function agentGateway(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction
) {
  const path = req.originalUrl.split("?")[0]
  const trust = req.scope.resolve<AgentTrustModuleService>("agentTrust")
  let principal: AgentPrincipal = {
    id: req.ip ?? "unknown",
    type: "anonymous",
    tier: "anonymous",
  }
  let reason: string | undefined
  let rejection: { status: number; type: string } | undefined

  if (isFirstPartyKey(req)) {
    principal = { id: "first_party", type: "first_party", tier: "first_party" }
    // The plugin treats any Authorization header as a Bearer API key; the
    // `Agent` scheme is ours and is fully consumed here.
    delete req.headers.authorization
  } else if (/^DPoP\s+\S+/i.test(req.headers.authorization ?? "")) {
    // Poppy Session Token: the route verifies it (requireSession); here it only
    // keeps the caller out of the anonymous bucket (R11). Keyed by token hash.
    const token = req.headers.authorization!.split(/\s+/)[1]
    principal = {
      id: `poppy:${sha256(token).toString("hex").slice(0, 16)}`,
      type: "poppy_client",
      tier: "default",
    }
  } else if (hasWebBotAuthHeaders(req)) {
    const result = await verifyWebBotAuth(req)
    if (!result.ok) {
      reason = result.reason
      rejection = { status: 401, type: "invalid_signature" }
    } else {
      const clients = await trust.listAgentClients({})
      const client = clients.find((c) => {
        try {
          return (
            !!c.directory_url &&
            new URL(c.directory_url).origin === result.agentOrigin
          )
        } catch {
          return false
        }
      })
      if (client?.status === "blocked") {
        principal = {
          id: client.id,
          type: "verified",
          tier: client.tier,
          clientId: client.id,
        }
        rejection = { status: 403, type: "agent_blocked" }
      } else {
        principal = {
          id: client?.id ?? result.agentOrigin,
          type: "verified",
          tier: client?.tier ?? "default",
          clientId: client?.id,
        }
      }
    }
  }
  req.agentPrincipal = principal

  let retryAfter = 0
  let refusalMessage: string | undefined
  if (!rejection) {
    if (!CAN_COMPLETE.includes(principal.type) && CHECKOUT_COMPLETE.test(path)) {
      rejection = { status: 403, type: "anonymous_checkout" }
    } else if (CHECKOUT_COMPLETE.test(path)) {
      const cart = await loadCartForPolicy(req, path)
      const refusal = cart
        ? await trust.checkPolicy(
            { tier: principal.tier, clientId: principal.clientId },
            cart
          )
        : null
      if (refusal) {
        rejection = { status: 422, type: refusal.type }
        refusalMessage = refusal.message
      }
    }
    if (!rejection) {
      const limit = RATE_LIMITS[principal.type]
      if (limit !== null) {
        retryAfter = consumeToken(`${principal.type}:${principal.id}`, limit)
      }
    }
  }

  const outcome: Outcome = rejection ? "deny" : retryAfter ? "limit" : "allow"
  const clientId = principal.clientId ?? "-"
  console.log(
    `[agent] decision principal=${principal.type} agent=${clientId} route=${path} outcome=${outcome} request_id=${requestId(req)}`
  )
  // Audit is best effort and must never break or delay the request.
  trust
    .createAuditEvents({
      ts: new Date(),
      request_id: requestId(req) === "-" ? null : requestId(req),
      principal_type: principal.type,
      agent_client_id: principal.clientId ?? null,
      action: req.method,
      resource: path,
      outcome,
      detail: reason ? { reason } : rejection ? { type: rejection.type } : null,
    })
    .catch((error: Error) =>
      console.warn(`[agent] audit write failed: ${error.message}`)
    )

  if (rejection) {
    res
      .status(rejection.status)
      .json(
        refusalMessage
          ? { type: rejection.type, message: refusalMessage }
          : { type: rejection.type }
      )
    return
  }
  if (retryAfter) {
    res.setHeader("Retry-After", String(retryAfter))
    res.status(429).json({ type: "rate_limited" })
    return
  }
  next()
}
