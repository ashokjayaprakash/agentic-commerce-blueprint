import type { MedusaContainer } from "@medusajs/framework/types"
import type AgentTrustModuleService from "../../modules/agent-trust/service"

export type RestockActor = "counter" | "procurement" | "distributor-b" | "distributor-a"

/** One audit_event row (TRD 6.4). `detail` carries the numbers and a one-line reason. */
export async function audit(
  container: MedusaContainer,
  actor: RestockActor,
  action: string,
  resource: string,
  detail: Record<string, unknown>
) {
  const trust = container.resolve<AgentTrustModuleService>("agentTrust")
  await trust.createAuditEvents({
    ts: new Date(),
    request_id: null,
    principal_type: actor === "distributor-a" ? "distributor" : "first_party",
    agent_client_id: actor,
    action,
    resource,
    outcome: "allow",
    detail,
  })
}
