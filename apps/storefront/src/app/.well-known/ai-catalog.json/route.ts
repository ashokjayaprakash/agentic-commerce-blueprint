import { AGENTIC_UCP_BASE_URL } from "@lib/ai/config"
import { STORE_NAME, getRequestOrigin } from "@lib/util/site"

type CatalogEntry = {
  identifier: string
  displayName: string
  description: string
  type: string
  url: string
}

export const GET = async (request: Request) => {
  const origin = getRequestOrigin(request)

  const entries: CatalogEntry[] = [
    {
      identifier: "ucp-profile",
      displayName: "UCP profile",
      description: "Universal Commerce Protocol discovery profile: services, capabilities and payment handlers.",
      type: "ucp-profile",
      url: `${origin}/.well-known/ucp`,
    },
    {
      identifier: "ucp-mcp",
      displayName: "UCP MCP endpoint",
      description: "Shopping tools over MCP (JSON-RPC via POST).",
      type: "mcp",
      url: `${origin}/ucp/mcp`,
    },
    {
      identifier: "acp",
      displayName: "Agentic Commerce Protocol",
      description: "ACP discovery document, served by the commerce backend.",
      type: "acp",
      url: `${AGENTIC_UCP_BASE_URL}/.well-known/acp.json`,
    },
    {
      identifier: "poppy",
      displayName: "Poppy discovery",
      description: "Poppy agent discovery document and OAuth metadata.",
      type: "poppy",
      url: `${origin}/.well-known/poppy.json`,
    },
    {
      identifier: "poppy-openapi",
      displayName: "Poppy OpenAPI",
      description: "OpenAPI description of the Poppy API.",
      type: "openapi",
      url: `${origin}/poppy/openapi.json`,
    },
    {
      identifier: "agent-guide",
      displayName: "Agent guide",
      description: "How agents authenticate and transact with this store.",
      type: "documentation",
      url: `${origin}/auth.md`,
    },
    {
      identifier: "http-message-signatures-directory",
      displayName: "Key directory",
      description: "HTTP Message Signatures key directory for verifying this host's signed responses.",
      type: "key-directory",
      url: `${origin}/.well-known/http-message-signatures-directory`,
    },
    {
      identifier: "llms-txt",
      displayName: "llms.txt",
      description: "Plain-text site overview for language models.",
      type: "llms-txt",
      url: `${origin}/llms.txt`,
    },
  ]

  return Response.json(
    {
      specVersion: "1.0",
      host: {
        displayName: STORE_NAME,
        identifier: new URL(origin).host,
        url: origin,
        description: "Online store with agent-ready commerce entry points.",
      },
      entries,
    },
    { headers: { "Cache-Control": "public, max-age=300", "Access-Control-Allow-Origin": "*" } }
  )
}
