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

## A2 — act scripts (2026-11-15)

**Changed:** new `scripts/act` (dispatcher, `act help` reads each script's line-2 comment), `scripts/_lib.sh` (slot claim in `$(git common dir)/act-slots/N`, ports, DB name, per-service env), and `act-slots`, `act-preflight`, `act-run`, `act-seed`, `act-check`, `act-test`, `act-smoke`, `act-setup`, `act-statusline`. No other files touched.

**Design notes**
- `act run` sources the main checkout's `apps/<svc>/.env` into the child process only, then exports the slot overrides (PORT, DATABASE_URL db name, STORE/AUTH/ADMIN_CORS, PUBLIC_ORIGIN, STOREFRONT_URL, NEXT_PUBLIC_MEDUSA_BACKEND_URL, NEXT_PUBLIC_BASE_URL, BACKEND_URL for the buyer agent). Slot N>0 reads its DB's publishable key via `docker exec dtc-postgres psql` into a variable (never printed).
- Backend starts with `pnpm exec medusa develop` (PORT env), storefront with `pnpm exec next dev -p <port>`. Logs in `.factory/logs/<service>.log`, pids in `.factory/logs/<service>.pid`.
- `act seed` follows the A1 order; it boots the backend itself and waits for `[Search] Seeded "product"` (continues after 90 s if the line never shows, e.g. on a rerun). Each rerun adds two return orders.
- `act smoke` V10: the buyer agent reads `../../backend/.env` for the Stripe key, which a worktree lacks; smoke symlinks the main checkout's file for the run and removes it after. The agent's key-directory port is fixed at 8787 (seeded in the agent registry), so V10 cannot run on two slots at the same moment.
- A fresh worktree needs `act setup` (pnpm install) before `act seed`.

**Checks**

| ID | Result | Evidence |
| --- | --- | --- |
| V2 | pass (partial) | `act preflight` exit 0 on slot 0; the `STORYLINE=nope` failure is a TODO until B1 (no loader yet) |
| V3-V10 | pass | `act smoke` 17/17 on slot 0 and on slot 1 |
| V15 | pass | `act test` 21/21 |
| V17 | pass | `act check`: backend lint 0 errors, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4) |
| V20a | pass | worktree slot 1: `act seed` built `act_template_1`; `act run all` on 9001/8001 while slot 0 ran on 9000/8000; `act smoke` passed on both |

**Open**
- `apps/mcp` is a stdio server with no listening port, so `act run mcp` only prints a note (port 7000+N is reserved, unused).
- Storyline validation in `act preflight` is a TODO for B1.
- `act test all` runs `test:integration:http` only (the modules suite finds no tests).
- DB `act_template_1` was left in place.

## A3 — Hooks and shared settings (2026-11-15)

**Changed:** new `.githooks/pre-commit`, `.githooks/pre-push`, `.claude/hooks/format-on-edit.sh`, `.claude/hooks/no-push.sh`, `.claude/settings.json`. `act setup` already sets `core.hooksPath` (unchanged). `.claude/settings.local.json` is ignored and `.mcp.json` is tracked (both verified).

**Design notes**
- pre-commit runs eslint and `prettier --check` per app from the app dir, so each app uses its own prettier version and config. Gitleaks runs first (`git --pre-commit --staged`, fallback `protect`). Env and docs checks only warn. `SKIP_ACT_HOOKS=1` skips everything.
- `settings.json` references `ledger-on-session-end.sh`, which A5 creates.

**Checks**

| Check | Result |
| --- | --- |
| scratch .ts with prettier issue | pre-commit exit 1; after fix exit 0; scratch commit reset away |
| no-push.sh | `git push origin main` and `git -C /x push` exit 2; `git status` exit 0 |
| format-on-edit.sh on a real .ts file | exit 0 |
| `jq . .claude/settings.json` | parses |
| act-statusline with sample JSON | prints a line |

**Open**
- H2: run `claude plugin install medusa-dev@medusa --scope project` once per clone.
- The settings keys were used as given; not re-verified against the docs here.

## A4 — Claude setup in the repo (2026-11-15)

**Changed:** `CLAUDE.md` (testing rule pointed at `docs/TRD.md`/`TASKS.md`, working rules added), `AGENTS.md` (Medusa guidance kept; directory structure, act commands, storyline boundaries and placement rules, worktrees and slots added; blueprint-only references removed), `.claude/agents/implementer.md` and `tester.md` (rewritten for this repo), `.claude/agents/code-reviewer.md` and `design-reviewer.md` (copied from the user's agents, model opus, retargeted at `docs/TRD.md`/`TASKS.md`, external tooling references removed), `.claude/skills/boot-and-test/SKILL.md` (rewritten around `act`; PDA flow, V11/V12 browser flows, baselines, restart notes, log-grep tip kept), `docs/RUNLOG.md`.

**Decision:** the user's `trd` and `ship-check` skills are not copied; not needed for this template.

**Checks**
- Forbidden-reference grep over `CLAUDE.md`, `AGENTS.md`, `.claude/`: no hits.
- All four agent files have name, description, model, tools frontmatter; the skill has name, description.

**Open:** the skill's section 4/5 PDA and browser flows are untested in the template (V11-V13 are Gate B). Skill mentions `act ledger` nowhere (A5).

## A5 — Factory ledger

**Files:** `scripts/act-ledger`, `.claude/hooks/ledger-on-session-end.sh`, `.factory/prices.json`, `.factory/sessions.json`, `docs/LEDGER.md`, `.gitignore` (`.factory/ledger.jsonl`), this entry.

**Attribution rules (in order)**
1. Transcripts in folders for this repo or `.worktrees/*` (folder name = path with `/` and `.` as `-`): task = `task/<ID>-...` in `gitBranch`, otherwise `main`.
2. Subagent files anywhere under `~/.claude/projects` whose `.meta.json` description starts with a task ID (`P\d` or `[A-E]\d+`) go to that ID.
3. Main transcripts of sessions in `.factory/sessions.json` go to `ORCH` (planning and orchestration).
Everything else is ignored. Records before `--since` (default 2026-11-15) are dropped; API responses are de-duplicated by message id + request id. Phase = first letter of the ID (`orchestrator` for ORCH).

**Notes**
- `.factory/ledger.jsonl` is gitignored and rewritten each run; `docs/LEDGER.md` is committed and regenerated (only the generated-at line and rows of still-running sessions change between runs).
- Haiku cache-read price (0.01) is not in the given table; set to 0.1 x input. Price tiering above 100K prompts is ignored.
- `act help` prints an empty description for `ledger`: its line-2 comment starts with `//` (Node), but `scripts/act` only strips `#`. Fix in `scripts/act` (outside A5 scope).

**Result:** first run: 7 rows, 106 requests, about $4.70 estimated (ORCH opus $3.28, A1 $0.51, A2 $0.47; A3-A5 in progress).

## Gate A (2026-11-15)

Slot 0 = main, slot 1 = `.worktrees/gateA` (scratch/gateA, DB `act_template_1` reused). Both slots ran at the same time.

| Check | Slot 0 | Slot 1 |
| --- | --- | --- |
| V2 `act preflight` | pass (exit 0) | not run (slot 0 preflight only) |
| V3-V10 `act smoke` | all pass | all pass |
| V3-V10 `act smoke` while the other slot ran | pass (re-run with slot 1 up) | pass (with slot 0 up) |
| V15 `act test` | pass, unit 21/21 | not run |
| V17 `act check` | pass: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4) | not run |
| V20a two checkouts at once | pass: ports 9000/8000 and 9001/8001, DBs `act_template` / `act_template_1`, `act slots` listed both | pass |
| V20b `act ledger` | pass: rows for ORCH, A1-A5; 129 requests = 29+21+15+11+6+47; $5.77 (rows sum to $5.78, rounding) | n/a |

Cleanup: both slots stopped, worktree and scratch branch removed, `act slots --prune` marked slot 1 pruned.

Services (stopped after the gate):
- backend → http://localhost:9000 · storyline=fashion-eur · slot=0 · branch=main
- storefront → http://localhost:8000 · storyline=fashion-eur · slot=0 · branch=main
- backend → http://localhost:9001 · storyline=fashion-eur · slot=1 · branch=scratch/gateA
- storefront → http://localhost:8001 · storyline=fashion-eur · slot=1 · branch=scratch/gateA

## AF — Phase A review fixes

Date 2026-11-15. B-1/B-2 were already fixed on main.
- Fixed: B-3, B-4 (`scripts/act-run`), B-5 (`scripts/_lib.sh`), B-6, B-7 (`scripts/act-check`), B-8/B-9, G-2
  (`scripts/act-ledger`), B-10 (`format-on-edit.sh`), B-11 (CLAUDE.md, implementer agent; LEDGER.md stays unstaged),
  B-12/B-13 (`no-push.sh`), G-1 (`settings.json`), G-3, G-5, G-7 (TASKS.md), M-1, M-3, B-14 (AGENTS.md), M-4 (boot-and-test).
