---
name: new-storyline
description: Create a new storyline (store, agent persona, region, catalog fixtures, smoke steps) from a short brief, seed it and run the smoke check on a worktree slot. Use when asked to add a new use case or storefront on this template.
---

# New storyline

## Input brief (ask for anything missing, otherwise propose defaults)

- Use case (one line) and store name, agent name
- Persona tone and language
- Region name, countries, currency, locale
- Payment adapter: `stripe` or `manual`
- Catalog size, categories, pack sizes (e.g. 500 g / 1 kg)

## Steps

1. Pick an id `<usecase>-<currency>` (e.g. `kirana-inr`). Work in a worktree slot, not on main.
2. Create `storylines/<id>/storyline.json` with the fields in `packages/core/src/storyline.ts`: `id`, `brand`
   (storeName, agentName, persona, optional colors), `region` (name, currencyCode, countries as 2-letter codes, locale),
   `payment`, `fixtures: "./fixtures"`, `smoke: { productQuery }`. The persona does not mention the currency.
3. Create `fixtures/catalog.json` and `fixtures/customers.json`. Follow `storylines/kirana-inr` as the reference
   example for the exact shape. In short:
   - catalog: categories, and products with title, description, handle, category, `options` (e.g. Pack size) and
     `variants` (title, sku, option values, prices in minor units of the currency, stock quantity).
   - customers: a demo shopper or two with name, email, an address in the region.
   - Data must be realistic and consistent with the brief: local product names, plausible prices and pack sizes,
     unique handles and SKUs, every variant has a price and stock.
4. Create `smoke.md`: happy-path steps for this storyline (search for `smoke.productQuery`, add to cart, check out).
5. Run, on this worktree's slot:
   - `STORYLINE=<id> scripts/act seed`
   - `STORYLINE=<id> scripts/act run all`
   - `STORYLINE=<id> scripts/act smoke`
6. Report: files created, seed and smoke output, anything that failed or was assumed. If a catalog needs something the
   fixture shape cannot express, stop and say so; do not change template code in this skill.

Add a line to `docs/decisions.md` only if you made a placement choice (see `template-or-storyline`).
