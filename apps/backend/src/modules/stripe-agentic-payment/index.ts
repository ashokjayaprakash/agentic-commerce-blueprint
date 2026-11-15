import { ModuleProvider, Modules } from "@medusajs/framework/utils"
import StripeAgenticPaymentService from "./service"

/**
 * Payment provider registration for the agentic commerce plugin.
 *
 * Identifier stays `stripe`, so the provider id is `pp_stripe_stripe` — the
 * same provider id the bundled `@medusajs/medusa/payment-stripe` provider
 * exposes. Registering this module instead of the bundled one keeps existing
 * region/payment-provider records and webhook endpoints working while the
 * delegated (SPT) flow becomes available.
 */
export default ModuleProvider(Modules.PAYMENT, {
  services: [StripeAgenticPaymentService],
})