- Skipped: B-15, G-4, G-6, over-engineering notes.
- Checks: `act check` exit 0 (baseline), `act test` 21 passed, `act ledger` shows Elapsed/Sessions, A-gate and AF rows;
  no-push: commit message mentioning push 0, `git push` 2, `git -C x push` 2.

## B1 — Storyline loader (2026-11-15)

Changed: `packages/core/` (`@act/core`: zod `storylineSchema`, `Storyline`, `loadStoryline()`, agent registry schema; tsc to `dist/` via `build`/`prepare`), `storylines/fashion-eur/{storyline.json,smoke.md,fixtures/.gitkeep}`, `pnpm-workspace.yaml` (`packages/*`), `apps/{backend,storefront}/package.json` (`@act/core` workspace dep), `pnpm-lock.yaml`, `apps/backend/src/lib/storyline.ts`, `apps/storefront/src/lib/storyline.ts`, `apps/storefront/src/lib/util/site.ts` (`STORE_NAME` from the manifest, same value), `apps/backend/medusa-config.ts` (boot log `storyline=<id>`), `scripts/act-preflight` (storyline check), `docs/decisions.md` (new).

Checks (slot 1): `act preflight` pass incl. `✓ storyline: fashion-eur`; `STORYLINE=nope act preflight` exit 1 with the error listing available ids; backend log shows `storyline=fashion-eur`; `act smoke` V3-V10 all pass; `act test` unit 21/21; `act check` backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4).

Open: a Medusa project-level `src/loaders` dir is not loaded by Medusa 2.22, so the boot log lives in `medusa-config.ts`. ESLint `no-restricted-imports` deferred (see decisions.md).

## B2 — Brand and persona

2026-11-15, branch `task/B2-brand`.

- Storefront: store and agent names, page titles, placeholders and aria labels now come from `storyline.brand`
  (server: `STORE_NAME`/`AGENT_NAME` in `src/lib/util/site.ts`; client: new `src/modules/assistant/brand.tsx`
  `BrandProvider`/`useBrand`, mounted in `(main)/layout.tsx` and a new `app/oauth-ui/layout.tsx`).
- Assistant prompt (`app/api/assistant/route.ts`): identity line is `Your name is <agentName>. <persona>`; rest unchanged.
- Backend: `poppy.json`, `openapi.json`, `lib/returns.ts` use the storyline; no scripts touched.
- Renames: Tailwind `mira` palette to `brand` (primary/accent from `storylines/<id>/storyline.json`, literals as
  fallback), `AskMiraButton` to `AskAgentButton`, event `assistant:open`, test ids `*-ask-agent`.
- Logo: none hardcoded, skipped. Persona text in `fashion-eur` still says "Medusa store ... EUR" (data, B3/B5).
- Checks: `act check` ok (lint 16/16, tsc 0/4); `act smoke` all pass (V10 failed once on first run, passed on rerun);
  with agentName "Nova" the home page shows "Ask Nova" and the assistant replied "I am Nova ..."; JSON reverted;
  `grep -i mira` in src (excluding scripts/tests) has no hits.
- Open: `act-seed` and `src/scripts/seed-mira-catalog.ts` keep the name (B5). Other docs/evals not scanned for the
  old test ids.

## B3 — Currency and locale

2026-11-15. Currency and locale now come from the cart/checkout resource (fallback: storyline region).

- Storefront: `lib/util/money.ts` (`formatMoney`), `lib/ai/tools.ts` (assertEur and the € formatter removed), `app/api/assistant/route.ts`, `purchase-ready/route.ts`, `modules/assistant/components/cards.tsx`, `modules/layout/policy-lines.ts`, `lib/search-client.ts`, `next.config.js` (inlines `NEXT_PUBLIC_STORE_CURRENCY`/`_LOCALE`).
- Backend: new `src/lib/money.ts`, `lib/returns.ts`, `lib/poppy/operations.ts`, `api/poppy/api/products/route.ts`, `api/poppy/openapi.json/route.ts`, `search/helpers/pricing.ts`, `scripts/seed-policy-caps.ts`.
- `storylines/fashion-eur/storyline.json`: persona no longer says "EUR" (route.ts appends the currency code); `docs/decisions.md`.
- Merged main (B2) into the branch; conflicts in route.ts, cards.tsx, decisions.md resolved keeping both sides.
- Checks: act setup/seed/run all OK; smoke 17 pass; act test 21 pass; act check: lint at baseline, tsc clean after merge fix; V18b: only `seed-mira-catalog.ts` hit (scripts/ left for B5) plus the manifest itself.
- EUR rendering: en-US + EUR gives "€69.00", same as before (checked with Intl).
- Open: eval case purchase-and-order-status FAILED twice on the local model (qwen3.6 via OLLAMA_MODEL, AGENT_AUTONOMY_LEVEL=L2): searchCatalog "Medusa sweatshirt" returned nothing and the payment-method step 400'd, so it never reached ready_for_complete. Not reachable without a capable model; not currency-related as far as seen.
- Open: `AGENT_MAX_*_EUR` env names unchanged; pre-commit warns NEXT_PUBLIC_STORE_* aren't in .env.template (inlined by next.config, not env).
## B4 — Payment adapter (2026-11-15)

Flow today: (1) the buyer enters a card in Stripe Elements; `/api/assistant/payment-method` -> `grantConsent` records a `payment_consent` (pm_ id) via backend `/agent/consents`. (2) `purchase` -> `confirmPurchase` re-reads the checkout and checks the quoted total against the consent. (3) `mintToken` creates a one-purchase Stripe Shared Payment Token. (4) `/ucp/checkout-sessions/:id/complete` with that token; the backend plugin settles through `pp_stripe_stripe` (`medusa-config.ts`: stripe provider + handler only when `STRIPE_API_KEY`, else system provider). (5) `markConsentUsed` makes the consent single-use; human checkout uses Medusa's Stripe Elements and `/api/payment-return`.

Changed: new `apps/storefront/src/lib/payment/{index,shared,stripe,manual}.ts`; `apps/storefront/src/lib/ai/tools.ts` (grantConsent/confirmPurchase call the adapter; mintToken moved to stripe.ts); `app/api/assistant/{payment-method,purchase-ready}/route.ts`; `modules/assistant/components/{cards,chat}.tsx` (ManualPayCard); `lib/data/payment.ts` (manual -> system provider only); `apps/backend/medusa-config.ts`; `docs/decisions.md`. `main` (B2) merged in cleanly; renamed `mira-` classes in my new card.

Checks (slot 1): `act check` backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4); `act smoke` all pass after the merge and again with `payment: "manual"` (backend boots on the system provider, V10 passes, `purchase-ready` reports `payment: manual`); `act test` 21/21.

Open: the eval case `purchase-and-order-status` fails before any payment code on this slot, with both stripe and manual (model never calls planCheckout: searchCatalog "Medusa sweatshirt" returns no products and the first run hit `AI_MissingToolResultsError`). So neither the stripe `ready_for_complete` run nor the manual order creation was verified end to end; the manual credential format accepted by the UCP complete route is untested. Manifest reverted to `stripe`.

## C — Registry, skills, placeholders

2026-11-15. Docs and skills only, no app code.

- `agents/*.json` (shopper, reference-buyer, pda-local, procurement, supplier-3p) and `agents/README.md`; seeding still uses `seed-agent-clients`, wiring deferred.
- `docs/extensions/`: voice-livekit, a2a, payment-paytm, forecasting-mcp, procurement-agent, supplier-agent-3p.
- Skills: `.claude/skills/new-storyline`, `.claude/skills/template-or-storyline`; AGENTS.md section added; decision lines in `docs/decisions.md`.
- Open: `new-storyline` references `storylines/kirana-inr` fixtures, which land with the seeding task; shape described there not yet verified against it.

## BD — Storyline seeding + kirana-inr

