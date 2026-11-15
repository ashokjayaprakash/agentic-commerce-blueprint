import { model } from "@medusajs/framework/utils"

const PolicyCap = model.define("policy_cap", {
  id: model.id({ prefix: "pcap" }).primaryKey(),
  scope: model.enum(["global", "tier", "agent_client", "customer"]),
  // Tier name, agent_client id or customer id; null for the global row.
  scope_ref: model.text().nullable(),
  max_transaction_minor: model.bigNumber().nullable(),
  // 0 or null = no rolling cap
  max_24h_minor: model.bigNumber().nullable(),
  max_items: model.number().nullable(),
  blocked_categories: model.array().nullable(),
})

export default PolicyCap
