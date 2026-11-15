/**
 * Stripe agentic payments - end-to-end sandbox test.
 *
 * Boots the full application (see medusa-test-runner) and drives the exact
 * chain a UCP agent would drive, against a throwaway Postgres:
 *
 *   discovery -> create checkout -> complete with an SPT -> verify the real
 *   Stripe PaymentIntent (amount, currency, agent_reference digest) -> refund
 *
 * Requires the sandbox STRIPE_API_KEY (sk_test_) in the environment; without
 * it the whole suite is skipped. The test-helper SPT minting needs network
 * access to api.stripe.com. DB credentials come from the app's .env
 * DATABASE_URL (see integration-tests/setup.js).
 *
 * Run: cd apps/backend && pnpm run test:integration:http -- stripe-agentic
 */
import { medusaIntegrationTestRunner } from "@medusajs/test-utils"
import {
  batchLinksWorkflow,
  createLocationFulfillmentSetWorkflow,
  createProductOptionsWorkflow,
  createProductsWorkflow,
  createRegionsWorkflow,
  createServiceZonesWorkflow,
  createShippingOptionsWorkflow,
  createShippingProfilesWorkflow,
  createStockLocationsWorkflow,
} from "@medusajs/medusa/core-flows"
import {
  ContainerRegistrationKeys,
  Modules,
  remoteQueryObjectFromString,
} from "@medusajs/framework/utils"
import type { RemoteQueryFunction } from "@medusajs/framework/types"
import crypto from "crypto"

jest.setTimeout(300_000)

const STRIPE_API_KEY = process.env.STRIPE_API_KEY
const STRIPE_TEST_CARD = "pm_card_visa"
const VARIANT_PRICE = 1000 // minor units (10.00 EUR)
const SHIPPING_PRICE = 1000
const EXPECTED_TOTAL = VARIANT_PRICE + SHIPPING_PRICE

// The integration runner builds its database URL from DB_HOST/DB_PORT/
// DB_USERNAME/DB_PASSWORD (see integration-tests/setup.js for the derivation
// from the app's DATABASE_URL; done in setup.js because the runner reads
// these variables at module-import time, before any spec body runs).

let requestIdCounter = 0
function ucpHeaders(extra: Record<string, string> = {}) {
  requestIdCounter += 1
  const requestId = `req_e2e_${Date.now()}_${requestIdCounter}`
  return {
    "UCP-Agent": 'profile="https://agent.example/profile"',
    "Request-Id": requestId,
    ...extra,
    // Idempotency-Key must be unique per logical request; callers may not
    // pass their own.
    "Idempotency-Key": `idem_e2e_${requestId}`,
  }
}

async function mintSharedPaymentToken(input: {
  apiHost: string
  apiKey: string
  maxAmount: number
  currency: string
}): Promise<string> {
  const response = await fetch(`${input.apiHost}/v1/test_helpers/shared_payment/granted_tokens`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      "Content-Type": "application/x-www-form-urlencoded",
      "Stripe-Version": "2026-09-30.preview",
    },
    body: new URLSearchParams({
      payment_method: STRIPE_TEST_CARD,
      "usage_limits[currency]": input.currency,
      "usage_limits[max_amount]": String(input.maxAmount),
      "usage_limits[expires_at]": String(Math.round(Date.now() / 1000) + 1800),
    }),
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(`SPT minting failed: ${JSON.stringify(payload)}`)
  }
  // The helper returns the raw token string (spt_...).
  const token = typeof payload === "string" ? payload : (payload.token ?? payload.id)
  if (typeof token !== "string" || !token.startsWith("spt_")) {
    throw new Error(`SPT minting returned an unexpected payload: ${JSON.stringify(payload).slice(0, 200)}`)
  }
  return token
}

async function stripeRetrieve(resource: string, apiKey: string): Promise<Record<string, any>> {
  const response = await fetch(`https://api.stripe.com/v1/${resource}`, {
    headers: { Authorization: `Bearer ${apiKey}` },
  })
  const payload = await response.json()
  if (!response.ok) {
    throw new Error(`Stripe ${resource} retrieve failed: ${JSON.stringify(payload)}`)
  }
  return payload
}

