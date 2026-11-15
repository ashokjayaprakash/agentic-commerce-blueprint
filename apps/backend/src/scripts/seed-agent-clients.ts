import { ExecArgs } from "@medusajs/framework/types"
import type AgentTrustModuleService from "../modules/agent-trust/service"

const CLIENTS = [
  {
    name: "Reference buyer agent",
    directory_url: "http://localhost:8787",
    oauth_client_id: null,
    tier: "default",
  },
  {
    // oauth_client_id is set once PDA's client metadata document URL is known
    name: "PDA local",
    directory_url: null,
    oauth_client_id: null,
    tier: "default",
  },
]

export default async function seedAgentClients({ container }: ExecArgs) {
  const trust = container.resolve<AgentTrustModuleService>("agentTrust")
  const existing = await trust.listAgentClients({})

  for (const client of CLIENTS) {
    const found = existing.find((c) => c.name === client.name)
    if (found) {
      await trust.updateAgentClients({ id: found.id, ...client })
    } else {
      await trust.createAgentClients({ ...client, status: "active" })
    }
    console.log(`[seed-agent-clients] upserted ${client.name}`)
  }
}
