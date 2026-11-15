/**
 * Reference buyer agent. Signs every backend request with Web Bot Auth, serves its own
 * key directory, then buys one item over UCP with a Stripe test SPT.
 *
 *   pnpm --dir apps/buyer-agent start
 */
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign } from "node:crypto"
import { createServer } from "node:http"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"

const BACKEND = (process.env.BACKEND_URL ?? "http://localhost:9000").replace(/\/+$/, "")
const AGENT_PORT = Number(process.env.AGENT_PORT ?? 8787)
const AGENT_ORIGIN = `http://localhost:${AGENT_PORT}`
const KEY_FILE = fileURLToPath(new URL("../.agent-key.json", import.meta.url))
const BACKEND_ENV = fileURLToPath(new URL("../../backend/.env", import.meta.url))

/** ---------- identity ---------- */

const loadKey = () => {
  if (existsSync(KEY_FILE)) return createPrivateKey({ key: JSON.parse(readFileSync(KEY_FILE, "utf8")), format: "jwk" })
  const { privateKey } = generateKeyPairSync("ed25519")
  writeFileSync(KEY_FILE, JSON.stringify(privateKey.export({ format: "jwk" })), { mode: 0o600 })
  return privateKey
}

const privateKey = loadKey()
const publicJwk = createPublicKey(privateKey).export({ format: "jwk" })
const keyid = createHash("sha256")
  .update(JSON.stringify({ crv: publicJwk.crv, kty: publicJwk.kty, x: publicJwk.x }))
  .digest("base64url")

const directory = createServer((req, res) => {
  if (req.url === "/.well-known/http-message-signatures-directory") {
    res.writeHead(200, { "Content-Type": "application/http-message-signatures-directory+json" })
    res.end(JSON.stringify({ keys: [publicJwk] }))
    return
  }
  res.writeHead(404).end()
})

/** ---------- signed UCP client ---------- */

const signedFetch = (method: string, path: string, headers: Record<string, string>, body?: unknown) => {
  const url = new URL(`${BACKEND}${path}`)
  const created = Math.floor(Date.now() / 1000)
  const params =
    `("@authority" "@method" "@path");created=${created};expires=${created + 300}` +
    `;keyid="${keyid}";nonce="${randomUUID()}";tag="web-bot-auth"`
  const base = [
    `"@authority": ${url.host.toLowerCase()}`,
    `"@method": ${method}`,
    `"@path": ${url.pathname}`,
    `"@signature-params": ${params}`,
  ].join("\n")
  const signature = sign(null, Buffer.from(base), privateKey).toString("base64")
  return fetch(url, {
    method,
    headers: {
      ...headers,
      "Signature-Agent": `"${AGENT_ORIGIN}"`,
      "Signature-Input": `sig1=${params}`,
      Signature: `sig1=:${signature}:`,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any

const ucp = async (method: string, path: string, opts: { body?: unknown; secret?: string; key?: string } = {}) => {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "UCP-Agent": `profile="${AGENT_ORIGIN}/.well-known/ucp"`,
    "Request-Id": randomUUID(),
  }
  if (opts.secret) headers["UCP-Session-Secret"] = opts.secret
  if (method !== "GET") headers["Idempotency-Key"] = opts.key ?? randomUUID()
  const res = await signedFetch(method, path, headers, opts.body)
  const text = await res.text()
  const data: Json = text ? JSON.parse(text) : {}
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}: ${data?.messages?.[0]?.content ?? data?.message ?? text.slice(0, 200)}`)
  return { data, secret: res.headers.get("UCP-Session-Secret") ?? undefined }
}

/** ---------- payment (same helper as apps/storefront/src/lib/ai/tools.ts mintToken) ---------- */

const stripeKey = () => {
  const line = readFileSync(BACKEND_ENV, "utf8").split("\n").find((l) => l.startsWith("STRIPE_API_KEY="))
  const value = line?.slice("STRIPE_API_KEY=".length).trim().replace(/^["']|["']$/g, "")
  if (!value?.startsWith("sk_test_")) throw new Error("apps/backend/.env needs a test STRIPE_API_KEY")
  return value
}

const mintToken = async (amountMinor: number, currency: string) => {
  const res = await fetch("https://api.stripe.com/v1/test_helpers/shared_payment/granted_tokens", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${stripeKey()}`,
      "Stripe-Version": "2026-09-30.preview",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({
      payment_method: "pm_card_visa",
      "usage_limits[currency]": currency.toLowerCase(),
      "usage_limits[max_amount]": String(amountMinor),
      "usage_limits[expires_at]": String(Math.floor(Date.now() / 1000) + 30 * 60),
    }),
  })
  const data: Json = await res.json()
  if (!res.ok || !data.id) throw new Error(`token mint failed: ${data.error?.message}`)
  return data.id as string
}

/** ---------- run ---------- */

const totalMinor = (r: Json): number => r.totals.find((t: Json) => t.type === "total")?.amount ?? 0

const run = async () => {
  await ucp("GET", "/.well-known/ucp")
  console.log("discovered /.well-known/ucp")

  const { data: found } = await ucp("POST", "/ucp/catalog/search", { body: { query: "shirt" } })
  const variant = (found.products ?? [])
    .flatMap((p: Json) => p.variants ?? [])
    .find((v: Json) => v.availability?.available === true)
  if (!variant) throw new Error("no in-stock variant found")
  console.log(`picked variant ${variant.id}`)

  const line_items = [{ item: { id: variant.id }, quantity: 1 }]
  const cart = await ucp("POST", "/ucp/carts", { body: { context: { address_country: "dk" }, line_items } })
  console.log(`cart ${cart.data.id}`)

  const checkout = await ucp("POST", "/ucp/checkout-sessions", {
    body: { line_items, buyer: { email: "reference-buyer-agent@example.com" } },
  })
  if (!checkout.secret) throw new Error("checkout returned no session secret")
  const sessionPath = `/ucp/checkout-sessions/${checkout.data.id}`
  console.log(`checkout ${checkout.data.id}`)

  const shipped = (
    await ucp("PUT", sessionPath, {
      secret: checkout.secret,
      body: {
        shipping_address: {
          first_name: "Ref",
          last_name: "Agent",
          street_address: "Nyhavn 1",
          address_locality: "Copenhagen",
          postal_code: "1051",
          address_country: "DK",
        },
      },
    })
  ).data
  if (shipped.status !== "ready_for_complete") throw new Error(`checkout not ready: ${shipped.status}`)

  const token = await mintToken(totalMinor(shipped), shipped.currency)
  const done = (
    await ucp("POST", `${sessionPath}/complete`, {
      secret: checkout.secret,
      key: `buyer-agent:${checkout.data.id}`,
      body: {
        payment: {
          instruments: [
            {
              id: "instr_1",
              handler_id: "stripe_payments",
              type: "card",
              selected: true,
              credential: { type: "stripe_payment_token", authorization: token },
            },
          ],
        },
      },
    })
  ).data
  if (done.status !== "completed" || !done.order?.id) throw new Error(`checkout ended as ${done.status}`)
  console.log(`order ${done.order.id}`)
}

directory.listen(AGENT_PORT, async () => {
  console.log(`key directory on ${AGENT_ORIGIN}/.well-known/http-message-signatures-directory (keyid ${keyid})`)
  try {
    await run()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  } finally {
    directory.close()
  }
})
