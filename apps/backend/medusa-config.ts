import { loadEnv, defineConfig } from "@medusajs/framework/utils"

loadEnv(process.env.NODE_ENV || "development", process.cwd())

// Fails boot early on an unknown or invalid STORYLINE; one line proves the wiring.
const { storyline } = require("./src/lib/storyline") as typeof import("./src/lib/storyline")
console.log(`storyline=${storyline.id}`)

// Commands like `medusa user` / `medusa exec` do not set NODE_ENV. Default it
// when unset (local runs); the agentic-commerce system-payment-provider guard
// requires NODE_ENV "development" or "test".
process.env.NODE_ENV ||= "development"

// Stripe configuration gates. With STRIPE_API_KEY set, agent checkouts settle
// through Stripe Shared Payment Tokens (see src/modules/stripe-agentic-payment)
// and the com.stripe.payments handler is advertised to agents (see
// src/modules/stripe-agentic-payment-handler). Without a key, local dev keeps
// the system payment provider and no handler adapter is registered. A storyline
// with `payment: "manual"` always takes the system-provider path, key or not.
const stripeConfigured = !!process.env.STRIPE_API_KEY && storyline.payment !== "manual"

module.exports = defineConfig({
  projectConfig: {
    databaseUrl: process.env.DATABASE_URL,
    http: {
      storeCors: process.env.STORE_CORS!,
      adminCors: process.env.ADMIN_CORS!,
      authCors: process.env.AUTH_CORS!,
      jwtSecret: process.env.JWT_SECRET,
      cookieSecret: process.env.COOKIE_SECRET,
    },
  },
  plugins: [
    // UCP + ACP agentic commerce endpoints (/.well-known/ucp, /.well-known/acp.json, /ucp/*, /acp/*)
    {
      resolve: "@financedistrict/medusa-plugin-agentic-commerce",
      options: {},
    },
  ],
  modules: [
    // Agent registry and audit trail used by the agent gateway (src/api/middlewares.ts)
    {
      key: "agentTrust",
      resolve: "./src/modules/agent-trust",
    },
    // Counter-shop operations (lost sales; restock tables come later). Only for storylines with a POS channel.
    ...(storyline.channels.includes("pos")
      ? [{ key: "kiranaOps", resolve: "./src/modules/kirana-ops" }]
      : []),
    // Stripe payment provider. Sandbox/test keys (sk_test_, pk_test_) work as-is;
    // enable pp_stripe_stripe on regions in the Admin. Webhooks point at
    // /hooks/payment/stripe_stripe with STRIPE_WEBHOOK_SECRET for verification.
    // The provider only registers when a key is set, so commands like
    // `medusa exec` and fresh environments can boot without one.
    //
    // This module extends the bundled @medusajs/medusa/payment-stripe provider
    // (add-on: charging agent Shared Payment Tokens) and keeps the same
    // provider id pp_stripe_stripe, so regions already enabled for Stripe and
    // the /hooks/payment/stripe_stripe webhook need no changes.
    {
      resolve: "@medusajs/medusa/payment",
      options: {
        providers: [
          ...(stripeConfigured
            ? [
                {
                  resolve: "./src/modules/stripe-agentic-payment",
                  id: "stripe",
                  options: {
                    apiKey: process.env.STRIPE_API_KEY,
                    webhookSecret: process.env.STRIPE_WEBHOOK_SECRET,
                  },
                },
              ]
            : []),
        ],
      },
    },
    // Owns agent quotes, ownership and cancellation state; checkout completion fails without it
    {
      key: "agenticCommerceSession",
      resolve: "@financedistrict/medusa-plugin-agentic-commerce/modules/agent-session",
    },
    {
      key: "agenticCommerce",
      resolve:
        "@financedistrict/medusa-plugin-agentic-commerce/modules/agentic-commerce",
      options: {
        // ACP Bearer token for agents (shared secret, see .env)
        api_key: process.env.AGENTIC_COMMERCE_API_KEY,
        // Optional HMAC secret for signed checkout responses
        signatureKey: process.env.AGENTIC_COMMERCE_SIGNATURE_KEY,
        storefront_url: process.env.STOREFRONT_URL || "http://localhost:8000",
        store_name: process.env.AGENTIC_STORE_NAME || "DTC Starter Store",
        store_description:
          process.env.AGENTIC_STORE_DESCRIPTION ||
          "Direct-to-consumer starter store, shoppable by humans and AI agents",
        // Medusa payment provider that settles agent payments. Default uses the
        // built-in system provider, which approves every payment and only runs
        // outside production. Set AGENTIC_PAYMENT_PROVIDER to a real provider
        // (e.g. pp_prism_prism with @financedistrict/medusa-plugin-prism-payment)
        // before going live.
        payment_provider_id: stripeConfigured
          ? "pp_stripe_stripe"
          : process.env.AGENTIC_PAYMENT_PROVIDER || "pp_system_default",
        allow_system_payment_provider:
          process.env.NODE_ENV !== "production" && !stripeConfigured,
        // Add a payment handler adapter module key here (e.g. ["prismPaymentHandler"])
        // once a payment handler is installed. The Stripe adapter below
        // advertises com.stripe.payments to agents.
        payment_handler_adapters: stripeConfigured
          ? ["agenticStripePaymentHandler"]
          : [],
      },
    },
    // Stripe payment handler adapter for the agentic commerce plugin. Publishes
    // the com.stripe.payments UCP handler (card SPTs) + the ACP delegate
    // payment capability. Only registered together with pp_stripe_stripe.
    // without a Stripe key there is no settlement provider for it to reference.
    ...(stripeConfigured
      ? [
          {
            key: "agenticStripePaymentHandler",
            resolve: "./src/modules/stripe-agentic-payment-handler",
            options: {
              // Seller Stripe profile id (profile_*) agents scope their SPT
              // tokenization request to (identity.access_token). Required for
              // agents to tokenize cards against this store.
              businessProfile: process.env.STRIPE_BUSINESS_PROFILE,
              // Overrides the environment read from the STRIPE_API_KEY prefix
              // (sk_test_ -> testmode, sk_live_ -> livemode).
              environment: process.env.STRIPE_AGENTIC_ENVIRONMENT,
              // Apple Pay merchant identifiers (merchant.com.yourstore);
              // enables the apple_pay instrument when set.
              applePayMerchantIdentifiers: process.env.STRIPE_APPLE_PAY_MERCHANT_IDS
                ? process.env.STRIPE_APPLE_PAY_MERCHANT_IDS.split(",")
                : undefined,
              // Card brands advertised in the handler constraints.
              cardBrands: process.env.STRIPE_AGENTIC_CARD_BRANDS
                ? process.env.STRIPE_AGENTIC_CARD_BRANDS.split(",")
                : undefined,
            },
          },
        ]
      : []),
  ],
})