medusaIntegrationTestRunner({
  dbName: "stripe-agentic-ucp-e2e",
  testSuite: ({ api, getContainer }) => {
    describe("Stripe agentic payments (UCP e2e, sandbox)", () => {
      const testGroup = STRIPE_API_KEY ? describe : describe.skip

      let variantId: string
      let sharedPaymentToken: string

      beforeAll(async () => {
        if (!STRIPE_API_KEY) {
          console.log("skipping Stripe agentic e2e: STRIPE_API_KEY is not set")
          return
        }

        const container = getContainer()
        const remoteQuery = container.resolve<RemoteQueryFunction>(
          ContainerRegistrationKeys.REMOTE_QUERY
        )

        // Minimal storefront for the plugin, built the same way the admin
        // API routes build it: every fixture runs the workflow the matching
        // admin route runs, straight against the container.
        const regions = (
          await createRegionsWorkflow(container).run({
            input: {
              regions: [{
                name: "Europe",
                currency_code: "eur",
                countries: ["de"],
                automatic_taxes: false,
                payment_providers: ["pp_stripe_stripe"],
              }],
            },
          })
        ).result
        expect(regions[0].currency_code).toEqual("eur")

        await createShippingProfilesWorkflow(container).run({
          input: { data: [{ name: "Default", type: "default" }] },
        })

        const locations = (
          await createStockLocationsWorkflow(container).run({
            input: { locations: [{ name: "Warehouse" }] },
          })
        ).result
        const locationId = locations[0].id

        await batchLinksWorkflow(container).run({
          input: {
            create: [{
              [Modules.STOCK_LOCATION]: { stock_location_id: locationId },
              [Modules.FULFILLMENT]: { fulfillment_provider_id: "manual_manual" },
            }],
          },
        })

        await createLocationFulfillmentSetWorkflow(container).run({
          input: {
            location_id: locationId,
            fulfillment_set_data: { name: "EU Shipping", type: "shipping" },
          },
        })
        // The set-to-location workflow returns nothing; refetch through the
        // remote query exactly like the admin route helpers do (the remote
        // query resolves to a rows array).
        const stockLocations = await remoteQuery(
          remoteQueryObjectFromString({
            entryPoint: "stock_location",
            variables: { filters: { id: locationId } },
            fields: ["id", "fulfillment_sets.id"],
          })
        )
        const fulfillmentSetId = stockLocations[0].fulfillment_sets[0].id
        const zones = (
          await createServiceZonesWorkflow(container).run({
            input: {
              data: [{
                fulfillment_set_id: fulfillmentSetId,
                name: "EU Zone",
                geo_zones: [{ type: "country", country_code: "de" }],
              }],
            },
          })
        ).result
        const serviceZoneId = zones[0].id

        await createShippingOptionsWorkflow(container).run({
          input: [{
            name: "Standard shipping",
            service_zone_id: serviceZoneId,
            provider_id: "manual_manual",
            price_type: "flat",
            type: { label: "Standard", code: "standard" },
            prices: [{ currency_code: "eur", amount: SHIPPING_PRICE }],
            rules: [],
          }],
        })

        // Product option first (shared-option pattern used by the repo's
        // seeds), then the product attaching it by id.
        const productOptions = (
          await createProductOptionsWorkflow(container).run({
            input: {
              product_options: [{ title: "Size", values: ["S"] }],
            },
          })
        ).result
        const sizeOptionId = productOptions[0].id

        const products = (
          await createProductsWorkflow(container).run({
            input: {
              products: [{
                title: "Agentic Tee",
                status: "published",
                options: [{ id: sizeOptionId }],
                variants: [{
                  title: "S",
                  options: { Size: "S" },
                  manage_inventory: false,
                  prices: [{ currency_code: "eur", amount: VARIANT_PRICE }],
                }],
              }],
            },
          })
        ).result
        const productRows = await remoteQuery(
          remoteQueryObjectFromString({
            entryPoint: "product",
            variables: { filters: { id: products[0].id } },
            fields: ["id", "variants.id"],
          })
        )
        variantId = productRows[0].variants[0].id

        sharedPaymentToken = await mintSharedPaymentToken({
          apiHost: "https://api.stripe.com",
          apiKey: STRIPE_API_KEY,
          maxAmount: EXPECTED_TOTAL,
          currency: "eur",
        })
        expect(sharedPaymentToken).toMatch(/^spt_/)
      })

      testGroup("ucp discovery", () => {
        it("advertises com.stripe.payments with a card SPT instrument", async () => {
          const response = await api.get("/.well-known/ucp")
          expect(response.status).toEqual(200)
          const handlers = response.data.ucp?.payment_handlers ?? {}
          expect(Object.keys(handlers)).toContain("com.stripe.payments")
          const entry = handlers["com.stripe.payments"][0]
          expect(entry.id).toEqual("stripe_payments")
          expect(entry.config.environment).toEqual("testmode")
          const brands = entry.available_instruments[0].constraints.properties.brand.enum
          expect(brands.length).toBeGreaterThan(0)
        })
      })

      testGroup("checkout", () => {
        it("creates a checkout carrying the Stripe payment handler", async () => {
          const created = await api.post("/ucp/checkout-sessions", {
            line_items: [{ item: { id: variantId }, quantity: 1 }],
            buyer: { email: "agent-buyer@example.com", first_name: "Ada", last_name: "Agent" },
            shipping_address: {
              street_address: "1 Agent Way",
              address_locality: "Berlin",
              postal_code: "10115",
              address_country: "DE",
            },
            context: { currency: "eur", address_country: "DE" },
          }, { headers: ucpHeaders() })
          expect(created.status).toEqual(201)
          expect(created.data.status).toEqual("ready_for_complete")
          expect(created.data.id).toMatch(/^cart_/)
          const handlerEntry = created.data.ucp?.payment_handlers?.["com.stripe.payments"]?.[0]
          expect(handlerEntry?.id).toEqual("stripe_payments")
          console.log("DEBUG totals:", JSON.stringify(created.data.totals))
          console.log("DEBUG line_items:", JSON.stringify(created.data.line_items).slice(0, 800))
          console.log("DEBUG ucp keys:", JSON.stringify(Object.keys(created.data)))
          console.log("DEBUG fulfillments:", JSON.stringify(created.data.fulfillments ?? created.data.ucp?.fulfillments ?? null).slice(0, 400))
          const total = created.data.totals?.find((t: any) => t.type === "total")
          expect(total?.amount).toEqual(EXPECTED_TOTAL)
        })

        it("settles an SPT, creates the order and reconciles with Stripe", async () => {
          const created = await api.post("/ucp/checkout-sessions", {
            line_items: [{ item: { id: variantId }, quantity: 1 }],
            buyer: { email: "agent-buyer@example.com", first_name: "Ada", last_name: "Agent" },
            shipping_address: {
              street_address: "1 Agent Way",
              address_locality: "Berlin",
              postal_code: "10115",
              address_country: "DE",
            },
            context: { currency: "eur", address_country: "DE" },
          }, { headers: ucpHeaders() })
          expect(created.status).toEqual(201)

          const checkoutId = created.data.id
          const sessionSecret = created.headers["ucp-session-secret"]
          expect(sessionSecret).toBeTruthy()

          try {
            const completed = await api.post(
              `/ucp/checkout-sessions/${checkoutId}/complete`,
              {
                payment: {
                  instruments: [{
                    id: "instr_1",
                    handler_id: "stripe_payments",
                    type: "card",
                    selected: true,
                    credential: {
                      type: "stripe_payment_token",
                      authorization: sharedPaymentToken,
                    },
                  }],
                },
              },
              { headers: ucpHeaders({ "UCP-Session-Secret": sessionSecret }) }
            )
            console.log("DEBUG complete:", JSON.stringify(completed.data).slice(0, 600))
          } catch (e: any) {
            console.log("DEBUG complete error:", JSON.stringify(e.response?.data ?? e.message).slice(0, 800))
            throw e
          }
          expect(completed.data.ucp?.status).toEqual("success")
          const checkout = completed.data
          expect(checkout.status).toEqual("completed")
          const orderId = checkout.order?.id ?? checkout.order_id
          expect(orderId ?? "").toMatch(/^order_/)

          // Store-reported settlement keys
          expect(checkout.payment?.handler_id).toEqual("stripe_payments")
          const paymentIntentId: string | undefined =
            checkout.payment?.transaction ?? checkout.payment?.transaction_reference
          expect(paymentIntentId).toMatch(/^pi_/)

          // Reconcile against Stripe: amount, currency and the session-
          // independent agent digest must match what the provider charged.
          const intent = await stripeRetrieve(
            `payment_intents/${paymentIntentId}`,
            STRIPE_API_KEY!
          )
          expect(intent.amount).toEqual(EXPECTED_TOTAL)
          expect(intent.currency).toEqual("eur")
          expect(["requires_capture", "succeeded"]).toContain(intent.status)
          expect(intent.metadata["agent_reference"]).toEqual(
            `agent_spt_${crypto.createHash("sha256").update(sharedPaymentToken).digest("hex").slice(0, 24)}`
          )
          // Deliberately session-independent metadata
          expect(intent.metadata["session_id"]).toBeUndefined()

          // Cleanup: give the sandbox funds back
          if (intent.status === "succeeded") {
            try {
              await fetch("https://api.stripe.com/v1/refunds", {
                method: "POST",
                headers: {
                  Authorization: `Bearer ${STRIPE_API_KEY}`,
                  "Content-Type": "application/x-www-form-urlencoded",
                },
                body: new URLSearchParams({ payment_intent: paymentIntentId! }),
              })
            } catch {
              // refund failures must not fail the test run
            }
          }
        })
      })
    })
  },
})