- `scripts/_lib.sh`: DB name per storyline; exports `STORYLINE` and `NEXT_PUBLIC_DEFAULT_REGION` (storyline's first country). `scripts/act-smoke`: V6 uses the manifest's `smoke.productQuery`. `scripts/act-seed`: runs `seed-storyline` when the storyline has `fixtures/catalog.json`, else the legacy fashion order.
- `apps/backend/src/scripts/seed-storyline.ts`: idempotent region, tax, stock location, shipping option, catalog, inventory, demo shopper (core-flows). Removes the migration's 4 demo products.
- `storylines/kirana-inr/`: manifest, 27 products / 55 variants, one shopper, smoke.md. Policy caps unchanged (env-driven, not per storyline).
- Checks (slot 2, DB `act_template_2_kirana_inr`): seed twice OK; `act smoke` V3-V9 pass incl. V6 "atta"; V10 fails (buyer agent searches "shirt" and uses Stripe; not fixed); `act check` at baseline; storefront shows ₹ prices, brand "Sharma Kirana".
- Not run: fashion-eur smoke on the default storyline.

## E1 — Final test (kirana)

2026-11-15. Worktree BD (main 503aafa, slot 2, DB act_template_2_kirana_inr).

| Step | Result | Evidence |
| --- | --- | --- |
| setup / seed / run all | pass | packages/core built; seed no-op; backend 9002, storefront 8002 up |
| smoke (kirana) | pass except V10 | V3-V9 pass (17 incl. sub-checks minus V10); V10 fails as expected (buyer agent hardcoded to "shirt" + Stripe) |
| Kirana UI | pass | home and /in/products/moong-dal show "Sharma Kirana" and ₹ prices (₹14.00, ₹120.00, ₹135.00) |
| Agent persona | pass, with a note | Hinglish reply with catalog ₹ prices ("Chakki Fresh Atta: 1 kg ₹58.00, 5 kg ₹265.00 ..."); it did not name itself "Munna" in that reply. Needs AGENTIC_UCP_BASE_URL=http://localhost:9002 (and UCP_AGENT_HEADER) exported: the storefront assistant defaults to backend port 9000, so on slot 2 the search hit the slot-0 backend and found nothing |
| Agent purchase (manual) | FAIL | search ok; addToCart fails: "Variants with IDs ... do not have a price"; no order created. Not retried with gemma4:26b (failure is in the backend, not the model) |
| act test | pass | unit 21/21 |
| act check | pass | backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4) |
| Fashion regression (main, slot 0) | pass | act run all, act smoke: 17 checks, no failures |
| act run stop | done | both slots stopped |

Findings:
- Purchase blocker: the plugin's cart create (`@financedistrict/medusa-plugin-agentic-commerce` workflows/create-checkout-session.js) uses the first region in the DB, and `act seed` for kirana-inr leaves the migration's "Europe" (eur) region ahead of the new "India" (inr) region (`reg_...` Europe + India both present). Cart is priced in EUR, kirana variants have only INR prices, so it errors. Passing `context.currency: "inr"` gives "Currency code inr does not match the region's currency code eur"; passing `context.region` with the India id still failed the same way. Likely fix: `apps/backend/src/scripts/seed-storyline.ts` should remove the Europe region (or make the storyline region the first one); `apps/storefront/src/lib/ai/tools.ts` addToCart (`/ucp/carts` call, line ~399) sends only `address_country`.
- Slot wiring: `scripts/act run storefront` does not set `AGENTIC_UCP_BASE_URL` / `UCP_AGENT_HEADER` for non-zero slots (`scripts/act-run`, `scripts/_lib.sh`), so the assistant talks to port 9000.
- Manual adapter payment and order creation remain unverified end to end.

Services (stopped): 
backend → http://localhost:9002 · storyline=kirana-inr · slot=2 · branch=task/BD-kirana
storefront → http://localhost:8002 · storyline=kirana-inr · slot=2 · branch=task/BD-kirana
backend → http://localhost:9000 · storyline=fashion-eur · slot=0 · branch=main
storefront → http://localhost:8000 · storyline=fashion-eur · slot=0 · branch=main

### E1 rerun — kirana purchase (after region and slot-URL fixes, commit 0adbeef)

| Step | Result | Evidence |
| --- | --- | --- |
| seed | partly | India is now the only live region (Europe has deleted_at set); the "removed 1 other region(s)" line was not seen in the output |
| run all, smoke | pass except V10 | V10 expected |
| Agent purchase (manual) | FAIL | addToCart still "Variants ... do not have a price"; no order. Not retried with gemma4:26b (backend error, not model) |
| Persona "tumhara naam kya hai?" | pass | "Mera naam Munna hai. Main Sharma Kirana ka dost helper hoon." |

Cause now: the plugin's create-checkout-session workflow uses `currency_code: input.currency_code || "eur"`, and the cart route reads it from `context.currency`. `apps/storefront/src/lib/ai/tools.ts` addToCart (`/ucp/carts`, ~line 399) sends only `address_country`. Verified by curl: POST /ucp/carts with `context: {currency: "inr", address_country: "in"}` succeeds on the fixed DB. Fix: add `currency: storyline.region.currencyCode` to that context (and likewise anywhere else a cart/checkout is created). Purchase, order id and INR total remain unverified.

### E1 rerun 2 — kirana purchase (after currency fix, commit 1a5baaf)

Agent purchase with manual payment (gemma4:latest, L2, one attempt): PASS on the commerce flow. searchCatalog, addToCart (₹58.00), planCheckout (ready_for_complete), pay turn (manual) and getOrder all worked. Order `order_01M7ED24BG4EJC4MD5166GZ61B` (displayId 1), status pending, total ₹98.00 INR (₹58.00 atta + shipping), reply in Hinglish. The eval case reported FAIL only because its regex `/order_/` did not match the reply, which wrote "#01M7ED24..." instead. The model's own setShippingAddress and purchase calls were refused ("run planCheckout first"); the order came from the eval's pay turn (payment-method + purchase endpoints), not from the model's tool call. Services stopped.

## F1 — POS channel (2026-11-15)

Branch `task/F1-pos` (from main 7e5074c), slot 1, DB `act_template_1_kirana_inr` (created fresh; a first partial one from the failed migration below was dropped).

- Manifest: `channels` (`web`|`pos`, default `["web"]`) and optional `store.address` in `@act/core`; kirana-inr is `["pos"]` with a Bengaluru store address; agent registry accepts `pos` (shopper lists it).
- Seed (`seed-storyline.ts`, idempotent): `POS` sales channel (`metadata.channel = "pos"`), own publishable key linked to it, stock location and all products linked, `Counter pickup` option (0, same service zone), walk-in customer. Stock location address now comes from the manifest.
- Backend: `src/lib/pos-channel.ts` middleware on `POST /ucp/carts` and `/ucp/checkout-sessions` (see `docs/decisions.md`): the plugin routes do not honour the publishable key, so with the POS key the middleware fills walk-in email and the store address before the plugin handler and moves the cart to the POS channel before replying. No plugin hooks used (TASKS 0.3 not triggered).
- Storefront: `/ucp/mcp` and `/ucp/v1` (Store API based) create the cart with the POS key and apply Counter pickup, walk-in buyer and store address; checkout body shows `selected_option`. Agent: sends the POS key, `planCheckout` skips email/address and returns `readyToPay`, `setShippingAddress` hidden, prompt without delivery wording, chat shows no contact/shipping card.
- Scripts: `_lib.sh` exports `POS_PUBLISHABLE_KEY` from the slot DB; default publishable key lookup ignores the POS key. `.env.template` documents the variable.
- Fix found on the way: the migration seed hardcoded `pp_stripe_stripe` on its region, so `db:migrate` failed on a fresh DB for `payment: "manual"`; now skipped for manual.

Evidence (kirana-inr, L2, gemma4:latest):
- Backend UCP `POST /ucp/checkout-sessions` with the POS key and only `line_items`: `ready_for_complete`, buyer walk-in, total 5800 minor; cart in sales channel POS, shipping method Counter pickup 0, store address on the cart.
- Storefront MCP `/ucp/mcp` with the POS key (`search_catalog`, `create_checkout`): `requires_escalation` (that surface never takes payment), Counter pickup selected, fulfilment 0, total 5800, cart in POS. `complete_checkout` there cannot place an order by design, so the complete step was exercised through the agent path.
- Agent (eval runner with a temp case in /tmp: "Chakki Fresh Atta 1 kg dena" then add, checkout, confirm, pay, status): PASS; no `setShippingAddress` call. Order `order_01M7EFBJPYYSTVSCCV9ST364GQ` (display 1): sales channel POS, currency INR, shipping Counter pickup 0, total 58 (INR major units) for one 1 kg atta, email walkin@kirana-inr.local, status pending (manual adapter).
- `act smoke`: V3-V9 pass, V10 fails (fashion-only, expected). `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4). `act test`: 21/21. Services stopped.

Open: a storyline with both `web` and `pos` shares one Counter pickup option: web agent checkouts auto-pick the cheapest option (the plugin's `ensure-shipping-method`), which would be pickup; needs a channel-scoped option (own stock location or rule) before mixing. `docs/kirana-trd.md` appeared untracked in the worktree during the task (not mine) and is left out of the commit.

## F2 — kirana-inr in Tamil (2026-11-15)

Branch `task/F2-kirana-tamil` (from main f790719), slot 0, DB `act_template_kirana_inr` (dropped and recreated; slot-0 fashion services that were running were stopped first).

- `@act/core` schema: optional `store.upiVpa`, `voice`, `restock` (fashion-eur still valid); core rebuilt.
- `storylines/kirana-inr`: manifest per TRD 5.1 (Murugan Stores, Chennai, Tanglish); catalog replaced (7 key items + 20 Tamil fillers, aliases, groups, sales/restock fields, SKUs like `GOLD_WINNER_SUNFLOWER_OIL_1_L`; sugar SKU `SUGAR`, per kg, bag 50); `distributors.json` (TRD 9.3, real SKUs); demo shopper moved to Chennai; `smoke.md` updated.
- `seed-storyline.ts` writes optional product (`aliases`, `group`) and variant fields to `metadata` when present.
- `TASKS.md` V19 expectation updated; `docs/decisions.md` line added.

Checks: `act seed` fresh DB ok. `/store/products`: 27 products; Gold Winner 180 INR stock 13; Aashirvaad 285 stock 0; Sugar 58 stock 40; aliases/group/purchasePrices in metadata. `act smoke`: V3-V9 pass, V10 fails (fashion-only buyer agent order, as in F1). `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4). Services stopped.

