# Run log

## A1 — Import + baseline (2026-11-15)

**Imported:** tracked files of `agentic-commerce-blueprint` at commit af3a362 (branch `task/A1-import`), own database `act_template` on dtc-postgres (localhost:5434).

**H1 note:** besides the env copy and the DB name, H1 must also set `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY` in `apps/storefront/.env` to the new database's publishable key. The key is per database; the blueprint's key gives `A valid publishable key is required` (V5/V6 fail) on a fresh DB.

**Setup order for an empty DB** (this becomes `act seed`), from `apps/backend`:
1. `pnpm exec medusa db:migrate`
2. `pnpm exec medusa exec ./src/scripts/better-auth-migrate.ts`
3. `pnpm exec medusa exec ./src/scripts/seed-agent-clients.ts`
4. `pnpm exec medusa exec ./src/scripts/seed-policy-caps.ts`
5. Boot the backend (`pnpm run backend:dev`): search indexes are seeded and the active version set on start. Catalog seeds run before this fail with `Search index "product" has no active version yet`.
6. `seed-demo-products.ts` (the migration's `initial-data-seed` leaves an empty catalog)
7. `seed-mira-catalog.ts`
8. `seed-demo-customer.ts`
9. `seed-return-orders.ts` (each run adds two orders; this baseline ran it twice, so 4 returnable orders)

`db:migrate:search` is not needed; it reports up-to-date.

**Checks** (`act` does not exist until A2, so V2/V15-V17 use the underlying commands, labelled pre-A2):

| ID | Result | Evidence |
| --- | --- | --- |
| V1 | pass | `pnpm install` done |
| V2 | n/a until A2 | no `act preflight` yet |
| V3 | pass | health 200, storefront `/.well-known/ucp` 200 |
| V4 | pass | backend `/.well-known/ucp` and `acp.json` 200 |
| V5 | pass | `/store/products?limit=1` returns Jogger Sweatpants (after the publishable key fix) |
| V6 | pass | `catalog/search` "shirt" returns products (after the key fix) |
| V7 | pass | all 8 endpoints 200 |
| V8 | pass | `/oauth/ok` 200 |
| V9 | pass | log `decision principal=anonymous`; body `{"type":"anonymous_checkout"}` |
| V10 | pass | cart, checkout, order `order_01M7E9CVB1PFKYHE2SPX6Y312C`; log `decision principal=verified` |
| V11 | deferred | eval case `purchase-and-order-status` fails: agent reaches `ready_for_complete`, but the pay step needs Stripe's card field, so no order and `getOrder` finds none. Needs browser, deferred to Gate B |
| V12 | deferred | no eval case for returns; needs browser, deferred to Gate B |
| V13 | deferred | PDA, Gate B |
| V14 | open | `/agent/spend` works (200) but returns `spent_minor: 0` for `reference-buyer-agent@example.com` after the V10 order, and 0 for `eval@example.com`. No agent order was placed by the shopper agent, and whether the buyer-agent order counts is unverified |
| V15 | pass (pre-A2: `pnpm run test:unit`) | 21/21 |
| V16 | pass (pre-A2) | `test:integration:http`: `stripe-agentic-ucp.e2e` 1/3 (equals baseline). `test:integration:modules`: "No tests found" (no module tests in the blueprint) |
| V17 | partial (pre-A2) | backend lint 0 errors (7 warnings); storefront lint 16 errors (equals baseline), 30 warnings; storefront `tsc --noEmit` clean; backend `tsc --noEmit` has 4 errors (see below) |

**Differences from the blueprint baseline / open items**
- Backend `tsc --noEmit`: 4 errors, so V17's "tsc clean" is not met. They are in `integration-tests/http/stripe-agentic-ucp.e2e.spec.ts` (lines 196, 335, 336) and `src/scripts/seed-demo-customer.ts` (line 36, `has_account`). Pre-existing in the imported code; no product code changed.
- Unit 21/21, e2e 1/3, backend lint 0 errors and storefront lint 16 errors all match the baseline.
- The skill's setup order does not work on an empty DB (see the setup order above).
- V14 is unverified (see the table).

Logs are in `.factory/logs/` (gitignored).
