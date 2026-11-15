import { MedusaError } from "@medusajs/framework/utils"
import { createHash, createPublicKey, verify } from "crypto"

type JWK = { kty?: string; crv?: string; x?: string }

// RFC 7638 thumbprint of an Ed25519 OKP key (jose v6 is ESM-only and this
// backend compiles to CommonJS, so the three-member hash is done by hand).
function jwkThumbprint(jwk: JWK): string {
  return createHash("sha256")
    .update(JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x }))
    .digest("base64url")
}

/**
 * Web Bot Auth verifier (RFC 9421 HTTP Message Signatures + the Web Bot Auth
 * draft). Ed25519 only. The signed components must include `@authority`.
 */

const DIRECTORY_PATH = "/.well-known/http-message-signatures-directory"
const DIRECTORY_TTL_MS = 60 * 60 * 1000
const FETCH_TIMEOUT_MS = 3000
const SKEW_SECONDS = 60
const NONCE_LRU_MAX = 10000

export type WebBotAuthRequest = {
  method: string
  originalUrl: string
  protocol: string
  headers: Record<string, string | string[] | undefined>
}

export type WebBotAuthResult =
  | { ok: true; agentOrigin: string; keyid: string }
  | { ok: false; reason: string }

type SignatureParams = {
  components: string[]
  raw: string
  created?: number
  expires?: number
  keyid?: string
  nonce?: string
  tag?: string
}

type DirectoryEntry = { fetchedAt: number; keys: Map<string, JWK> }

const directoryCache = new Map<string, DirectoryEntry>()
// Insertion-ordered Map doubles as the LRU: oldest key is evicted first.
const seenNonces = new Map<string, number>()

function header(req: WebBotAuthRequest, name: string): string | undefined {
  const value = req.headers[name]
  return Array.isArray(value) ? value.join(", ") : value
}

/** Parses the structured-field dictionary member for the chosen label. */
function parseSignatureInput(
  value: string
): { label: string; params: SignatureParams } | null {
  // Members are `label=(components);param=...`, comma separated at top level.
  const members = value.match(/[A-Za-z][\w-]*=\([^)]*\)[^,]*/g) ?? []
  const parsed = members.map((member) => {
    const eq = member.indexOf("=")
    const raw = member.slice(eq + 1)
    const close = raw.indexOf(")")
    const components = [...raw.slice(1, close).matchAll(/"([^"]+)"/g)].map(
      (m) => m[1]
    )
    const params: SignatureParams = { components, raw }
    for (const m of raw.slice(close + 1).matchAll(/;([\w-]+)=("([^"]*)"|\d+)/g)) {
      const text = m[3] ?? m[2]
      if (m[1] === "created" || m[1] === "expires") {
        params[m[1]] = Number(text)
      } else if (m[1] === "keyid" || m[1] === "nonce" || m[1] === "tag") {
        params[m[1]] = text
      }
    }
    return { label: member.slice(0, eq), params }
  })
  return (
    parsed.find((p) => p.params.tag === "web-bot-auth") ?? parsed[0] ?? null
  )
}

function parseSignature(value: string, label: string): Buffer | null {
  const match = value.match(new RegExp(`(?:^|,)\\s*${label}=:([^:]+):`))
  return match ? Buffer.from(match[1], "base64") : null
}

/** Accepts `"https://agent"` (sf-string), `label="https://agent"` or a bare URL. */
function parseSignatureAgent(value: string): string | null {
  const match = value.match(/"([^"]+)"/)
  const candidate = (match ? match[1] : value).trim()
  try {
    const url = new URL(candidate)
    return url.origin
  } catch {
    return null
  }
}

function buildSignatureBase(
  req: WebBotAuthRequest,
  params: SignatureParams
): string | null {
  const host = header(req, "host")
  const lines: string[] = []
  for (const name of params.components) {
    let value: string | undefined
    if (name === "@authority") value = host?.toLowerCase()
    else if (name === "@method") value = req.method.toUpperCase()
    else if (name === "@scheme") value = req.protocol
    else if (name === "@path") value = req.originalUrl.split("?")[0]
    else if (name === "@target-uri")
      value = `${req.protocol}://${host}${req.originalUrl}`
    else if (!name.startsWith("@")) value = header(req, name)?.trim()
    if (value === undefined) return null
    lines.push(`"${name}": ${value}`)
  }
  lines.push(`"@signature-params": ${params.raw}`)
  return lines.join("\n")
}

