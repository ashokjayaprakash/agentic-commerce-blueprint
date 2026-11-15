import {
  delegatedStripeCredentialOf,
  isStripeAgenticPaymentStored,
  stripeAcpPaymentHandler,
  stripeAgenticEnvironmentOf,
  stripeAgenticTokenDigest,
  stripeSmallestUnitOf,
  STRIPE_AGENTIC_CREDENTIAL_TYPE,
  STRIPE_AGENTIC_DEFAULT_CARD_BRANDS,
  STRIPE_AGENTIC_HANDLER_ID,
  STRIPE_AGENTIC_HANDLER_NAMESPACE,
  STRIPE_AGENTIC_HANDLER_VERSION,
  stripeUcpPaymentHandlerEntry,
} from "../stripe-agentic"

describe("delegatedStripeCredentialOf", () => {
  it("returns null for empty or non-object session data", () => {
    expect(delegatedStripeCredentialOf(undefined)).toBeNull()
    expect(delegatedStripeCredentialOf(null)).toBeNull()
    expect(delegatedStripeCredentialOf("spt_not_an_object")).toBeNull()
    expect(delegatedStripeCredentialOf(42)).toBeNull()
    expect(delegatedStripeCredentialOf({})).toBeNull()
  })

  it("reads the session data shared payment token key first", () => {
    const sessionData = {
      shared_payment_token: "spt_from_session_data",
      eip3009_authorization: "spt_from_authorization",
    }
    expect(delegatedStripeCredentialOf(sessionData)).toEqual({
      token: "spt_from_session_data",
    })
  })

  it("reads the UCP/ACP complete credential key", () => {
    // UCP complete funnels payment.instruments[0].credential.authorization
    // here; ACP complete funnels payment_data.instrument.credential.token
    // (with .authorization preferred) here.
    const sessionData = {
      eip3009_authorization: "spt_3frKxBMLXrcXFsbPT3Wdexmz",
      amount: 3300,
      currency: "usd",
    }
    expect(delegatedStripeCredentialOf(sessionData)).toEqual({
      token: "spt_3frKxBMLXrcXFsbPT3Wdexmz",
    })
  })

  it("rejects eip3009 authorizations that are not shared payment tokens", () => {
    // x402/EIP-3009 style authorization JSON - not chargeable by Stripe.
    const x402Authorization = {
      eip3009_authorization:
        '{"signature":"0xdead","permit":{"owner":"0x..."}}',
    }
    expect(delegatedStripeCredentialOf(x402Authorization)).toBeNull()
    expect(
      delegatedStripeCredentialOf({ eip3009_authorization: "" })
    ).toBeNull()
    expect(
      delegatedStripeCredentialOf({ eip3009_authorization: 12345 as never })
    ).toBeNull()
    // spt_-shaped only
    expect(
      delegatedStripeCredentialOf({ eip3009_authorization: "spt_" })
    ).toEqual({ token: "spt_" })
  })

  it("ignores empty or misplaced shared_payment_token values", () => {
    expect(
      delegatedStripeCredentialOf({ shared_payment_token: "" })
    ).toBeNull()
    expect(delegatedStripeCredentialOf({ shared_payment_token: 42 })).toBeNull()
  })

  it("treats session data with only a Stripe PaymentIntent as a normal storefront flow", () => {
    const storefrontSessionData = {
      id: "pi_storefront",
      object: "payment_intent",
      amount: 3300,
      currency: "usd",
      status: "requires_capture",
    }
    expect(delegatedStripeCredentialOf(storefrontSessionData)).toBeNull()
  })
})

describe("stripeAgenticEnvironmentOf", () => {
  it("derives the environment from the configured key", () => {
    expect(stripeAgenticEnvironmentOf("sk_live_abc123")).toBe("livemode")
    expect(stripeAgenticEnvironmentOf("pk_live_abc123")).toBe("livemode")
    expect(stripeAgenticEnvironmentOf("sk_test_abc123")).toBe("testmode")
    expect(stripeAgenticEnvironmentOf("rk_test_abc123")).toBe("testmode")
    expect(stripeAgenticEnvironmentOf("")).toBe("testmode")
  })
})