Open: sugar has no separate "bag" variant; restock uses the `SUGAR` variant's `purchaseUnit`/`purchaseUnitQty`, and distributors.json keys sugar by `SUGAR` with bag prices.

## F3 — Merchant routes: stock, lost sales, forecast (2026-11-15)

Branch `task/F3-merchant-routes` (from main 436a605), slot 1, DB `act_template_1_kirana_inr` (a stale DB from an earlier run, with an old "Sharma Kirana" location, was dropped and re-seeded).

- Module `src/modules/kirana-ops/` (`lost_sale` model, service, migration `Migration20261115042937`), registered in `medusa-config.ts` only when the storyline has the `pos` channel.
- `seed-storyline.ts`: seeds `lost_sale` rows from `lostSalesThisWeek` (5 for Aashirvaad, spread over the week; idempotent via `requested_text` = product title).
- `src/lib/kirana/resolve.ts` (pure item resolution, Jaro-Winkler fuzzy alias match), `src/lib/kirana/catalog.ts` (variants with `available` = stocked - reserved, forecast helpers), `src/lib/merchant-auth.ts` (+ `/merchant` matcher in `middlewares.ts`; `isFirstPartyKey` and `posChannelId` now exported).
- Routes `src/api/merchant/{stock,lost-sales,forecast,audit}/route.ts`. `docs/decisions.md` line added.
- Unit test `src/lib/__tests__/kirana-resolve.unit.spec.ts` (4 PRD cases).

Checks (kirana-inr): `stock?q=Aashavadha atta` -> out + substitute Pillsbury 265; `sunflower oil` -> choice 180/195/170; `Gold Winner&qty=25` -> ok + confirm; unknown -> none; no or wrong key -> 401; lost-sale post -> weekCount 6 (+ audit `lost_sale.logged`); forecast Aashirvaad 0 days / Gold Winner 4 / sugar 8 / Chakra Gold 20 (before the sale). UCP POS sale (cart, checkout, manual complete, POS key + agent key): Pillsbury + Gold Winner total 44500 minor (445), order `completed`, Gold Winner available 13 -> 12. `act test`: 25/25. `act check`: backend lint 0, storefront lint 16 (baseline 16), tsc 0 / 4 (baseline 4). `act smoke`: V3-V9 pass (storefront started for V6/V7), V10 fails (fashion-only, as before). Services stopped.

Open: the global policy cap (`seed-policy-caps`, env `AGENT_MAX_TRANSACTION_EUR`, default 200) blocked the 445 rupee sale (`spend_cap`, G11). I raised `policy_cap.max_transaction_minor` in the slot DB by SQL to run the check; no code or env file changed. A durable fix (storyline-aware caps) is needed before the demo. Unknown item text returns `resolution: "none"` (not in the TRD enum).

## F4 — Voice worker (LiveKit, TypeScript, stage 1) — 2026-11-15

Changed: new `apps/voice` (package `@blueprint/voice`: `src/main.ts` worker entry, `agent.ts` session/tools/kc.* topics, `stt.ts` GemmaSTT, `models.ts` stage switch, `counter.ts` UCP + merchant tool calls, `phrases.ts`, `api.ts`, `config.ts`, `probe.ts` test client, `.env.template`, `tsconfig.json`); `apps/storefront/src/app/api/livekit/token/route.ts` (+ `livekit-server-sdk` 2.19.3, `.env.template` names); `scripts/act-run` (`act run voice`: `livekit-server --dev` on slot port 7880+N, rtc tcp 7890+N, udp 7895+N, worker health 8090+N; `run stop` stops both), `_lib.sh` (ports, env), `act-preflight` (livekit-server and Ollama voice model, only for storylines with `voice`), `act-check` (voice tsc); `docs/decisions.md`; `pnpm-lock.yaml`.
Pinned: `@livekit/agents` 1.10.0, `@livekit/agents-plugin-openai` 1.10.0, `@livekit/rtc-node` 1.2.2, `livekit-server-sdk` 2.19.3, zod 3.25.76.
Checks (STORYLINE=kirana-inr, slot 2, after merging main with F3): text "Aashirvaad atta 5 kg irukka?" -> `log_lost_sale` (weekCount 6) + `check_stock` out, reply names Pillsbury 265; "Oru sunflower oil" -> choice with 3 options, reply lists them; WAV via `say -v Rishi` -> transcript "Aashavadatta 5 kg irakku" / "Aashavadauta 5 kg irakku", backend resolves to out; create/update/get_cart, create/cancel_checkout, complete_checkout (manual) OK on POS cart. `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4), voice tsc 0.
Open: STT of synthetic Rishi voice is loose ("atta" appears only inside a misspelt word); push-to-talk commit comes as `kc.ui` `{type:"ui", action:"ptt_end"}` (also `ptt_cancel`; other actions go into the chat context), since the Node SDK has no built-in turn RPC; phrase paths (sari/pick/venaam) only checked as pure matching, not in a live multi-turn room; slot-2 kirana DB was stale (old Sharma data) and was dropped and reseeded; spend cap not exercised.
## F6 — Restock engine, distributors, admin page (2026-11-15)

Branch `task/F6-restock` (from main 22ee37a), slot 1, DB `act_template_1_kirana_inr` (stale DB dropped and re-seeded).

- `kirana_ops`: models `restock_run` (incl. `a_token`, `auto_reply_a`, `approved_at`), `quote` (`sent_by` replaces the TRD's `from`, an SQL keyword), `purchase_order`; migration `Migration20261115044801`; `unit_price`/`total` are floats (tea upsell is ₹124.20).
- `src/lib/restock/`: `decide.ts` (rules, mandate, upsell, summary template), `negotiate.ts` (B offer/counter, agent counters), `engine.ts` (run, A quote wait/auto-reply, approve, run view), `purchase-orders.ts`, `reset.ts`, `fixtures.ts` (also holds `seedLostSales`, now shared with `seed-storyline.ts`), `audit.ts`, `types.ts`. `lib/kirana/catalog.ts` also returns `reorderQty`/`purchaseUnit`.
- Routes: `api/merchant/restock` (POST, GET list), `restock/[runId]` (GET), `restock/[runId]/approve` (POST), `merchant/purchase-orders`, `merchant/demo/reset`; `api/distributors/b/{offers,counter}`, `api/distributors/a/quotes/[token]` (GET, POST). `lib/merchant-auth.ts` also accepts the Medusa admin session/bearer; `posOnly` guards `/distributors`.
- Storefront `app/[countryCode]/(pos)/distributor/[token]/{page,quote-form,actions}`; admin `src/admin/routes/restock/page.tsx`.
- Caps: `fixtures/caps.json` (kirana 5000/50000/20) read by `seed-policy-caps.ts`; agents `procurement` and `supplier-3p` set `active`; two `docs/decisions.md` lines.
- Unit test `src/lib/__tests__/restock.unit.spec.ts` (decide and negotiation on the PRD numbers).

Checks (kirana-inr): seed on a fresh DB gives `policy_cap` 500000 / 5000000 / 20 minor. Reset 1 s (Gold Winner available 12 -> 13 after a sale). `POST /merchant/restock` (auto-reply on) reached `awaiting_approval` in 22 s: A Aashirvaad 10 (+1 free) ₹2,550; B Gold Winner 30 x ₹174 = ₹5,220; B sugar 2 x ₹2,520 = ₹5,040 on the 6-day truck after 2,450 / 2,550 / 2,500 / 2,520 (accepted); tea declined (20 days, ₹18,772 over the ₹15,000 limit); total ₹12,810; sugar saving ₹360. "venaam" -> 422; `{utterance:"Aamaa"}` -> run `placed`, POs ₹2,550 and ₹10,260 `placed`. Manual A quote through the backend route gives the same decisions. Mandate: week total over ₹15,000 and an unapproved distributor -> 403. UCP POS sale ₹445 (Pillsbury + Gold Winner) completed with the new caps, no SQL. Admin bearer login reads `/merchant/restock`; no auth -> 401. Admin route is registered in the Vite bundle and compiles (no browser tool in this session, so no visual check). `act test` 29/29 (25 + 4 new). `act check`: backend lint 0, storefront lint 16 (baseline 16), tsc storefront 0, backend 4 (baseline 4). `act smoke`: V3-V9 pass, V10 fails (fashion-only, as in F3). Services stopped.

Open: the PRD summary line was not available, so the speech template is my own Tanglish wording ending "Order pannattuma?" (`decide.ts` `summarize`). The tea upsell price assumes cost = last purchase price, else 90% of retail, less 8% (catalog has no tea purchase prices): ₹124.20 x 48, giving about ₹18,772 with it. Distributor B routes have no auth (simulated agent). Autonomy L2 for the counter (G11) not touched. `approve_restock` in the voice worker is wired later (route only). TASKS.md status row left for the orchestrator.

## F5 — Soundbox counter page — 2026-11-15

Changed: new `apps/storefront/src/app/[countryCode]/(pos)/counter/` (`page.tsx` server page with the storyline's store name and UPI VPA; `counter-client.tsx` LiveKit room, keys, push-to-talk, phases, Play demo, QR and paid, restock card; `bill.ts` bill lines from `kc.events`; `device.tsx`, `chat-panel.tsx`, `counter.css` scoped under `.kc`); new `apps/storefront/src/app/api/counter/route.ts` (checkout, pay via the `manual` adapter, cancel, forecast, restock with `autoReplyA`, reset; checkout secrets stay server-side); `apps/voice/src/agent.ts` (kc.ui actions `remove_last`, `clear`, `paid`, `new_bill`; check_stock qty description); `apps/voice/src/counter.ts` (see Open).
Pinned (storefront): `@livekit/components-react` 2.9.25, `livekit-client` 2.24.1, `qrcode` 1.5.4, `@types/qrcode` (dev). Merged main (F6) into the branch with no conflicts.
Checks (kirana-inr, slot 3, no mic prompt, headless Chrome via playwright-core because claude-in-chrome tools were not available to this agent): typing TRD 7.4: "Aashirvaad atta 5 kg irukka?" -> out line, lost sales 6 (seed 5 + 1), reply names Pillsbury 265; "Sari" -> Pillsbury 1 x 265; "Oru sunflower oil" -> choice 180/195/170; "1" -> Gold Winner, total 445; "Bill pannu" -> review; `D` -> QR overlay 445; Pay -> paid; Gold Winner available 13 -> 12 via /merchant/forecast; restock card "6 customers asked for Aashirvaad this week", button -> "Restock check started" (POST /merchant/restock 202). Spend cap not hit (F6 caps). Keys 2 and `#` checked (Sundrop added then removed). One spoken turn: fake mic device, Space held 3 s -> status Listening, ptt_end -> transcript bubble from Gemma (noise in, so the text is nonsense) and an agent reply: the PTT path works end to end; real speech not tried. `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4), voice tsc 0.
Open: (1) worker bug found and fixed in `counter.ts` `update_cart`: the UCP cart PUT adds lines with no `line_item_id` and only changes/removes lines that carry one, so the F4 code doubled existing lines on each update and could not remove; it now sends `line_item_id` for existing lines. (2) `check_stock` qty: Gemma passed "5 kg" as qty 5 about half the time; `counter.ts` resets qty to 1 when the item text has that size. (3) `#` and `C` are executed by the worker (it holds the cart secret) via kc.ui, not the storefront route. (4) Reset data button and demo fallbacks are F7; the route has a `reset` action for it. (5) Restock card shows run start only; summary and voice approval are F7. (6) Status strip may stay "Speaking" up to a few seconds after a reply when the browser has no voice (timeout fallback). (7) After typing in the input, it is blurred on Enter so D/P/1-3 work; click the input to type again.

