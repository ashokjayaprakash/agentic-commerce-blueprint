import "server-only"

import { AGENTIC_UCP_BASE_URL, POS_CHANNEL, UCP_AGENT_HEADER } from "./config"

/**
 * Thin fetch client over the backend UCP protocol.
 *
 * Every request carries `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` (server-only; the backend
 * gateway resolves it to the first_party principal), `UCP-Agent` and `Request-Id`; mutations
 * carry `Idempotency-Key`.
 * The one-time `UCP-Session-Secret` returned on cart/checkout create is handed to the
 * caller (wallet) and never echoed to the model.
 */
export class UcpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
    this.name = "UcpError"
  }
}

type Opts = { body?: unknown; secret?: string; idempotencyKey?: string }

const call = async (method: string, path: string, { body, secret, idempotencyKey }: Opts = {}) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "UCP-Agent": UCP_AGENT_HEADER,
    "Request-Id": crypto.randomUUID(),
  }
  const firstPartyKey = process.env.AGENT_FIRST_PARTY_KEY
  if (firstPartyKey) headers.Authorization = `Agent ${firstPartyKey}`
  const posKey = process.env.POS_PUBLISHABLE_KEY
  if (POS_CHANNEL && posKey) headers["x-publishable-api-key"] = posKey
  if (secret) headers["UCP-Session-Secret"] = secret
  if (method !== "GET") headers["Idempotency-Key"] = idempotencyKey ?? crypto.randomUUID()

  const res = await fetch(`${AGENTIC_UCP_BASE_URL}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  })

  const text = await res.text()
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- UCP bodies are typed by callers
  let data: any = {}
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = { raw: text }
  }

  if (!res.ok) {
    // UCP errors: { messages: [{ code, content }] } or { type, message }
    const first = data?.messages?.[0]
    throw new UcpError(
      res.status,
      first?.code ?? data?.type ?? data?.code ?? "ucp_error",
      first?.content ?? data?.message ?? `UCP ${res.status} on ${method} ${path}`
    )
  }

  return { data, secret: res.headers.get("UCP-Session-Secret") ?? undefined }
}

export const ucpPost = (path: string, body: unknown, opts: Omit<Opts, "body"> = {}) =>
  call("POST", path, { ...opts, body })

export const ucpPut = (path: string, body: unknown, secret: string) =>
  call("PUT", path, { body, secret })

export const ucpGet = (path: string, secret?: string) => call("GET", path, { secret })