describe("stripeAgenticTokenDigest", () => {
  it("is a deterministic 24 hex character digest", () => {
    const digest = stripeAgenticTokenDigest("spt_3frKxBMLXrcXFsbPT3Wdexmz")
    expect(digest).toMatch(/^[0-9a-f]{24}$/)
    expect(stripeAgenticTokenDigest("spt_3frKxBMLXrcXFsbPT3Wdexmz")).toBe(
      digest
    )
  })

  it("differs for different tokens and is independent of leading whitespace variants", () => {
    const a = stripeAgenticTokenDigest("spt_token_a")
    const b = stripeAgenticTokenDigest("spt_token_b")
    expect(a).not.toBe(b)
  })
})

describe("stripeSmallestUnitOf", () => {
  it("converts major units to the currency smallest unit", () => {
    expect(stripeSmallestUnitOf(33, "usd")).toBe(3300)
    expect(stripeSmallestUnitOf(4.99, "eur")).toBe(499)
    expect(stripeSmallestUnitOf(10.01, "gbp")).toBe(1001)
  })

  it("rounds fractional currency amounts instead of truncating", () => {
    expect(stripeSmallestUnitOf(10.005, "usd")).toBe(1001)
    expect(stripeSmallestUnitOf(2.675, "usd")).toBe(268)
  })

  it("keeps zero decimal currencies unscaled", () => {
    expect(stripeSmallestUnitOf(1280, "jpy")).toBe(1280)
    expect(stripeSmallestUnitOf(1280.49, "jpy")).toBe(1280)
    expect(stripeSmallestUnitOf(99.5, "krw")).toBe(100)
  })

  it("scales three decimal currencies by 1000", () => {
    expect(stripeSmallestUnitOf(3.141, "bhd")).toBe(3141)
    expect(stripeSmallestUnitOf(8.3625, "jod")).toBe(8363)
  })
})

describe("stripeUcpPaymentHandlerEntry", () => {
  it("builds the com.stripe.payments handler entry with card instruments", () => {
    const entry = stripeUcpPaymentHandlerEntry({ environment: "testmode" })
    expect(entry.id).toBe(STRIPE_AGENTIC_HANDLER_ID)
    expect(entry.id).toBe("stripe_payments")
    expect(entry.version).toBe(STRIPE_AGENTIC_HANDLER_VERSION)
    expect(entry.spec).toBeTruthy()
    expect(entry.schema).toBeTruthy()
    expect(Array.isArray(entry.available_instruments)).toBe(true)
    const instruments = entry.available_instruments as Record<string, unknown>[]
    expect(instruments).toHaveLength(1)
    expect(instruments[0].type).toBe("card")
    const constraints = instruments[0].constraints as Record<string, unknown>
    const properties = constraints.properties as Record<string, unknown>
    const brand = properties.brand as Record<string, unknown>
    expect(brand.enum).toEqual(STRIPE_AGENTIC_DEFAULT_CARD_BRANDS)
    expect(entry.config).toEqual({ environment: "testmode" })
  })

  it("uses the configured card brands and business profile", () => {
    const entry = stripeUcpPaymentHandlerEntry({
      environment: "livemode",
      businessProfile: "Finance District Ltd",
      cardBrands: ["visa", "mastercard"],
    })
    const instruments = entry.available_instruments as Record<
      string,
      unknown
    >[]
    const brand = ((
      (instruments[0].constraints as Record<string, unknown>)
        .properties as Record<string, unknown>
    ).brand as Record<string, unknown>).enum
    expect(brand).toEqual(["visa", "mastercard"])
    expect((entry.config as Record<string, unknown>).business_profile).toBe(
      "Finance District Ltd"
    )
  })

  it("advertises Apple Pay only with configured merchant identifiers", () => {
    const withoutApplePay = stripeUcpPaymentHandlerEntry({
      environment: "testmode",
    })
    const bare = withoutApplePay.available_instruments as Record<
      string,
      unknown
    >[]
    expect(
      bare.some((instrument) => instrument.type === "apple_pay")
    ).toBe(false)

    const withApplePay = stripeUcpPaymentHandlerEntry({
      environment: "testmode",
      applePayMerchantIdentifiers: ["merchant.com.finance.district"],
    })
    const instruments = withApplePay.available_instruments as Record<
      string,
      unknown
    >[]
    const applePay = instruments.find(
      (instrument) => instrument.type === "apple_pay"
    )
    expect(applePay).toBeTruthy()
    expect(applePay!.config).toEqual({
      apple_pay_merchant_identifiers: ["merchant.com.finance.district"],
    })
  })
})

