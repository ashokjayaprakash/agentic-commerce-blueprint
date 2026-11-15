import Stripe from "stripe"
import type { StripeOptions } from "@medusajs/payment-stripe/dist/types"
import StripeBase from "@medusajs/payment-stripe/dist/core/stripe-base"
import { MedusaError, PaymentSessionStatus } from "@medusajs/framework/utils"
import type {
  InitiatePaymentInput,
  InitiatePaymentOutput,
  AuthorizePaymentInput,
  AuthorizePaymentOutput,
  UpdatePaymentInput,
  UpdatePaymentOutput,
} from "@medusajs/framework/types"
import {
  delegatedStripeCredentialOf,
  STRIPE_AGENTIC_API_VERSION,
  stripeAgenticTokenDigest,
  stripeSmallestUnitOf,
} from "../../lib/stripe-agentic"

/**
 * Stripe agentic payment provider (`pp_stripe_stripe`).
 *
 * Adapter for the agentic commerce plugin: settles agent payments by charging
 * the Stripe Shared Payment Token (SPT) that the agent submits on checkout
 * completion. Everything outside the delegated flow (regular storefront
 * checkout, saved cards, redirects, webhooks) is left to the bundled
 * `@medusajs/payment-stripe` provider this one extends.
 *
 * Provider id and options are identical to the bundled provider, so a region
 * that already has `pp_stripe_stripe` enabled needs no new admin setup.
 */
class StripeAgenticPaymentService extends StripeBase {
  static identifier = "stripe"

  /**
   * Stripe client pinned to the preview API version that accepts
   * `payment_method_data[shared_payment_granted_token]`. The parent client
   * (`stripe_`) stays on the platform default version so the storefront flow
   * is untouched.
   */
  private stripeAgentic_: Stripe

  constructor(cradle: Record<string, unknown>, options: StripeOptions) {
    super(cradle, options)
    this.stripeAgentic_ = new Stripe(options.apiKey, {
      apiVersion: STRIPE_AGENTIC_API_VERSION as unknown as Stripe.LatestApiVersion,
    })
  }

  // Same as the bundled card provider - no fixed payment method types.
  get paymentIntentOptions() {
    return {}
  }

  async initiatePayment(
    input: InitiatePaymentInput
  ): Promise<InitiatePaymentOutput> {
    const delegated = delegatedStripeCredentialOf(input.data)
    if (!delegated) {
      return super.initiatePayment(input)
    }
    return this.chargeSharedPaymentToken(input, delegated.token)
  }

  /**
   * Create and confirm a PaymentIntent with the SPT in one call:
   * https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens.md#use-a-shared-payment-token
   *
   * The idempotency key is derived from the token, not the session id, so a
   * resumed completion of the same credential replays the original intent
   * instead of charging the token twice.
   */
  private async chargeSharedPaymentToken(
    { amount, currency_code, data }: InitiatePaymentInput,
    token: string
  ): Promise<InitiatePaymentOutput> {
    if (!amount || !currency_code) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Agent payment is missing the cart total or currency"
      )
    }
    const idempotencyKey = `agent_spt_${stripeAgenticTokenDigest(token)}`
    const captureMethod = data?.capture_method as
      | Stripe.PaymentIntentCreateParams.CaptureMethod
      | undefined
    const intentRequest: Stripe.PaymentIntentCreateParams = {
      amount: stripeSmallestUnitOf(amount as number, currency_code),
      currency: currency_code,
      // The agentic plugin captures right after the order is placed, which
      // keeps capture behaviour in line with the regular storefront flow.
      capture_method: captureMethod ?? (this.options.capture ? "automatic" : "manual"),
      // `shared_payment_granted_token` is preview-only; not yet published in
      // the stripe-node types, so it is sent shape-checked by Stripe itself.
      payment_method_data: {
        shared_payment_granted_token: token,
      } as unknown as Stripe.PaymentIntentCreateParams.PaymentMethodData,
      confirm: true,
      metadata: {
        // Deliberately session-independent: the same request replays when the
        // plugin recreates the session for a retried checkout that reuses the
        // same credential.
        agent_reference: `agent_spt_${stripeAgenticTokenDigest(token)}`,
      },
    }
    try {
      const intent = await this.stripeAgentic_.paymentIntents.create(
        intentRequest,
        {
          idempotencyKey,
        }
      )
      return {
        id: intent.id,
        data: {
          ...intent,
          // PSP-agnostic settlement keys the agentic commerce plugin reports
          // back to the agent on the completed order.
          transaction_reference: intent.id,
          transaction_status:
            intent.status === "succeeded" ? "settled" : intent.status,
        } as unknown as InitiatePaymentOutput["data"],
        status: this.delegatedIntentStatus(intent),
      }
    } catch (error) {
      // A declined card surfaces a PaymentIntent we can store for reference.
      // Everything else is an integration error; let it bubble so the plugin
      // answers payment_failed and can clean up the session.
      if (
        error instanceof Stripe.errors.StripeCardError &&
        (error as { payment_intent?: Stripe.PaymentIntent }).payment_intent
      ) {
        const intent = (error as { payment_intent?: Stripe.PaymentIntent })
          .payment_intent as Stripe.PaymentIntent
        return {
          id: intent.id,
          data: {
            ...intent,
            transaction_reference: intent.id,
            transaction_status: intent.status,
          } as unknown as InitiatePaymentOutput["data"],
          status: PaymentSessionStatus.ERROR,
        }
      }
      throw new MedusaError(
        MedusaError.Types.NOT_ALLOWED,
        `Agent payment with the shared payment token failed: ${
          error instanceof Error ? error.message : String(error)
        }`
      )
    }
  }

  private delegatedIntentStatus(intent: Stripe.PaymentIntent) {
    switch (intent.status) {
      case "succeeded":
        // SPT charges with automatic capture are final; the plugin's
        // post-order capture is a no-op against this state.
        return PaymentSessionStatus.CAPTURED
      case "requires_capture":
        return PaymentSessionStatus.AUTHORIZED
      case "canceled":
        return PaymentSessionStatus.CANCELED
      case "requires_payment_method":
        return PaymentSessionStatus.ERROR
      default:
        return PaymentSessionStatus.PENDING
    }
  }

  async authorizePayment(
    input: AuthorizePaymentInput
  ): Promise<AuthorizePaymentOutput> {
    if (delegatedStripeCredentialOf(input.data) && !input.data?.id) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Agent payment is missing its Stripe PaymentIntent - the shared payment token was never charged"
      )
    }
    // The intent was confirmed during initiatePayment; the parent class
    // re-reads it from Stripe and maps it to a session status.
    return super.authorizePayment(input)
  }

  async updatePayment(input: UpdatePaymentInput): Promise<UpdatePaymentOutput> {
    // A delegated session with no charged intent yet has nothing to update
    // at Stripe; report pending so payment-collection refreshes do not fail.
    if (delegatedStripeCredentialOf(input.data) && !input.data?.id) {
      return {
        data: input.data,
        status: PaymentSessionStatus.PENDING,
      }
    }
    return super.updatePayment(input)
  }
}

export default StripeAgenticPaymentService