## F7 — Demo run, fallbacks (2026-11-15)

Branch `task/F7-demo-run` (from main 830a500), slot 1, DB `act_template_1_kirana_inr`, stage 1 (Gemma, `VOICE_STAGE=local`). Per the orchestrator the check was cut to one typed run, one spoken turn and K-V7; the three-in-a-row runs (K-V8) wait until F7 and F8 are merged.

Changed:
- (a) `scripts/act-seed`: for storylines with fixtures, a hash of `storylines/<id>` + `seed-storyline.ts` is kept in `.factory/logs/seed-<db>.hash`; a different or missing hash, or a seed that fails with "already exists", drops and recreates only that slot's `act_template[_N]_<storyline>` DB (with a log line) and reseeds. Fashion path untouched.
- (b) Voice: `approve_restock` calls `POST /merchant/restock/:runId/approve {utterance}` (`counter.ts`, `get_restock`); page sends `kc.ui` `restock_started {run_id}` and `restock_placed`; the worker polls the run, publishes `kc.events {type:"restock", run}`, says `summary_speech` at `awaiting_approval`; "Aamaa"/yesWords with a pending run is matched in `phrases.ts` (no LLM) and places the POs.
- (c) `lib/restock/decide.ts` `summarize` builds the PRD line from the decisions (grouped by distributor, unit words from `purchaseUnit`: fixtures now give atta `pack` and oil `pouch`; `days_left` added to the upsell decision). Checked: the speech equals the PRD line exactly.
- (d) Admin Restock page opened in headless Chrome after a run (login admin@act.local): lists items, quotes and the run; screenshot below.
- (e) Counter card shows run status, summary and an Approve button at `awaiting_approval`, the placed POs, links to the admin Restock page and the Distributor A page; `/api/counter` got `approve` and `GET ?action=restock`.
- (f) Timer counts from page/new-bill start. Reset data button (backend reset, then new bill), "A auto-reply" switch (default on), Play demo now runs the whole flow to POs placed.
- (g) `scripts/act-run`: opt-in `LIVEKIT_NODE_IP=<ip>|auto` (auto = `ipconfig getifaddr en0`) runs LiveKit with `--bind 127.0.0.1 --bind <ip> --node-ip <ip>`; default stays loopback; the mode is printed by `act run voice`; noted in `apps/voice/.env.template`. Verified a spoken turn in headless Chrome in LAN mode (192.168.1.99); real Chrome not run by me.
- (h) Persona (`storylines/kirana-inr/storyline.json`) no longer greets and says to call check_stock for any item; the greeting is the page's single local bubble. (i) Mic opened with echoCancellation/noiseSuppression/autoGainControl; browser speech is cancelled when push-to-talk starts. (j) A transcript with the same segment id but different text now gets its own bubble. (k) The greeting effect is guarded against dev strict-mode double runs; one page = one room (random room per token call) = one agent job.
- Found and fixed on the way: (1) spoken turns never reached the LLM with the user text: the Gemma clip is transcribed after the commit, so the turn was empty (the model answered the greeting, and later turns answered the previous clip). `agent.ts` now drops empty turns and starts the reply when the final transcript arrives (same path as typed text; "provide the audio" junk from silence is ignored). (2) `check_stock` qty: "atta 5 kg" with the size dropped by the model gave qty 5 (5 x Pillsbury); qty resets to 1 when the matched pack title carries that size.