function directoryAllowed(origin: string): boolean {
  const url = new URL(origin)
  if (url.protocol === "https:") return true
  return (
    process.env.AGENT_ALLOW_LOCAL_DIRECTORIES === "true" &&
    url.protocol === "http:" &&
    (url.hostname === "localhost" || url.hostname === "127.0.0.1")
  )
}

async function loadDirectory(origin: string): Promise<Map<string, JWK>> {
  const cached = directoryCache.get(origin)
  if (cached && Date.now() - cached.fetchedAt < DIRECTORY_TTL_MS) {
    return cached.keys
  }
  const response = await fetch(`${origin}${DIRECTORY_PATH}`, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  })
  if (!response.ok) throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      `directory status ${response.status}`
    )
  const body = (await response.json()) as { keys?: JWK[] }
  const keys = new Map<string, JWK>()
  for (const jwk of body.keys ?? []) {
    if (jwk.kty === "OKP" && jwk.crv === "Ed25519") {
      keys.set(jwkThumbprint(jwk), jwk)
    }
  }
  directoryCache.set(origin, { fetchedAt: Date.now(), keys })
  return keys
}

function nonceReplayed(key: string): boolean {
  if (seenNonces.has(key)) return true
  seenNonces.set(key, Date.now())
  if (seenNonces.size > NONCE_LRU_MAX) {
    const oldest = seenNonces.keys().next().value
    if (oldest !== undefined) seenNonces.delete(oldest)
  }
  return false
}

/** True when the request carries the Web Bot Auth identity header. */
export function hasWebBotAuthHeaders(req: WebBotAuthRequest): boolean {
  return header(req, "signature-agent") !== undefined
}

export async function verifyWebBotAuth(
  req: WebBotAuthRequest
): Promise<WebBotAuthResult> {
  const inputHeader = header(req, "signature-input")
  const signatureHeader = header(req, "signature")
  const agentHeader = header(req, "signature-agent")
  if (!inputHeader || !signatureHeader || !agentHeader) {
    return { ok: false, reason: "missing signature headers" }
  }

  const input = parseSignatureInput(inputHeader)
  if (!input) return { ok: false, reason: "unparseable Signature-Input" }
  const { label, params } = input
  if (!params.components.includes("@authority")) {
    return { ok: false, reason: "@authority not signed" }
  }
  if (!params.keyid || !params.nonce || !params.created || !params.expires) {
    return { ok: false, reason: "missing keyid, nonce, created or expires" }
  }
  const signature = parseSignature(signatureHeader, label)
  if (!signature) return { ok: false, reason: "signature label not found" }

  const agentOrigin = parseSignatureAgent(agentHeader)
  if (!agentOrigin || !directoryAllowed(agentOrigin)) {
    return { ok: false, reason: "directory origin not allowed" }
  }

  const now = Math.floor(Date.now() / 1000)
  if (
    params.created > now + SKEW_SECONDS ||
    params.expires < now - SKEW_SECONDS
  ) {
    return { ok: false, reason: "signature outside created/expires window" }
  }

  let jwk: JWK | undefined
  try {
    jwk = (await loadDirectory(agentOrigin)).get(params.keyid)
  } catch (error) {
    return {
      ok: false,
      reason: `directory fetch failed: ${(error as Error).message}`,
    }
  }
  if (!jwk) return { ok: false, reason: "keyid not in directory" }

  const base = buildSignatureBase(req, params)
  if (base === null) return { ok: false, reason: "signed component missing" }
  const valid = verify(
    null,
    Buffer.from(base),
    createPublicKey({ key: jwk, format: "jwk" }),
    signature
  )
  if (!valid) return { ok: false, reason: "signature mismatch" }

  // Only record the nonce once the signature is valid, so forged requests
  // cannot burn a legitimate agent's nonces.
  if (nonceReplayed(`${agentOrigin}|${params.keyid}|${params.nonce}`)) {
    return { ok: false, reason: "nonce replayed" }
  }
  return { ok: true, agentOrigin, keyid: params.keyid }
}
