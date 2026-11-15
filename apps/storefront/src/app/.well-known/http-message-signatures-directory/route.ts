import { createPrivateKey, createPublicKey } from "node:crypto"

/**
 * Web Bot Auth key directory. Publishes the public half of AGENT_WBA_SIGNING_KEY
 * (base64url PKCS8 DER Ed25519 private key; generate with `node scripts/gen-wba-key.mjs`).
 */
const DIRECTORY_CONTENT_TYPE = "application/http-message-signatures-directory+json"

const publicJwk = () => {
  const raw = process.env.AGENT_WBA_SIGNING_KEY
  if (!raw) return undefined
  try {
    const key = createPrivateKey({ key: Buffer.from(raw, "base64url"), format: "der", type: "pkcs8" })
    return createPublicKey(key).export({ format: "jwk" })
  } catch {
    return undefined
  }
}

export const GET = async () => {
  const jwk = publicJwk()
  return new Response(JSON.stringify({ keys: jwk ? [jwk] : [] }), {
    headers: {
      "Content-Type": DIRECTORY_CONTENT_TYPE,
      "Cache-Control": "public, max-age=300",
      "Access-Control-Allow-Origin": "*",
    },
  })
}