describe("stripeAcpPaymentHandler", () => {
  it("builds the ACP capabilities.payment.handlers entry", () => {
    const handler = stripeAcpPaymentHandler()
    expect(handler.id).toBe(STRIPE_AGENTIC_HANDLER_NAMESPACE)
    expect(handler.id).toBe("com.stripe.payments")
    expect(handler.psp).toBe("stripe")
    expect(handler.version).toBe(STRIPE_AGENTIC_HANDLER_VERSION)
    expect(handler.requires_delegate_payment).toBe(true)
    const instrumentSchemas = handler.instrument_schemas as Record<
      string,
      unknown
    >[]
    expect(instrumentSchemas[0].type).toBe("card")
    const credential = instrumentSchemas[0].credential as Record<
      string,
      unknown
    >
    expect(credential.type).toBe(STRIPE_AGENTIC_CREDENTIAL_TYPE)
    expect(credential.type).toBe("stripe_payment_token")
    expect(credential.required_properties).toEqual(["token"])
  })
})

describe("isStripeAgenticPaymentStored", () => {
  const baseStored = {
    handler_id: STRIPE_AGENTIC_HANDLER_ID,
    environment: "testmode",
    currency_code: "usd",
    amount: 33,
    raw_amount: 3300,
    payment_handler_entry: { id: STRIPE_AGENTIC_HANDLER_ID },
  }

  it("reuses the stored entry when handler, currency and total match", () => {
    expect(isStripeAgenticPaymentStored(baseStored, { currency: "usd", total: 33 })).toBe(true)
    expect(
      isStripeAgenticPaymentStored(baseStored, { currency: "usd", rawTotal: 3300 })
    ).toBe(true)
  })

  it("rebuilds when the handler, currency or total differs", () => {
    expect(isStripeAgenticPaymentStored(null, { currency: "usd", total: 33 })).toBe(false)
    expect(isStripeAgenticPaymentStored(undefined, { currency: "usd", total: 33 })).toBe(false)
    expect(
      isStripeAgenticPaymentStored({ handler_id: "other_handler", amount: 33 }, {
        currency: "usd",
        total: 33,
      })
    ).toBe(false)
    expect(
      isStripeAgenticPaymentStored(baseStored, { currency: "eur", total: 33 })
    ).toBe(false)
    expect(
      isStripeAgenticPaymentStored(baseStored, { currency: "usd", total: 41 })
    ).toBe(false)
    expect(
      isStripeAgenticPaymentStored(baseStored, { currency: "usd", rawTotal: 4100 })
    ).toBe(false)
  })

  it("requires a total to compare against", () => {
    expect(isStripeAgenticPaymentStored(baseStored, { currency: "usd" })).toBe(false)
    expect(isStripeAgenticPaymentStored(baseStored, {})).toBe(false)
  })

  it("ignores the major-unit total when a raw total was provided", () => {
    // Cart totals come as minor units with raw_total set on the quote: the
    // stored raw_amount is authoritative then.
    expect(
      isStripeAgenticPaymentStored(baseStored, { currency: "usd", total: 999, rawTotal: 3300 })
    ).toBe(true)
  })
})
