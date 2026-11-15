import { config } from "./config.js"

/** Failure from the backend (UCP or merchant route); the message is safe to hand to the model. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

type Opts = { body?: unknown; secret?: string; idempotencyKey?: string }

/**
 * Same headers as apps/storefront/src/lib/ai/ucp-client.ts: agent key, POS publishable key, UCP-Agent,
 * the cart/checkout session secret when held, and Idempotency-Key on writes. Merchant routes use the same set.
 */
export const call = async (
  method: string,
  path: string,
  { body, secret, idempotencyKey }: Opts = {},
) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "UCP-Agent": config.ucpAgentHeader,
    "Request-Id": crypto.randomUUID(),
  }
  if (config.agentKey) headers.Authorization = `Agent ${config.agentKey}`
  if (config.posKey) headers["x-publishable-api-key"] = config.posKey
  if (secret) headers["UCP-Session-Secret"] = secret
  if (method !== "GET")
    headers["Idempotency-Key"] = idempotencyKey ?? crypto.randomUUID()

  const res = await fetch(`${config.ucpBaseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  let data: Record<string, unknown> = {}
  try {
    data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
  } catch {
    data = { raw: text }
  }
  if (!res.ok) {
    const messages = data.messages as Array<{ content?: string }> | undefined
    throw new ApiError(
      res.status,
      messages?.[0]?.content ??
        (data.message as string | undefined) ??
        `${method} ${path} -> ${res.status}`,
    )
  }
  return { data, secret: res.headers.get("UCP-Session-Secret") ?? undefined }
}
