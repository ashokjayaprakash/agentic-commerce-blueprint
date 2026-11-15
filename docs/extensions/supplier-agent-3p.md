# Third-party supplier agent (external, supplier role)

Purpose: an external agent run by a supplier that quotes prices, confirms availability and accepts purchase orders.

Template extension point: registry entry `agents/supplier-3p.json` (external, supplier, a2a, placeholder), identified
with web-bot-auth like other external agents; protocol details in a2a.md.

Storyline implements: the supplier's catalog/pricing, a stub or simulated supplier agent for demos, and the mapping of
supplier quotes onto the merchant's products and pack sizes.

Open questions:
- Real third party or a simulated one shipped with the storyline?
- Trust: how the store verifies the supplier and what it may be told about stock and customers.
- Order/quote message shapes and how disputes or partial fills are handled.
- Payment between merchant and supplier (outside the shopper payment adapter?).
