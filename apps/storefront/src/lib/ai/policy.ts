import "server-only"

/**
 * Autonomy levels (config, not code forks):
 * - L0: discovery, compare, plan; no cart writes
 * - L1: auto-edit an agent cart within caps (+ provenance gate)
 * - L2: also complete the order with the wallet's payment consent, within caps
 * - L3: L2 + post-purchase care is always on; L3 is accepted as an alias of L2
 *
 * Post-purchase reads (order lookup, policy Q&A) are available at every level.
 */
export type AutonomyLevel = "L0" | "L1" | "L2"

export const autonomyLevel = (): AutonomyLevel => {
  switch (process.env.AGENT_AUTONOMY_LEVEL) {
    case "L1":
      return "L1"
    case "L2":
    case "L3":
      // Public traffic only gets L2 with a hosted model; local Gemma tops out at L1.
      return process.env.NODE_ENV === "production" && (process.env.MODEL_PROVIDER ?? "ollama") === "ollama"
        ? "L1"
        : "L2"
    default:
      return "L0"
  }
}

const rank: Record<AutonomyLevel, number> = { L0: 0, L1: 1, L2: 2 }

export const atLeast = (min: AutonomyLevel): boolean => rank[autonomyLevel()] >= rank[min]

/**
 * Typed refusal thrown by tool code before any UCP mutation happens.
 * Tools catch it and return it as a `{ refusal }` result the UI renders as a card.
 */
export class PolicyRefusal extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly buyLink: string = "/store"
  ) {
    super(message)
    this.name = "PolicyRefusal"
  }

  toResult() {
    return {
      refusal: true as const,
      code: this.code,
      message: this.message,
      buyLink: this.buyLink,
    }
  }
}

export const autonomyRefusal = (needed: AutonomyLevel): PolicyRefusal =>
  new PolicyRefusal(
    "agent_autonomy_level",
    `This action needs agent autonomy ${needed}; this environment is set to ${autonomyLevel()}. You can do it yourself in the store.`
  )

/**
 * Backend policy refusals (agent-trust `checkPolicy` and the gateway), rendered like local ones.
 * Returns undefined for any other backend error.
 */
export const backendRefusal = (type: string, message: string): PolicyRefusal | undefined => {
  switch (type) {
    case "spend_cap":
      return new PolicyRefusal("agent_spend_cap", `${message} You can complete this purchase yourself in the store.`)
    case "item_cap":
      return new PolicyRefusal("agent_max_items", `${message} You can complete this purchase yourself in the store.`)
    case "blocked_category":
      return new PolicyRefusal("agent_blocked_category", `${message} You can buy them yourself in the store.`)
    case "anonymous_checkout":
      return new PolicyRefusal(
        "agent_anonymous_checkout",
        "The store didn't recognise this agent, so it can't complete orders. You can check out yourself in the store."
      )
    default:
      return undefined
  }
}
