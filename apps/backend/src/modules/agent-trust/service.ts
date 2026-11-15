import { MedusaService } from "@medusajs/framework/utils"
import AgentClient from "./models/agent-client"
import AuditEvent from "./models/audit-event"
import PaymentConsent from "./models/payment-consent"
import PolicyCap from "./models/policy-cap"
import PoppySession from "./models/poppy-session"
import PoppyToken from "./models/poppy-token"

export type PolicyPrincipal = {
  tier: string
  clientId?: string
}

export type PolicyCheckInput = {
  totalMinor: number
  items: number
  categories: string[]
}

export type PolicyRefusalType = "spend_cap" | "item_cap" | "blocked_category"

export type PolicyRefusal = { type: PolicyRefusalType; message: string }

class AgentTrustModuleService extends MedusaService({
  AgentClient,
  AuditEvent,
  PaymentConsent,
  PolicyCap,
  PoppySession,
  PoppyToken,
}) {
  /**
   * Effective cap = min over the global, tier and agent_client rows that match
   * the principal (customer rows are not applied yet). Returns null when allowed.
   */
  async checkPolicy(
    principal: PolicyPrincipal,
    { totalMinor, items, categories }: PolicyCheckInput
  ): Promise<PolicyRefusal | null> {
    const rows = (await this.listPolicyCaps({})).filter(
      (row) =>
        row.scope === "global" ||
        (row.scope === "tier" && row.scope_ref === principal.tier) ||
        (row.scope === "agent_client" &&
          !!principal.clientId &&
          row.scope_ref === principal.clientId)
    )

    const minOf = (values: Array<number | null | undefined>) => {
      const set = values.filter((v): v is number => typeof v === "number")
      return set.length ? Math.min(...set) : null
    }
    const maxTransaction = minOf(
      rows.map((r) => (r.max_transaction_minor == null ? null : Number(r.max_transaction_minor)))
    )
    const maxItems = minOf(rows.map((r) => r.max_items))
    const blocked = new Set(
      rows.flatMap((r) =>
        Array.isArray(r.blocked_categories)
          ? r.blocked_categories.map((c) => c.toLowerCase())
          : []
      )
    )

    if (maxTransaction !== null && totalMinor > maxTransaction) {
      return {
        type: "spend_cap",
        message: `Order total ${(totalMinor / 100).toFixed(2)} is over the agent per-transaction limit of ${(maxTransaction / 100).toFixed(2)}.`,
      }
    }
    if (maxItems !== null && items > maxItems) {
      return {
        type: "item_cap",
        message: `A cart can hold at most ${maxItems} items for agents (this one has ${items}).`,
      }
    }
    const hit = categories.find((c) => blocked.has(c.toLowerCase()))
    if (hit) {
      return {
        type: "blocked_category",
        message: `"${hit}" items can't be bought by agents.`,
      }
    }
    return null
  }

  async recordConsent(input: {
    principal_type: string
    agent_client_id?: string | null
    customer_email: string
    payment_method_ref: string
    amount_minor: number
    currency: string
    checkout_ref: string
  }) {
    return await this.createPaymentConsents({
      ...input,
      customer_email: input.customer_email.toLowerCase(),
      status: "granted",
    })
  }

  async markConsentUsed(id: string, sptId: string, orderId: string) {
    return await this.updatePaymentConsents({
      id,
      spt_id: sptId,
      order_id: orderId,
      status: "used",
    })
  }

  async clearConsent(id: string) {
    return await this.updatePaymentConsents({ id, status: "cleared" })
  }

  /** Latest granted consent for the customer plus their used consents (receipts), newest first. */
  async consentsFor(customerEmail: string) {
    const rows = await this.listPaymentConsents(
      { customer_email: customerEmail.toLowerCase() },
      { order: { created_at: "DESC" }, take: 50 }
    )
    return {
      consent: rows.find((r) => r.status === "granted") ?? null,
      receipts: rows.filter((r) => r.status === "used"),
    }
  }

  /** Minor units spent in the last 24 hours, from used consents. */
  async spentLast24hMinor(customerEmail: string): Promise<number> {
    const since = Date.now() - 24 * 60 * 60 * 1000
    const rows = await this.listPaymentConsents({
      customer_email: customerEmail.toLowerCase(),
      status: "used",
    })
    return rows
      .filter((r) => new Date(r.updated_at).getTime() >= since)
      .reduce((sum, r) => sum + Number(r.amount_minor), 0)
  }
}

export default AgentTrustModuleService