Checks (STORYLINE=kirana-inr, slot 1, headless Chrome via playwright-core in the scratchpad):
- Typed run (K-V1..K-V6), 15/15 steps, 59 s: out line + lost 6, Pillsbury 265, oil 180/195/170, total 445, QR 445, paid, Gold Winner 13 -> 12, restock ready in 21.6 s with Aashirvaad 0 / Gold Winner 4 rising / sugar 8 falling, tea not listed, A 2550, B oil 30 x 174, sugar 2 x 2520 on the 6-day truck, saving 360, tea declined, summary speech = PRD line, "Aamaa" -> two POs placed (2550, 10260), total 12810.
- K-V7 (browser voice off, typed, customer-phone Pay button, card Approve button, A auto-reply on): 16/16, 50 s.
- Play demo end to end: POs placed, 62 s.
- Spoken turns (`say -v Rishi`, 16 kHz mono WAV through Chrome's fake audio device, Space held): "Aashirvaad atta 5 kg irukka?" -> Gemma "Aashavadha atta 5 kilograms irukka?" -> `log_lost_sale`, `check_stock` (out) -> reply naming Pillsbury 265; "Aashirvaad atta rendu pack venum" -> "Aashavadha atta Rindu pack venam." -> `check_stock` out, nothing added. Typed same line also calls `check_stock`. A full spoken K-V1..K-V6 run was not completed (the first attempt was misaligned by the empty-turn bug, then cut by the orchestrator); short clips like "Sari" were transcribed as "Saadi" once.
- `act test` 29/29; `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4), voice tsc 0; `act smoke` V3-V9 pass, V10 fails (fashion-only, as before). Services stopped.
- Screenshots (scratchpad, not committed): .../scratchpad/pw/shots/run1-paid.png, run1-awaiting.png, run1-placed.png, admin-restock.png.

Open: K-V8 (three runs, one spoken end to end) pending after F8. Ollama was shared with F8 during the runs (replies took 5-30 s at times). A first press of Space in real Chrome still depends on LAN mode (g); not verified in real Chrome. The `already exists` retry path in `act-seed` was read-checked only (the hash path was exercised twice). `models.ts`/`stt.ts` untouched.

## F8 — Stage 2: Sarvam (2026-11-15)

Changed: `apps/voice/src/models.ts` (`VOICE_STAGE=sarvam`: Saaras STT `ta-IN` mode `codemix`, Sarvam LLM via the OpenAI plugin, Bulbul TTS), `config.ts` (SARVAM_* names), `.env.template`, `package.json` + lockfile (`@livekit/agents-plugin-sarvam` 1.10.0), `agent.ts` (TTS on the session, audio output on, `{type:"stage"}` on `kc.events`, one prompt line: pass item names to check_stock in English letters), `stt.ts` (event-loop fix), counter page (silences browser voice on the stage event; plays the worker's audio track), `probe.ts` (timings, speech audio length, several typed messages split by `|`).
Models that worked: LLM `sarvam-105b-conversations` (base `https://api.sarvam.ai/v1`, Bearer key, tool calling works; `sarvam-30b` is deprecated, so not used), STT `saaras:v3`, TTS `bulbul:v3` speaker `kavitha`. `bulbul:v4-flash` is not in plugin 1.10.0 (types and request body only know v2/v3), so v3 per G12.
Event-loop block: `mergeFrames` in the Gemma STT took 1829 ms for a 10 s clip of 10 ms frames (measured); replaced by a one-pass Int16 concat, 0.1 ms. Sarvam stage does not use that path; no "event loop blocked" warnings seen with it.
Check (slot 2, STORYLINE=kirana-inr, VOICE_STAGE=sarvam, probe client): typed atta -> check_stock out, reply offers Pillsbury 265, Bulbul audio published (~4.4 s for the reply); Tamil clip ("ஆசீர்வாத் ஆட்டா 5 kg இருக்கா?") -> same tool result; Tanglish clip heard as "Asha விட்டா 5 kg இருக்க", still resolved to the atta out line; oil -> 180/195/170 read out; Aamaa, "1", "Bill pannu" -> total 445. Latency from release/send: STT final ~0.82 s, tool call 0.2-1.0 s (LLM ttfb 0.1-0.9 s), first Bulbul audio ~1.0-1.9 s, TTS ttfb ~0.2 s. `act check` at baseline.
Open: `VOICE_STAGE` set in `apps/voice/.env` overrides what you pass to `act run` (act-run sources the file after); set it in that file to switch stage. Bulbul pronunciation of the Latin Tanglish was not judged by ear, so no `{display, speech}` split added (G13). Early probe runs hit the main checkout's livekit (default URL) by mistake; harmless text turns.

## G0 — A2A plan + restock settings module (2026-11-15)

- Changed: `docs/kirana-trd.md` (section 16), `TASKS.md` (Phase G, status), `docs/decisions.md`,
  `docs/extensions/a2a.md`, `packages/core/src/storyline.ts` (restock `trendBandPct`, `negotiation`,
  `mandate.periodDays`), `storylines/kirana-inr/storyline.json`, new `apps/backend/src/lib/restock/settings.ts`.
- Checks: backend `tsc` clean apart from the known baseline errors.
- Open: callers still read `storyline.restock` directly; G3 (lane 1) moves them to `getRestockSettings`.

## G1 — Distributor data (2026-11-15)

- Changed: `storylines/kirana-inr/fixtures/distributors/{sri-balaji,chennai-wholesale}.json` (replace `distributors.json`;
  persona, terms, credit days, `approval {requiresApproval, approvalTimeoutSec}`, per sku `listPrice/floorPrice/deliveryDays/stock/scheme`,
  Chennai `truckPrice/truckDays` and `upsell`), new `fixtures/merchant-agent.json` (merchant persona, LLM timeout, speech phrases),
  `apps/backend/src/lib/restock/fixtures.ts` (loads the folder; old `agentDistributor`/`humanDistributor` removed, callers move in G3),
  `apps/backend/src/scripts/seed-storyline.ts` (logs the distributors it loaded).
- Check: `STORYLINE=kirana-inr act seed` on slot 2 -> `distributors loaded: chennai-wholesale, sri-balaji`.
- Decisions: Sri Balaji's list prices (255 / 177 / 2700) and floors (252 / 175 / 2670) are above Chennai's list (250 / 174 / 2650) for every item; stock small (20 / 40 / 3).
  Chennai floors: atta 244, oil 168, sugar 2520. Tea upsell has a base `listPrice` 135 (data) with 8% off.
- Open: the backend engine still imports the old helpers until G3 (backend does not run correctly between G1 and G3).

## G2 — Distributor agent service (A2A) (2026-11-15)

- Changed: new `apps/supplier-agent/` (`src/main.ts` A2A server + console API, `src/agent.ts` pricing/counter/order state,
  `src/llm.ts` Sarvam via the OpenAI SDK, `.env.template`), `pnpm-lock.yaml`, `scripts/act-run` (`act run suppliers`, part of `all`,
  stopped by `run stop`), `scripts/_lib.sh` (agent ports `7100+10*slot+i`, `SUPPLIER_AGENT_URLS`, Sarvam names read from the
  main `apps/voice/.env` by name), `AGENTS.md` (port line), `docs/kirana-trd.md` 16.2/16.3 wording.
- Checks (slot 2, kirana-inr): `act run suppliers` printed one line per agent (7120, 7121); agent card loads on both; `quote` to Chennai
  returns list + truck offers and the tea upsell (model call ok); `counter` returns countered at 2535 then 2532 (>= floor 2520); `quote` to Sri Balaji
  returns state `input-required` at once, `POST /console/tasks/:id/approve` then `getTask` returns `completed` with the offers artifact; no key -> 401.
- Decisions: SDK 1.3.0 speaks A2A v1.0 (not 0.3); `input-required` ends the SDK's request loop, so the finished task is written to the task store directly;
  `skill` field in the DataPart selects quote/counter/order; counter carries `delivery_days` to name the offer; the human's edits are not clamped, the model's are.
- Open: Sri Balaji's timeout path (90 s) is checked in G3 with the full run.

## G3 — Merchant side over A2A (2026-11-15)

- Changed (backend): new `lib/restock/a2a.ts` (A2A client: cards, `send`, poll `input-required`, reset), `lib/restock/merchant-llm.ts`
  (Sarvam via `fetch`, fixture persona/timeout), `lib/restock/engine.ts` rewritten (discover from `SUPPLIER_AGENT_URLS` filtered by the approved list,
  parallel `quote`, bargain on the offer `decide` would pick within `negotiation.maxRounds/openingDiscountPct`, `order` on approve and PO `placed` on `confirmed`,
  `RunLog` persists `thread` and `distributors` inside `restock_run.decisions`, `runView` per TRD 16.3), `decide.ts` (summary phrases from the
  storyline fixture, `periodDays`), `purchase-orders.ts` and `api/merchant/forecast` (settings via `getRestockSettings`), `kirana/catalog.ts`
  (`priceTrend(prices, bandPct)`), `reset.ts` (calls each agent's `/console/reset`), `audit.ts` (one `distributor` actor), `api/merchant/restock/**`
  (no `autoReplyA`; approve answers 502 when an agent does not confirm), `api/middlewares.ts` and `merchant-auth.ts` (`/distributors` guard gone),
  `@a2a-js/sdk` dependency, `.env.template`. Deleted: `negotiate.ts`, `api/distributors/{a,b}`, old `/distributor/[token]` page.
  Unit test: negotiate tests removed, `decide` expectations unchanged.
- Changed (storefront/voice, counter only): `A auto-reply` switch and `autoReplyA` removed from the counter page and `/api/counter`; the card links to each
  distributor's console (`distributors[]`); `apps/voice/src/counter.ts` trimmed view carries `distributors` instead of `distributor_a_url`.
- Checks (slot 2, kirana-inr): `act test` 27 passed; backend/storefront/voice `tsc` clean apart from the known baseline; reset -> `POST /merchant/restock` ->
  Sri Balaji `waiting_approval`, Chennai `quoted`; approve Balaji via `/console/tasks/:id/approve` -> bargaining (3 rounds each, e.g. sugar 2550 -> 2525,
  oil 174 -> 168, atta 255 -> 252, never below the floors) -> `awaiting_approval`, total 12,610 within the 15,000 limit, tea upsell declined -> `POST .../approve` ->
  two POs `placed`, both consoles list the order.
- Decisions: the SDK is ESM-only for TypeScript, so the backend loads it with `import()` and `with { "resolution-mode": "import" }` type imports;
  distributor kind and sku set come from the fixtures folder, name from the agent card; thread/distributors live in `decisions` JSON (no migration);
  `a_token`/`auto_reply_a` columns stay in the model, unused; merchant bargains only on the single offer `decide` would pick per item; the admin Restock page
  (lane 2) still posts `autoReplyA` and reads `distributor_a_url`, both harmless/undefined.
- Open: none for G3 beyond lane 2's admin page reading the new `distributors`/`thread`.

## G4 — Distributor console (2026-11-15)

- Changed: new `apps/storefront/src/app/[countryCode]/(pos)/distributor/[id]/{page,console}.tsx` (polls every 2 s: thread, approve/edit card with price, days and scheme
  per drafted item, orders received), new `apps/storefront/src/app/api/distributor/[id]/route.ts` (server-side proxy to the agent's `/console` and
  `/console/tasks/:id/approve`, so the agent key stays on the server), `apps/supplier-agent/src/agent.ts` (a demo reset drops quotes still waiting for approval instead of sending them).
- Checks (slot 2, kirana-inr): run restock -> Sri Balaji's page (real headless Chrome DOM dump) shows the drafted quote card and the thread; approve through the page's proxy
  with an edited atta price -> run reaches `awaiting_approval` -> `POST .../approve` -> two POs `placed` -> his page lists the order
  `sri-balaji-kirana-inr-po_...` with the lines. Timeout path: with no answer for 90 s the run still reached `awaiting_approval` with Sri Balaji's own quote (255 / 177 / 2700).
  `act smoke`: V3-V9 pass, V10 fails (fashion-only buyer agent, as before). `act check`: backend lint 0, storefront lint 16 (baseline 16), storefront tsc 0, backend tsc 4 (baseline 4), voice tsc 0. `act test` 27/27.
- Decisions: the page and the proxy have no login (prototype, same as the old A page); the "browser pass" was a headless Chrome DOM dump plus the same proxy calls the page's button makes
  (no click automation was available in this session), so the button click itself is unexercised.
- Open: counters on an edited human quote can undercut the human's own price (his agent counters within his data floor); lane 2's admin and merchant pages still to read `distributors`/`thread`.
## G5 — Merchant console (2026-11-15)

- Changed: new `apps/backend/src/api/merchant/summary/route.ts`; new storefront `app/[countryCode]/(pos)/merchant/`
  (`page.tsx`, `merchant-client.tsx`, `merchant.css` ported from `merchant-agent.html`, scoped under `.mc`) and
  `app/api/merchant/route.ts` (server route with the agent and POS keys, like `/api/counter`); `TASKS.md` row.
- Checks (slot 1, STORYLINE=kirana-inr): `GET /merchant/summary` returns sales/bills/missed asks/low items/approvals/
  period spend/limit from `getRestockSettings`; through the storefront route: `POST restock` -> run reached
  `awaiting_approval` (12 quotes, total 12810, limit 15000) -> approve -> 2 POs `placed`, summary `period_spend` 12810;
  audit `since=` works; `/in/merchant` renders 200. `act check` at baseline, `act test` 29 passed. `act smoke`: V3/V4/V7-V9
  pass; V5, V6, V10 fail (store products/search/buyer order; not touched here, kirana storyline has no store products
  for that key).
- Not done in a browser (no browser tools in this lane): the page was checked by tsc/lint and by the routes it calls.
- Decisions: panel uses `thread`/`distributors` when the run view has them, else groups `quotes`; summary counts
  "sales today" from POS-channel orders since local midnight; live events: `lost_sale.logged` and
  `POST .../checkout-sessions/:id/complete` audit rows.

## G6 — Spending limit in Medusa Admin (2026-11-15)

- Changed: new `apps/backend/src/api/admin/restock/settings/route.ts` (GET returns settings plus the known
  distributors from `loadDistributors()`, falling back to the approved list; POST validates and saves via
  `saveRestockSettings`); `apps/backend/src/admin/routes/restock/page.tsx` (Settings section); `TASKS.md` row.
- Checks: admin login, `POST /admin/restock/settings {"mandate":{"weeklyLimit":9000}}` -> `GET /merchant/summary`
  `spending_limit` 9000; set back to 15000. Admin tsc clean, `act check` at baseline.
- Open: the Settings form was not clicked in a browser. Admin routes need no middleware edit (Medusa authenticates
  `/admin/*`).

## G7 — Demo run (2026-11-15)

- Merged lanes 1 (G1–G4) and 2 (G5–G6); doc conflicts only. Admin Restock page: removed the A auto-reply switch and
  the Distributor A link; links each distributor console from `run.distributors`.
- Slot 0, kirana-inr, through the storefront routes the pages use: reset → restock → Sri Balaji's quote approved on
  his console proxy → bargaining → `awaiting_approval` (atta from Sri Balaji ₹252 ×10, fastest for an out-of-stock
  item; oil ₹169 ×30 and sugar ₹2,522 ×2 from Chennai; tea upsell declined; total ₹12,634 ≤ ₹15,000) → approve → two
  POs placed, both distributor consoles list the orders. All review URLs 200. Reset afterwards.
- Open: browser click-through by the user; `smoke.md`/`boot-and-test` not yet updated for the new flow; Gate G.

## G8 — Distributor chat, PO approval, reject → next best (2026-11-15)

- Changed: `apps/supplier-agent/src/{agent,data,main}.ts`, new `merchant.ts` (A2A client to the merchant); backend
  `lib/restock/{engine,a2a,fixtures}.ts`, new `run-log.ts` (RunLog moved out of engine so a2a.ts can use it) and
  `merchant-a2a.ts`, new routes `api/a2a/merchant/{card,jsonrpc}`; PO status enum + migration
  `Migration20261115120000` (adds `awaiting_distributor`, `rejected`); both distributor fixtures (`approval` replaced by
  `poNeedsApproval`); storefront `api/distributor/[id]/route.ts` and `(pos)/distributor/[id]/{page,console}.tsx`
  (chat, imports merchant.css); `.env.template` note. Not touched: `(pos)/merchant/`, `api/merchant/`, no `/merchant/chat`.
- Flow checked on slot 1 (kirana-inr) through the storefront proxies: reset → run → both quotes automatic → approve →
  Chennai PO placed, Sri Balaji PO `awaiting_distributor` (no timeout) → Reject without reason refused, with reason →
  PO `rejected` + `reject_reason`, `alternatives` = Chennai atta ₹2,500 → approve → Chennai PO placed. Sri Balaji chat:
  price change to own agent ("SUGAR to 2680") reaches the merchant over A2A and the merchant model replies; "send to
  Murugan Stores" gets a reply; both land in the run thread. `sendFollowUp` run through `medusa exec` (temp script,
  removed): both distributors replied and the lines are in the thread. Distributor page 200.
- Checks: `act test` 27 pass; `act check` at baseline (backend tsc 4, storefront lint 16).
- Decisions: tools are a JSON action the model returns, run by code (floor clamp; model failure → data answer, logged);
  a lowered price on a still-proposed PO updates it, a higher price only goes to the thread; a distributor's immediate
  refusal (out of stock) is treated like a reject (alternatives proposed); rejected PO reasons and alternatives are
  stored in the run's `decisions` JSON (no new columns); order watcher is in-process (lost on backend restart).
- Open: merchant console (G9 lane) does not yet show the reject reason, alternatives card or `awaiting_distributor`;
  the distributor chat was not clicked in a browser; the merchant model can word replies as commitments.
## G9 — Merchant chat with tools, no voice (2026-11-15)

- Added `POST /merchant/chat` (`apps/backend/src/api/merchant/chat/route.ts`) and `apps/backend/src/lib/merchant-chat.ts`:
  Sarvam (OpenAI-compatible) tool loop with tools stock, forecast, missed_asks, start_restock, run_status (decisions,
  POs, alternatives, thread), message_distributor (`sendFollowUp` imported guardedly; replies "not available" until G8
  lands). Never approves; points to the card. Chat instructions added to `storylines/kirana-inr/fixtures/merchant-agent.json`
  (`chat`). Model failure -> 502, console shows the error, no canned answers.
- Storefront: `api/merchant/route.ts` action `chat`; `merchant-client.tsx` chat-only (voice switch, speechSynthesis
  removed), chat sent to the model, run card shows `awaiting_distributor` / `rejected` + reason, alternatives rows with
  the existing Approve action, rejection notice in chat; polls while a PO awaits the distributor. Fields tolerated absent.
- Checks (slot 2, kirana-inr, via storefront `/api/merchant`): "what is running low?", "run a restock check" (run
  started), "why Sri Balaji for atta?" got real tool-based answers; messaging degraded cleanly. `act check` at baseline,
  `act test` 27 passed.
- Open: alternatives/reject UI untested until G8 lands; run was still `collecting` (Sri Balaji quote approval) at test time.

## G8/G9 merge + demo-flow smoke (2026-11-15)

- Merged G8 (distributor chat, PO approval from data, reject → next best, merchant A2A endpoint) and G9 (merchant
  chat with tools, no voice). Applied the new kirana-ops migration (`act seed`), restarted slot 0.
- Positive flow, slot 0, through the routes the pages use: Act 1 voice line (out → Pillsbury ₹265, missed ask 5 → 6)
  and ₹445 sale (brief: sales 445, 1 bill); Act 2 quotes automatic, run ₹12,600 / ₹15,000, approve → Chennai placed,
  Sri Balaji awaiting; Act 3 reject with reason → Chennai atta alternative ₹2,500 → approve → placed; Act 4 merchant
  chat (running low, why Sri Balaji, ask Chennai) and Sri Balaji chat (own agent, to Murugan Stores) with replies;
  Act 5 limit ₹9,000 from Admin blocks the run, back to ₹15,000.
- Fixes found by the smoke: merchant chat's `message_distributor` matched the distributor by name or id (it sent the
  name and got no answer); merchant follow-up replies grounded in this distributor's orders, no instructions about
  other distributors; supplier agent no longer reveals its floor price in chat.
