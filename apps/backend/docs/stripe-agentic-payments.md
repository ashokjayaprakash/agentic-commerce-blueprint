# Stripe agentic payments (UCP / ACP)

Real Stripe payment rails for the agentic commerce plugin
(`@financedistrict/medusa-plugin-agentic-commerce`). Agents pay with Stripe
Shared Payment Tokens (SPT); the store settles them through regular Stripe
PaymentIntents.

Architecture: two custom modules plus a shared helper library.

| Path | Role |
| --- | --- |
| `src/modules/stripe-agentic-payment` | Medusa payment provider (`pp_stripe_stripe`) that charges the SPT. Extends the bundled `@medusajs/payment-stripe` base class. |
| `src/modules/stripe-agentic-payment-handler` | Plugin `PaymentHandlerAdapter` (`com.stripe.payments`) that advertises card SPTs in `/.well-known/ucp` and the ACP capabilities manifest. |
| `src/lib/stripe-agentic.ts` | Shared constants and helpers (credential extraction, amount conversion, handler entry builders). Unit tests: `src/lib/__tests__/stripe-agentic.unit.spec.ts`. |

Protocol references (validated against Stripe docs as of 2026-10):

- Handler spec: https://docs.stripe.com/agentic-commerce/protocols/ucp/stripe-payments-handler
- Shared payment tokens: https://docs.stripe.com/agentic-commerce/concepts/shared-payment-tokens.md
- Handler version `2026-06-25`, preview API version `2026-09-30.preview`.

## Payment flow

1. Agent reads `/.well-known/ucp` (or `/acp/checkout_sessions` capabilities)
   and sees the `com.stripe.payments` handler with a `card` instrument whose
   credential is `stripe_payment_token`.
2. Agent creates a checkout (`POST /ucp/checkout-sessions` or
   `POST /acp/checkout_sessions`). The adapter's `prepareCheckoutPayment`
   builds and stores the handler entry; a cart total or currency change
   rebuilds it, otherwise the stored entry is reused so responses are stable.
3. Agent tokenizes the buyer's card with Stripe and completes the checkout
   (`POST /ucp/checkout-sessions/:id/complete`) with
   `payment.instruments[0]` = `{ handler_id: "stripe_payments", type: "card",
   credential: { type: "stripe_payment_token", token: "spt_..." } }`.
   The plugin funnels the token into the payment session data as
   `eip3009_authorization`.
4. The provider's `initiatePayment` sees the `spt_` credential and creates
   **and confirms** a PaymentIntent in one call:

   ```
   POST /v1/payment_intents
     amount=<smallest unit>, currency, confirm=true
     payment_method_data[shared_payment_granted_token]=spt_...
     Stripe-Version: 2026-09-30.preview
     Idempotency-Key: agent_spt_<sha256(token)[:24]>
   ```

5. On success the session maps to `CAPTURED` (`succeeded`) or `AUTHORIZED`
   (`requires_capture`); the plugin finishes the order and reports
   `transaction_reference` (PaymentIntent id) back to the agent. Declined
   cards return the pending intent with session status `ERROR` so the
   completion answers `payment_declined` and the agent can retry with
   another card.

Non-agentic checkout (storefront cards through the same provider id) is
untouched: when the session data carries no `spt_` credential the provider
delegates everything to the parent class.

## Credential keys

`stripeAgenticTokenDigest` / `delegatedStripeCredentialOf` (in
`src/lib/stripe-agentic.ts`) implement the plugin's delegation contract:

- `shared_payment_token` (any non-empty string) wins if present.
- Otherwise `eip3009_authorization` must be an `spt_`-prefixed token. Other
  values (x402/EIP-3009 authorization JSON from a different provider) are
  ignored, so sessions belonging to a payment provider this store does not
  run fall through to the normal flow instead of being mischarged.

Idempotency is keyed on the token digest, deliberately not on the payment
session id: a retried completion that reuses the same credential replays the
original PaymentIntent instead of charging twice. The PaymentIntent metadata
`agent_reference` uses the same digest and stays session-independent.

## Configuration

Everything is gated on `STRIPE_API_KEY` in `medusa-config.ts`
(`stripeConfigured`). Without a key the modules are not registered, the
plugin keeps `pp_system_default`, and local dev boots unchanged.

| Variable | Meaning |
| --- | --- |
| `STRIPE_API_KEY` | Secret key. `sk_test_`/`sk_live_` prefix also decides the advertised `environment` (`testmode`/`livemode`). |
| `STRIPE_WEBHOOK_SECRET` | Webhook signing secret for `POST /hooks/payment/stripe_stripe`. |
| `STRIPE_BUSINESS_PROFILE` | Seller Stripe profile id (`profile_*`). Agents pass it as `identity.access_token` when tokenizing cards against this store. Required before agents can actually pay. |
| `STRIPE_AGENTIC_ENVIRONMENT` | Optional override of the key-prefix derived environment. |
| `STRIPE_AGENTIC_CARD_BRANDS` | Comma-separated brands advertised in the card instrument constraints (default `visa,mastercard,amex,discover`). |
| `STRIPE_APPLE_PAY_MERCHANT_IDS` | Comma-separated Apple Pay merchant ids (`merchant.com.yourstore`); enables the `apple_pay` instrument when set. |

The plugin module receives `payment_provider_id: "pp_stripe_stripe"` and
`payment_handler_adapters: ["agenticStripePaymentHandler"]` when Stripe is
configured - the module registration key must match the plugin's resolver
name exactly.

