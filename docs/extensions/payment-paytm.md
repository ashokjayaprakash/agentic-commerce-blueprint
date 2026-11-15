# Payment adapter: Paytm

Purpose: take INR payments in India (UPI, cards, wallets) for a kirana-style storyline.

Template extension point: the payment adapter interface (`payment` in `storyline.json`, currently "stripe" | "manual").
Adding "paytm" means a new adapter behind that interface; the agent's policy caps and trust rules stay unchanged.

Storyline implements: selecting the adapter, merchant credentials via env vars, INR price display.
Move the adapter into the template once a second storyline uses it.

Open questions:
- Sandbox access: is a Paytm test merchant account available?
- UPI flow: collect (VPA push) vs intent/QR; how the agent hands this to the shopper.
- Callback/webhook signing and checksum verification; idempotency.
- RBI additional-factor-of-authentication rules for card/UPI and saved credentials; recurring mandates.
- Refund and partial-refund API mapping onto returns.
