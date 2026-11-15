import { Module } from "@medusajs/framework/utils"
import StripeAgenticPaymentHandler from "./service"

/**
 * Module key referenced by the agentic commerce plugin options:
 *
 *   payment_handler_adapters: ["agenticStripePaymentHandler"]
 *
 * The plugin resolves the adapter from the request-scoped container under
 * this name, so the module key in medusa-config.ts must match exactly.
 */
export const AGENTIC_STRIPE_PAYMENT_HANDLER = "agenticStripePaymentHandler"

export default Module(AGENTIC_STRIPE_PAYMENT_HANDLER, {
  service: StripeAgenticPaymentHandler,
})
