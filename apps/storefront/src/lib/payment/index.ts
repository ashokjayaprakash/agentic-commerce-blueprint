import "server-only"

import { storyline } from "@lib/storyline"
import { manualAdapter } from "./manual"
import { stripeAdapter } from "./stripe"
import type { AgentPaymentAdapter } from "./shared"

export type { AgentPaymentAdapter, CartQuote, Consent, Credential, SettleResult, SettleTarget } from "./shared"

const adapters = { stripe: stripeAdapter, manual: manualAdapter } satisfies Record<string, AgentPaymentAdapter>

/** The adapter the active storyline's `payment` field selects. */
export const getPaymentAdapter = (): AgentPaymentAdapter => adapters[storyline.payment]
