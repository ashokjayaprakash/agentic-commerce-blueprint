import type {
  PaymentHandlerAdapter,
  CheckoutPrepareInput,
} from "@financedistrict/medusa-plugin-agentic-commerce"
import { isDefined } from "@medusajs/framework/utils"
import {
  isStripeAgenticPaymentStored,
  STRIPE_AGENTIC_HANDLER_ID,
  STRIPE_AGENTIC_HANDLER_NAMESPACE,
  STRIPE_AGENTIC_DEFAULT_CARD_BRANDS,
  stripeAgenticEnvironmentOf,
  stripeAcpPaymentHandler,
  stripeUcpPaymentHandlerEntry,
  StoredStripeAgenticPayment,
  StripeAgenticEnvironment,
} from "../../lib/stripe-agentic"

export type StripeAgenticPaymentHandlerOptions = {
  /** Overrides the mode read from the API key - for tests and unusual setups */
  environment?: StripeAgenticEnvironment
  /** Seller Stripe profile id (`profile_*`) agents scope tokenization to */
  businessProfile?: string
  /** Card brands accepted by the handler */
  cardBrands?: string[]
  /** Apple Pay merchant identifiers; enables the apple_pay instrument */
  applePayMerchantIdentifiers?: string[]
}

/**
 * UCP/ACP payment handler adapter advertising Stripe.
 *
 * Registered as a Medusa module and referenced by the agentic commerce plugin
 * in `payment_handler_adapters`. Protocol contract:
 * https://docs.stripe.com/agentic-commerce/ucp/stripe-payments-handler
 *
 * - Discovery: publishes the `com.stripe.payments` handler (card instrument;
 *   Apple Pay when configured) in `/.well-known/ucp` and the ACP capabilities
 *   manifest.
 * - Checkout: returns the handler block agents copy their payment config from.
 * - Settlement is not done here: the `stripe-agentic-payment` provider charges
 *   the SPT the agent submits on complete.
 */
class StripeAgenticPaymentHandler implements PaymentHandlerAdapter {
  readonly id = STRIPE_AGENTIC_HANDLER_NAMESPACE
  readonly name = "Stripe"

  private environment_: StripeAgenticEnvironment
  private businessProfile_: string | undefined
  private cardBrands_: string[]
  private applePayMerchantIdentifiers_: string[]

  constructor(
    cradle: Record<string, unknown>,
    options: StripeAgenticPaymentHandlerOptions & { apiKey?: string }
  ) {
    void cradle
    this.environment_ =
      isDefined(options.environment) ? options.environment
      : isDefined(options.apiKey) ? stripeAgenticEnvironmentOf(options.apiKey)
      : "testmode"
    this.businessProfile_ =
      typeof options.businessProfile === "string" &&
      options.businessProfile.length > 0
        ? options.businessProfile
        : undefined
    this.cardBrands_ = Array.isArray(options.cardBrands)
      ? options.cardBrands
      : [...STRIPE_AGENTIC_DEFAULT_CARD_BRANDS]
    this.applePayMerchantIdentifiers_ = Array.isArray(
      options.applePayMerchantIdentifiers
    )
      ? options.applePayMerchantIdentifiers.filter(
          (id) => typeof id === "string" && id.length > 0
        )
      : []
  }

  private handlerConfig_() {
    return {
      environment: this.environment_,
      businessProfile: this.businessProfile_,
      cardBrands: this.cardBrands_,
      applePayMerchantIdentifiers: this.applePayMerchantIdentifiers_,
    }
  }

  private storedEntry_(
    stored?: unknown
  ): StoredStripeAgenticPayment | undefined {
    const remembered = stored as StoredStripeAgenticPayment | undefined
    return remembered?.handler_id === STRIPE_AGENTIC_HANDLER_ID &&
      remembered.payment_handler_entry
      ? remembered
      : undefined
  }

  async getUcpDiscoveryHandlers(
    _ucpVersion: string
  ): Promise<Record<string, unknown[]>> {
    return {
      [STRIPE_AGENTIC_HANDLER_NAMESPACE]: [
        stripeUcpPaymentHandlerEntry(this.handlerConfig_()),
      ],
    }
  }

  async getAcpDiscoveryHandlers(_ucpVersion: string): Promise<unknown[]> {
    return [stripeAcpPaymentHandler()]
  }

  async prepareCheckoutPayment(input: CheckoutPrepareInput) {
    const rawTotal =
      typeof input.cart.raw_total?.value === "number"
        ? input.cart.raw_total.value
        : undefined
    const total =
      rawTotal === undefined && typeof input.cart.total === "number"
        ? input.cart.total
        : undefined
    const currency = input.cart.currency_code

    // Rebuild when the cart moved (price change, currency switch) or the
    // stored data is not ours - otherwise keep the previous entry so responses
    // stay stable between create and complete.
    if (
      isStripeAgenticPaymentStored(input.stored, { rawTotal, total, currency })
    ) {
      return input.stored
    }

    const config = this.handlerConfig_()
    const storedPayment: StoredStripeAgenticPayment = {
      handler_id: STRIPE_AGENTIC_HANDLER_ID,
      environment: config.environment,
      ...(config.businessProfile
        ? { business_profile: config.businessProfile }
        : {}),
      currency_code: currency ?? "",
      ...(rawTotal !== undefined ? { raw_amount: rawTotal } : {}),
      ...(total !== undefined ? { amount: total } : {}),
      payment_handler_entry: stripeUcpPaymentHandlerEntry(config),
    }
    return storedPayment
  }

  getUcpCheckoutHandlers(stored?: unknown): Record<string, unknown[]> {
    const remembered = this.storedEntry_(stored)
    if (!remembered) {
      return {}
    }
    return {
      [STRIPE_AGENTIC_HANDLER_NAMESPACE]: [remembered.payment_handler_entry],
    } as Record<string, unknown[]>
  }

  getAcpCheckoutHandlers(stored?: unknown): unknown[] {
    const remembered = this.storedEntry_(stored)
    if (!remembered) {
      return [stripeAcpPaymentHandler()]
    }
    return [
      {
        ...stripeAcpPaymentHandler(),
        env: remembered.environment,
      },
    ]
  }
}

export default StripeAgenticPaymentHandler