- Open: browser click-through; Gate G.

## G10 — Sarvam STT translit (2026-11-15)

- `apps/voice/src/models.ts`: Saaras v3 `mode: "translit"` (was `codemix`), language from the storyline
  (`voice.language`); `apps/voice/src/config.ts` type gains `language`. `storyline.json` yesWords add romanised forms
  (`aama`, `okay`, `eduthukalaam`, `edunga`).
- Why: codemix returned Tamil script, so the storyline's phrase words and aliases (English letters) never matched;
  a spoken "ஓகே" did not accept the Pillsbury substitute.
- Checks: 3 saved WAV clips by probe: codemix gave Tamil script and one clip resolved to no item; translit gave
  romanised text and all three resolved to Aashirvaad atta (out → Pillsbury). Matcher: "Aa okay thaan adhu
  eduthukalaam" → accept; "Chakra Gold tea kudunga" → no false accept.
- Open: a yes plus a new item in one sentence ("okay, then Chakra Gold tea") accepts the substitute but drops the
  new item; fixed by the planned single decision path (model with pending-offer state and an accept tool).

## G11 — Natural Tamil voice + one decision path (2026-11-15)

- Installed the official Sarvam skills (`npx skills add sarvamai/skills`): chat, speech-to-text, text-to-speech,
  voice-agents in `.claude/skills/` (+ `skills-lock.json`). Key guidance used: Bulbul reads native script well and
  romanised Indic text badly; `bulbul:v4-flash` has Tamil personas (`gokul_ta_narration`, `aravind_ta_ads`).
