import { Module } from "@medusajs/framework/utils"
import AgentTrustModuleService from "./service"

export const AGENT_TRUST_MODULE = "agentTrust"

export default Module(AGENT_TRUST_MODULE, {
  service: AgentTrustModuleService,
})
