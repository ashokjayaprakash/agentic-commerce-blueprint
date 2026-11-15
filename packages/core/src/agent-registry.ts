import { z } from "zod"

export const agentSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  kind: z.enum(["internal", "external"]),
  role: z.enum(["shopper", "buyer", "merchant", "supplier"]),
  channels: z.array(
    z.enum(["web-chat", "pos", "ucp", "acp", "poppy", "mcp", "voice", "a2a"])
  ),
  principal: z.enum(["first-party-key", "web-bot-auth", "oauth-dpop"]),
  status: z.enum(["active", "placeholder"]),
  extension: z.string().optional(),
})

export type AgentRegistryEntry = z.infer<typeof agentSchema>