- Decision path (`apps/voice`): code shortcuts only for replies of 3 words or fewer (`phrases.ts`); longer sentences go to
  the model, which gets an `accept_offer` tool (`agent.ts`) and can accept the open offer and look up a new item in one
  turn. Bill writes are queued (`counter.ts`): parallel tool calls created two bills and lost the first item.
  `check_stock`/`accept_offer` return `bill_total`, and the prompt forbids adding prices up (the model said 280 for 415).
- Voice from storyline data: `voice.tts` (model, speaker, pace 1.1, temperature 0.65), `voice.llmTemperature` 0.5,
  `voice.replies` (fixed shortcut replies, Tamil script); persona asks for Tamil script with English brand names and
  gives four example lines. Core schema accepts the new optional voice fields.
- Checks (text probe, one room): atta out → Pillsbury offered; "Aa okay thaan adhu eduthukalaam, adhukkappuram Chakra
  Gold tea thool irundha kudunga" → Pillsbury + tea, total ₹415; oil choice → Gold Winner ₹595; "bill pannu" → 3 items
  ₹595. A/B voice samples generated for the user (v3 romanised vs v3 Tamil vs v4-flash gokul / aravind).

## G12 — Hands-free counter conversation (2026-11-15)

- Page (`counter/`): push-to-talk, keypad (D Pay, B QR, C Clr, # Del, Hold), key-hint row and all key handlers removed.
  A "Start conversation" button fetches a token, connects (a fresh room per start), opens the mic once and keeps it
  live; "End conversation" sends `end`, the worker says the goodbye, then the page mutes the mic and disconnects. Typed
  input, Reset data, Play demo (starts the conversation first), the restock card and the phone's Pay button stay.
- Worker (`apps/voice`): Sarvam stage uses `turnHandling.turnDetection "stt"` (endpointing 70 ms) with `flushSignal` and
  `highVadSensitivity` on the STT; barge-in is the session default. `HandsFreeSTT` (`models.ts`) drops the extra
  START_OF_SPEECH the plugin emits when a transcript follows END_SPEECH; without it the turn never ended (no reply).
  Greeting (`voice.greeting`) is spoken by `session.say` on join; goodbye (`voice.goodbye`) on `end`. Both are in
  `storylines/kirana-inr/storyline.json` (core schema: optional fields).
- Display: `ttsNode` taps each reply text; `display.ts` calls Sarvam `POST /transliterate` (ta-IN to en-IN, key header
  `api-subscription-key`) and publishes `kc.events {type:"display", original, text}` about 1-2 s after the reply starts;
  the page swaps the Tamil bubble for the Tanglish text, original kept if the call fails. Latin-only text skips the call.
  Sarvam's romanisation is imperfect (for example "chhe" for "irukku", "Rs. 265").
- "bill pannu" now goes straight to checkout: the worker publishes `{type:"checkout"}`, the page runs its checkout and shows
  the UPI QR (no owner D step); fixed reply `bill` says to scan and pay.
- Local Gemma stage: manual turn detection and no greeting; mic does nothing there (typed text works). Not pursued.
- Checks: wav probe `atta.wav` with no commit message gets transcript, check_stock (out, Pillsbury offered), spoken reply;
  greeting audio, transcript and display event arrive before the probe sends anything; text probe "Aashirvaad atta 5 kg
  irukka? | Sari | bill pannu" gives the bill and `checkout` event (total 26500); `/api/counter` checkout for that line
  returns total 26500; "/end" gives goodbye audio then `ended`. `act check` at baseline (storefront tsc 0, lint 16),
  `act test` 27 passed. No browser tools were available, so Start to End in a real browser was not exercised.

## G13 — Counter fixes from the live run (2026-11-15)

- "Sunrise tea" put Chakra Gold on the bill: the resolver treated a half match (only "tea") as confident.
  `lib/kirana/resolve.ts`: a word that matches no product makes the result a `choice` with `not_found`, never a
  direct add; spoken fillers come from `fixtures/catalog.json` `fillerWords` (stock route, merchant chat). +1 unit test.
- "Venaam" after an offer removed the last bill line: `phrases.ts` now declines an open offer (substitute or choice).
- Constant interruptions in hands-free mode: storyline `voice.turn` (endpointing 600 ms, interruption ≥ 800 ms and
  ≥ 2 words) replaces the 70 ms endpointing.
- Old owner-confirm wording and direct checkout tools: replaced by `show_bill_qr` (same path as "bill pannu").
- Every tool call is logged in `voice.log` as `kc.tool` (args, resolution, error, bill).
- Checks: `act test` 28/28; text replay of the live run: atta → Pillsbury ₹265; "Sunrise tea" → "Sunrise illanga,
  Chakra Gold ₹150?" (not added); "Venaam" → declined, bill kept; Chakra Gold added → ₹415; "Chakra Gold venaam…
  remove" → ₹265; "Bill kudunga" → QR ₹265.
