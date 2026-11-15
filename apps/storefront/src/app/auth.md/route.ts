import { getRequestOrigin } from "@lib/util/site"

export const GET = async (request: Request) => {
  const origin = getRequestOrigin(request)

  const body = `# Agent access guide

This guide is for software agents acting for a shopper. A person owns every account here; agents act on their behalf.

## Discover

- UCP profile: ${origin}/.well-known/ucp (REST and MCP shopping endpoints, payment handlers)
- ACP (Agentic Commerce Protocol): advertised alongside UCP on the backend profile
- Poppy: coming soon; it will be listed here
- Site overview for models: ${origin}/llms.txt

## Identify

Sign your requests with Web Bot Auth (RFC 9421 HTTP Message Signatures, Ed25519):

- Publish your public key as \`{ "keys": [JWK] }\` at \`<your-origin>/.well-known/http-message-signatures-directory\`.
- Send \`Signature-Agent: "<your-origin>"\`, \`Signature-Input\` and \`Signature\`.
- Cover \`@authority\` and use params \`keyid\` (RFC 7638 JWK thumbprint), \`nonce\`, \`created\`, \`expires\` and \`tag="web-bot-auth"\`.
- Our own directory is at ${origin}/.well-known/http-message-signatures-directory.
- A recognized signed agent is treated as a verified principal. Unsigned or unrecognized agents are anonymous.

## What anonymous agents can do

- Read the catalog, product details, and store policies.
- Build carts, within a rate limit.
- Anonymous agents cannot complete a checkout or place an order. Identify yourself first.

## Rules

- Never ask the shopper for a password, one-time code or 2FA. Authentication is done by the person, not the agent.
- Secrets (session secrets, payment tokens, keys) never belong in model context. Keep them in your tool layer.
- Use a fresh Idempotency-Key for each mutation and send a UCP-Agent header on every UCP call.
`
  return new Response(body, {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Cache-Control": "public, max-age=300" },
  })
}
