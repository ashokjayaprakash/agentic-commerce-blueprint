import { model } from "@medusajs/framework/utils"

const AgentClient = model.define("agent_client", {
  id: model.id({ prefix: "agcl" }).primaryKey(),
  name: model.text(),
  directory_url: model.text().nullable(),
  oauth_client_id: model.text().nullable(),
  status: model.enum(["active", "blocked"]).default("active"),
  tier: model.text().default("default"),
})

export default AgentClient
