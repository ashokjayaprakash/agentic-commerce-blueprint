import { ExecArgs } from "@medusajs/framework/types"
import type AgentTrustModuleService from "../modules/agent-trust/service"
import { storyline } from "../lib/storyline"

const list = (value?: string) =>
  (value ?? "")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean)

const minorFactor =
  10 **
  (new Intl.NumberFormat("en", { style: "currency", currency: storyline.region.currencyCode }).resolvedOptions()
    .maximumFractionDigits ?? 2)

// Global cap row from AGENT_MAX_*; amounts in the storyline currency in env, minor units in the table.
export default async function seedPolicyCaps({ container }: ExecArgs) {
  const trust = container.resolve<AgentTrustModuleService>("agentTrust")
  const cap = {
    scope: "global" as const,
    scope_ref: null,
    max_transaction_minor:
      Math.round((Number(process.env.AGENT_MAX_TRANSACTION_EUR) || 200) * minorFactor),
    max_24h_minor: Math.round((Number(process.env.AGENT_MAX_24H_EUR) || 0) * minorFactor),
    max_items: Number(process.env.AGENT_MAX_ITEMS) || 10,
    blocked_categories: list(process.env.AGENT_BLOCKED_CATEGORIES),
  }

  const [existing] = await trust.listPolicyCaps({ scope: "global" })
  if (existing) {
    await trust.updatePolicyCaps({ id: existing.id, ...cap })
  } else {
    await trust.createPolicyCaps(cap)
  }
  console.log("[seed-policy-caps] upserted global cap", JSON.stringify(cap))
}