## Status mapping and capture

| PaymentIntent status | Payment session status |
| --- | --- |
| `succeeded` | `CAPTURED` (final; the plugin's post-order capture no-ops on this state) |
| `requires_capture` | `AUTHORIZED` (manual capture, then plugin captures after order placement) |
| `canceled` | `CANCELED` |
| `requires_payment_method` (with error) | `ERROR` |
| other | `PENDING` |

`capture_method` follows the bundled provider's `capture` option (automatic
when immediate capture is enabled, manual otherwise). Refunds, cancels and
webhook-driven status changes are inherited from the parent Stripe class and
work on both flows since the provider id is unchanged.

## Webhooks

The existing Stripe webhook endpoint
(`POST /hooks/payment/stripe_stripe`) keeps working for both flows. Sandbox:

```bash
stripe listen --forward-to localhost:9000/hooks/payment/stripe_stripe
```

## Testing without an agent platform

Sandbox: mint an SPT the way Stripe's test helpers do, then drive the UCP
endpoints yourself. This exact flow was verified end to end against the
running backend: checkout -> complete -> real `pi_...` PaymentIntent ->
order with `transaction_reference`.

All UCP request headers required by the plugin: `UCP-Agent`
(`profile="https://agent.example/profile"`), `Request-Id`, `Idempotency-Key`
(mutating requests), and `UCP-Session-Secret` on cart/checkout mutations
(returned as a response header when the session was created).

```bash
# 1. Mint a sandbox SPT (card + 20.00 EUR limit, 30 min validity). Both
#    usage_limits.currency/max_amount AND usage_limits.expires_at are required
#    - the helper rejects the request without expires_at.
curl https://api.stripe.com/v1/test_helpers/shared_payment/granted_tokens \
  -u "$STRIPE_API_KEY:" \
  -H "Stripe-Version: 2026-09-30.preview" \
  -d payment_method=pm_card_visa \
  -d "usage_limits[currency]=eur" \
  -d "usage_limits[max_amount]=2000" \
  -d "usage_limits[expires_at]=$(date -v +30M +%s)"
```

# 2. Create a UCP checkout session (save the UCP-Session-Secret response
#    header), then complete it.
#
#    Credential slot note (plugin v1.1.6): the UCP complete route funnels the
#    credential string it reads from `instruments[0].credential.authorization`
#    into the payment session data, so the SPT rides there. Stripe spec agents
#    send `credential.token`; the ACP complete route accepts that shape, while
#    the UCP route needs `authorization` with this plugin version.
curl -s -X POST "http://localhost:9000/ucp/checkout-sessions/<id>/complete" \
  -H "Content-Type: application/json" \
  -H 'UCP-Agent: profile="https://agent.example/profile"' \
  -H "Request-Id: req_1" \
  -H "Idempotency-Key: idem_1" \
  -H "UCP-Session-Secret: <from create>" \
  -d '{"payment": {"instruments": [{"id": "instr_1", "handler_id": "stripe_payments",
       "type": "card", "selected": true,
       "credential": {"type": "stripe_payment_token", "authorization": "<spt_...>"}}]}}'

# 3. The PaymentIntent appears on the Stripe Dashboard and the UCP order
#    response reports payment.transaction = pi_... (payment.status reflects
#    the capture state). Verify the metadata agent_reference digest matches.

Checklist for a real agent integration: the seller profile
(`STRIPE_BUSINESS_PROFILE`) must exist, agentic commerce must be enabled on
the Stripe account, and the agent platform needs an approved orchestrated
commerce agreement (OCA) with the seller.

Run the unit tests:

```bash
cd apps/backend && pnpm run test:unit
```

## Known limitations

- Deep imports of `@medusajs/payment-stripe/dist/...` produce two
  `@medusajs/import-from-framework-not-internal` lint warnings. There is no
  public export of `StripeBase` (subclassing it is the only way to inherit
  storefront behavior), so these are accepted; no rule is disabled.
- Card SPTs only. The `apple_pay` instrument is advertised when configured,
  but an Apple Pay completion submits a `pk_payment_token`, which this
  provider does not charge - such a session falls through to the normal
  storefront flow. Do not enable `STRIPE_APPLE_PAY_MERCHANT_IDS` until you
  intend to accept Apple Pay through a separate flow.
- The `shared_payment_granted_token` parameter is preview-only
  (`Stripe-Version: 2026-09-30.preview`); the provider pins a second Stripe
  client to that version so the storefront flow keeps the platform default
  version. Promote the version only after Stripe publishes GA support.
- Agent card tokenization (`https://commerce.stripe.com/api/ucp/tokenize`) is
  account-gated until the agent account has Agentic Commerce Suite onboarding
  and a confirmed OCA (probed with a test key: 404 `not_found` without ACS
  enrollment; the endpoint rejects stripe-version headers in ACP mode). In
  sandbox, mint SPTs with the test helper instead - Stripe's own seller guide
  prescribes the test helper ("without an agent") for sandbox integration
  tests, and the token is identical from that point on. Keep the integration
  behind a payment-source adapter so the live tokenize path is a drop-in once
  enrolled.
- SPTs expire one hour after Stripe issues them unless the agent sets
  `usage_limits.expires_at`; sessions completed late are declined by Stripe
  and surface as `payment_failed`.
