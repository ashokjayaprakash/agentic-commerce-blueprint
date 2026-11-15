# TASKS — Agentic Commerce Template

> **TRD:** [`docs/TRD.md`](docs/TRD.md) · **Source:** `~/aj/poc/agentic-commerce-blueprint` @ `af3a362` · **Date:** 2026-11-15
> **Mode:** autonomous run. Testing is a happy-path sanity check only (see `CLAUDE.md` once A4 lands).

## 0. How this plan runs

### 0.1 Roles and models

| Who | Model | Does |
| --- | --- | --- |
| Orchestrator (main session) | Opus | Picks the next task, starts worktrees and subagents, resolves **verify** items, runs gate reviews, decides placement questions, updates the status table |
| `implementer` | Sonnet | One task: code + the task's checks. Never decides design, never edits checks |
| `tester` | Sonnet | Runs the task's verification items on the happy path; reports, doesn't fix product code |
| `code-reviewer` | Opus | Reviews each phase's diff against this plan and the TRD at the gate |

### 0.1a Testing cadence (user direction, 2026-11-15)

- **Per task and per gate:** quick sanity only: `scripts/act smoke` (V3-V10) on the task's slot, plus `scripts/act test`
  when backend code changed. No browser flows, no extra checks.
- **Once, at the end (E1):** the full checklist V1-V20, including V11, V12 and V14 (browser purchase and return, spend).
- **PDA (V13, H3) is out of scope for now** (user direction): no PDA runs, no PDA changes. The `pda-local` registry
  entry and the skill's PDA section stay as documentation only.
- The "Done when" lines below describe intent; until E1, satisfy them with the quick sanity above.

### 0.2 Conventions

- **Branch = task.** `task/<ID>-<slug>`, e.g. `task/B3-currency-from-region`. The ledger groups cost and time by branch.
- **Worktree per parallel task:** `.worktrees/<ID>` (gitignored). Solo tasks run in the main checkout on their branch.
- **Commit message:** `<ID>: <what changed>` plus the attribution trailer. Commit locally after the task's checks pass;
  merge to `main` with `--no-ff` in task order after the tester passes. **Never push.**
- **Run log:** after each task, append to `docs/RUNLOG.md`: ID, date, what changed (files), checks run with results,
  anything left open.
- **Status:** update the table in section 6 when a task starts and finishes. Numbers (time, tokens, cost) come from
  `act ledger` (after A5), not by hand.

### 0.3 Stop rules (implementer and tester)

Stop and report to the orchestrator, without working around it, when:

- the task is ambiguous or a **verify** item for it is unresolved;
- a step fails twice;
- a check's expected result would have to change to pass;
- the fix needs a file outside the task's scope, or a new capability listed as a non-goal;
- anything would print, commit or copy a secret.

### 0.4 Human steps

| ID | When | Step |
| --- | --- | --- |
| H1 | After A1, before the first boot | Copy env files from the blueprint and give the template its own database: `cp ../agentic-commerce-blueprint/apps/backend/.env apps/backend/.env`, same for `apps/storefront/.env`, then change the database name in `apps/backend/.env` `DATABASE_URL` to `act_template`, and after the first seed set `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY` in `apps/storefront/.env` to the new database's publishable key (the key is per database). Agents never open these files. (Done by the orchestrator on 2026-11-15 with the user's go-ahead.) |
| H2 | After A3 | Open the repo in Claude Code, accept the workspace trust dialog, then run `claude plugin install medusa-dev@medusa --scope project` once per clone. Project settings enable the plugin but do not install it. |
| H3 | Gate B, V13 only | PDA flow: make sure `~/aj/poc/pda/.dev.vars` has `ANTHROPIC_API_KEY` (Gemma builds a wrong `proposeOrder` body). Watch or approve in the browser if the scripted flow stalls. |
| H4 | Before F8 | Put `SARVAM_API_KEY` in `apps/voice/.env` (never committed). Agents never open the file. |
| H5 | Before F4 | `brew install livekit livekit-cli` (done 2026-11-15: server 1.13.11, cli 2.19.4). |

### 0.5 Phases, lanes and effort

```text
Phase A  Bootstrap + harness      A1 → H1 → A2 → A3 → A4 → A5                (serial)     ~2.25 d
Phase B  Refactor to template     B1 solo → [B2 | B3 | B4] → B5 → B6         (3 lanes)    ~3.25 d
Phase C  Extensibility            [C1 | C2 | C3]                             (3 lanes)    ~1 d
Phase D  Kirana storyline         D1 → D2                                    (serial)     ~0.75 d
Phase E  Wrap-up                  E1                                         (serial)     ~0.25 d
Phase F  Kirana Commerce Agent    F2 → [F3 → F6 | F4 → F5] → F7 → F8         (2 lanes)    ~3 d
```

Total effort about **7.5 days**; about **5 days** elapsed with parallel lanes.

---

## Phase A — Bootstrap and harness (serial)

### A1 — Import the blueprint and set the baseline · 0.5 d

1. Import tracked files only:
   `git -C ../agentic-commerce-blueprint archive af3a362 | tar -x -C .` (no `.git`, `node_modules`, `.env`, build output).
2. Remove blueprint-only docs: `AGENTIC-COMMERCE-*.md`, `PLAN.md`, `SHOPPER-AGENT-PLAN.md`, `DESIGN.md`. Keep `README.md`
   (rewritten in E1), `AGENTS.md`, `CLAUDE.md`, `.claude/`, `opencode.json`.
3. Add `.gitignore` entries: `.worktrees/`, `.factory/cache/`, `.claude/settings.local.json`.
4. `pnpm install`. Commit `A1: import blueprint af3a362`.
5. **H1** (human), then run setup and boot per the blueprint's `boot-and-test` skill (still in `.claude/skills/`).
6. Run V1-V17 and record each result in `docs/RUNLOG.md` as **the baseline**. Known blueprint baseline: unit 21/21;
   `stripe-agentic-ucp.e2e` 1/3; backend lint 0 errors; storefront lint 16 pre-existing errors.

**Done when:** every V1-V17 result matches the blueprint baseline. Any difference is a stop.

### A2 — `act` scripts · 0.5 d

Files: `scripts/act`, `scripts/_lib.sh`, `scripts/act-<command>`.

- `act` dispatches to `act-<command>`; `act help` lists commands from each script's line-2 comment.
- **Slots:** main checkout = 0; a worktree claims the next free slot (claim file in `$(git rev-parse --git-common-dir)/act-slots/N`
  holding the worktree path; cap 3; a claim whose path is gone is reused). `act slots [--prune]` lists/frees.
- **Ports per slot N:** backend `9000+N`, storefront `8000+N`, MCP `7000+N`. **Database:** `act_template` for slot 0,
  `act_template_N` otherwise (created on first `act run` with `createdb`, then `act seed`).
- **Per-slot env overrides** exported by `act run` (never written to `.env`): `PORT`, `DATABASE_URL` db name,
  `STORE_CORS`, `AUTH_CORS`, `PUBLIC_ORIGIN`, `STOREFRONT_URL`, `NEXT_PUBLIC_MEDUSA_BACKEND_URL`,
  `NEXT_PUBLIC_BASE_URL`, and the buyer agent's target URL.
- `act preflight`: Postgres reachable; model reachable (Ollama `gemma4:latest` or `ANTHROPIC_API_KEY` set by name);
  required env **names** present (list from the blueprint skill section 1); active storyline valid (after B1); slot
  ports free or owned by this checkout. Exit 1 on failure. Never prints values.
- `act run [backend|storefront|mcp|all]`: preflight, then start on slot ports; restart only a process whose cwd is this
  checkout. Prints `<service> → http://localhost:<port> · storyline=<id> · slot=<n> · branch=<name>`.
- `act seed`: runs the empty-DB order found in A1: migrate, better-auth-migrate, seed-agent-clients, seed-policy-caps,
  **boot the backend once so Medusa seeds and activates the search index** (wait for `[Search] Seeded "product"` in the
  log), seed-demo-products, seed-mira-catalog, seed-demo-customer, seed-return-orders. On a new database it also writes
  that database's publishable key into the slot's storefront env override (never printed). B5 replaces the seed body.
- `act check`: backend `medusa lint`, storefront `eslint`, `tsc --noEmit` both apps. Storefront lint passes when errors
  are at or below the 16-error baseline.
- `act test`: backend `test:unit`; `act test all` adds both integration suites.
- `act smoke`: V3-V10 as a script with pass/fail per line; `act smoke full` adds V11-V12 guidance.

**Done when:** V2, V20a.

### A3 — Hooks and shared settings · 0.25 d

- `.githooks/pre-commit`: gitleaks on staged changes (warn if gitleaks missing); eslint + prettier check on staged
  files; warn if a staged file reads a new `process.env.X` not in the matching `.env.template`; warn on untracked docs.
  Skip with `SKIP_ACT_HOOKS=1`.
- `.githooks/pre-push`: `act check && act test` (push is blocked anyway; kept for later).
- `act setup`: `git config core.hooksPath .githooks`, `pnpm install`, `chmod +x scripts/*`.
- `.claude/hooks/format-on-edit.sh` (PostToolUse Edit|Write: prettier + eslint --fix on the file, never blocks).
- `.claude/hooks/no-push.sh` (PreToolUse Bash: blocks `git push`, exit 2 with a message).
- `.claude/settings.json` (committed): hooks above, status line `scripts/act-statusline`, Medusa skills marketplace +
  enabled plugin **(verify keys: orchestrator checks Claude Code settings docs first)**, permissions allowing `act *`,
  `pnpm *`, `git` (not push), `curl localhost*`.
- Commit `.mcp.json`; keep `.claude/settings.local.json` ignored.

**Done when:** a commit runs the git hook; `git push` from Claude is blocked; the status line shows model, context %,
branch, slot, storyline, ports up. **H2.**

### A4 — Claude setup in the repo · 0.5 d

- `CLAUDE.md`: testing-scope hard rule; never push; commit locally after green checks; list every file before
  committing; explain decisions in plain words, not bare codes; use `act` commands and don't re-run what a hook ran;
  the service line after starts; follow `TASKS.md` conventions (0.2, 0.3).
- `AGENTS.md`: add `storylines/`, `agents/`, `docs/extensions/`, `scripts/`, the boundary rules (TRD section 4), the
  placement rules (TRD 3.1) and the `act` commands; keep the Medusa guidance.
- `.claude/agents/`: `implementer.md` and `tester.md` rewritten for `TASKS.md` (model `sonnet`, stop rules 0.3, run log,
  branch convention); `code-reviewer.md` and `design-reviewer.md` copied from `~/.claude/agents/` with user-level and
  NAVI references removed (model `opus`).
- `.claude/skills/boot-and-test/SKILL.md` rewritten around `act` (preflight, run, seed, smoke, test) and the active
  storyline; PDA section kept as an external-agent check.
- No references to `~/.claude`, `~/navi-devkit`, Jira or NAVI anywhere in the repo.

**Done when:** a fresh Claude session in the repo lists the four agents and the skill; `grep -rIwE "navi|NAVI|Jira" CLAUDE.md AGENTS.md .claude/` finds nothing.

### A5 — Factory ledger · 0.5 d

- `scripts/act-ledger` (Node, no dependencies): reads `~/.claude/projects/<folder>/*.jsonl` and `*/subagents/*.jsonl`
  for every folder whose name matches this repo's path or its `.worktrees/*`; for each assistant message takes `model`,
  `message.usage` (`input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`),
  `timestamp`, `gitBranch`, `sessionId`.
- Groups by branch (task) and model. Row: task ID, phase, model, sessions, requests, tokens by type, first/last
  timestamp, elapsed, active time (sum of gaps under 5 minutes), estimated cost. Writes `.factory/ledger.jsonl`
  (rewritten each run, deterministic) and `docs/LEDGER.md` (per task, per phase, per model, totals, cost share by model).
- `.factory/prices.json`: per-model input, output, cache-read, cache-write prices **(verify: orchestrator fills from
  Anthropic's published pricing via the `claude-api` skill; unknown models show cost "n/a")**.
- `.claude/hooks/ledger-on-session-end.sh` (SessionEnd: runs `act ledger --quiet`, never blocks).

**Done when:** V20b. Ledger shows rows for A1-A5 with Opus and Sonnet split.

**Gate A — harness works.** Orchestrator: create `.worktrees/gateA` on a scratch branch; `act run all` there (slot 1) and
in the main checkout (slot 0); `act smoke` passes in both at the same time; `act slots` shows both; `act ledger` lists
the gate branch. `code-reviewer` reviews Phase A. Remove the worktree, `act slots --prune`.

---

## Phase B — Refactor to template

### B1 — Storyline loader · solo · 0.5 d

- `packages/core` (`@act/core`): `defineStoryline`, the manifest type (TRD section 4), `loadStoryline()` reading
  `STORYLINE` (default `fashion-eur`), and the agent registry types (used in B6).
- `storylines/fashion-eur` (`@act/storyline-fashion-eur`): manifest with today's values (brand, EUR region, `stripe`),
  fixtures folder empty until B5, `smoke.md` with today's product query ("shirt").
- Backend and storefront read the manifest through `@act/core` only. ESLint `no-restricted-imports`: nothing outside
  `storylines/` imports `@act/storyline-*`; storylines import only `@act/core`.
- `act preflight` validates the active storyline.

**Done when:** V2 (fails cleanly with `STORYLINE=nope`), V3-V10 unchanged.

### B2 — Brand and persona from the storyline · lane 1 · 0.5 d

- Replace hardcoded "Mira" (store name, agent name, persona, catalog wording) in `apps/storefront/src/modules/`
  (assistant, products, layout nav/footer), `apps/storefront/src/lib/ai/` prompts, and backend scripts with values
  from the manifest. Logo and colours from the manifest via Tailwind theme variables.
- Poppy, UCP, ACP stay as protocol names.

**Done when:** V18a; changing `agentName` in `fashion-eur` shows in the UI and the agent's replies after restart; V11.

### B3 — Currency and locale from region · lane 2 · 0.5 d

- Remove `assertEur` and the `€` formatter (`apps/storefront/src/lib/ai/tools.ts:56-63`); read currency from the
  cart/region; format with `Intl.NumberFormat(locale, { style: "currency", currency })`.
- Same for the other EUR assumptions: `apps/storefront/src/app/api/assistant/route.ts`, `purchase-ready/route.ts`,
  `src/modules/assistant/components/cards.tsx`, `src/modules/layout/policy-lines.ts`, `src/lib/search-client.ts`;
  backend `src/lib/returns.ts`, `src/lib/poppy/operations.ts`, `src/api/poppy/api/products/route.ts`,
  `src/api/poppy/openapi.json/route.ts`, `src/search/helpers/pricing.ts`, `src/scripts/seed-policy-caps.ts`.
  `initial-data-seed.ts` and test files keep EUR as data.

**Done when:** V18b; V5-V6, V10-V12 in EUR unchanged.

### B4 — Agent payment adapter · lane 3 · 1 d

- `apps/backend/src/modules/agent-payment/`: `AgentPaymentAdapter` interface (TRD section 5) and a registry keyed by id.
- `stripe` adapter wraps the existing `stripe-agentic-payment` and `stripe-agentic-payment-handler` modules and the
  consent/mint/confirm path in `apps/storefront/src/lib/ai/tools.ts` (`grantConsent`, `mintToken`, `confirmPurchase`)
  and `apps/storefront/src/app/api/payment-return/`. **No behaviour change.**
- `manual` adapter: credential = signed record of amount, currency, expiry; `settle` uses Medusa's system payment
  provider (already allowed outside production in `medusa-config.ts`).
- The storyline's `payment` field picks the adapter; checkout UI hides the Stripe field when `manual`.

**Done when:** V10-V12 with `stripe`; then with `payment: "manual"` in a local copy of the manifest, V11 completes with
no Stripe key set. V15.

### B5 — Data-driven seeding · after B1 · 0.5 d

- `apps/backend/src/scripts/seed-storyline.ts`: reads `fixtures/` of the active storyline: `region.json`,
  `catalog.json` (products, variants, prices, stock), `customers.json` (incl. the test shopper),
  `return-orders.json`, `policy-caps.json`, `agent-clients.json` (until B6). Idempotent.
- `storylines/fashion-eur/fixtures/` reproduces today's data exactly (from `seed-mira-catalog.ts`,
  `seed-demo-customer.ts`, `seed-return-orders.ts`, `seed-policy-caps.ts`, `seed-agent-clients.ts`).
- `act seed` = migrate + better-auth-migrate + `seed-storyline`. Old seed scripts deleted.

**Done when:** fresh database (`dropdb act_template_N` on a worktree slot, never slot 0 without asking) + `act seed`
gives V5-V6, V11-V12 identical to the baseline.

### B6 — Agent registry · after B5 · 0.25 d

- `agents/*.json` per TRD section 6; schema in `@act/core`; entries `shopper`, `reference-buyer`, `pda-local` (active),
  `procurement`, `supplier-3p` (placeholder, linking to `docs/extensions/`).
- `seed-storyline` registers agent clients from the registry (active entries only) instead of `agent-clients.json`.

**Done when:** V9-V10, V13 (registry-seeded clients still authenticate).

**Gate B — template reproduces the blueprint.** Fresh slot database, `STORYLINE=fashion-eur act seed && act run all`:
V1-V18 and V13 (PDA, with H3) pass and match the A1 baseline. `code-reviewer` reviews Phase B.

---

## Phase C — Extensibility (3 lanes)

### C1 — `new-storyline` skill · lane 1 · 0.5 d

`.claude/skills/new-storyline/SKILL.md` (+ a small scaffold script):

1. Takes a brief: use case, store and agent names, persona tone, language, region/currency/locale, payment adapter,
   catalog size and categories, number of returnable orders.
2. Scaffolds `storylines/<id>` (manifest, `smoke.md`, fixtures).
3. Generates fixtures consistent with the brief (realistic names, prices in the currency's normal ranges, stock levels,
   one test shopper, returnable orders, policy caps in the currency).
4. Runs `STORYLINE=<id> act seed`, `act run all`, `act smoke` on a worktree slot and reports.

**Done when:** the skill creates a throwaway storyline from a one-line brief that passes V3-V12 with `manual`; then the
throwaway storyline is deleted.

### C2 — `template-or-storyline` skill · lane 2 · 0.25 d

`.claude/skills/template-or-storyline/SKILL.md`: applies TRD 3.1 to a proposed change, answers "template", "storyline"
or "extension point + storyline implementation" with a one-paragraph reason, and appends one line to
`docs/decisions.md` (date, change, placement, reason). Seed `docs/decisions.md` with the decisions made in this plan.

**Done when:** asked about "add Paytm payments for the kirana storyline" it answers extension point (payment adapter
exists) + storyline implementation, and logs it.

### C3 — Placeholders · lane 3 · 0.25 d

`docs/extensions/` with one page each: `voice-livekit`, `a2a`, `payment-paytm`, `forecasting-mcp`,
`procurement-agent`, `supplier-agent-3p`. Each: purpose, the template extension point it uses (agent registry,
payment adapter, MCP tool registry, channel), what a storyline would implement, open questions (e.g. LiveKit Python vs
Node SDK, A2A spec version, Paytm sandbox access). No code.

**Done when:** every placeholder agent in `agents/` links to an existing page.

---

## Phase D — Kirana storyline

### D1 — Create with the skill · 0.25 d

Run `new-storyline` with: "kirana store in Bengaluru, INR, `en-IN`, Hinglish persona, store 'Sharma Kirana', agent
'Munna', about 40 SKUs (staples, pulses, oil, snacks, personal care) in fixed pack sizes, MRP prices, 2 returnable
orders, `manual` payments". Commit the storyline.

### D2 — Run the flows · 0.5 d

`STORYLINE=kirana-inr` on its own slot: V3-V12 and V14 with `manual` payments; V19.

**Gate D — generic for real.** `fashion-eur` still passes Gate B checks; `kirana-inr` passes D2. `code-reviewer` checks
that `kirana-inr` added no core changes (only `storylines/kirana-inr/` and `docs/decisions.md`).

---

## Phase E — Wrap-up

### E1 · 0.25 d

README: what the template is, quick start (`act setup`, H1, `act seed`, `act run all`, `act smoke`), how to add a
storyline (`new-storyline`), where new capabilities go (`template-or-storyline`, `docs/extensions/`), how to read the
ledger. Final `act ledger`. Tag `v0.1` locally.

**Done when:** the README steps, run by a fresh session on a new slot, reach a passing `act smoke` for both storylines.

---

## Phase F — Kirana Commerce Agent (hackathon)

Design: [`docs/kirana-trd.md`](docs/kirana-trd.md) (section numbers below refer to it). Storyline: `kirana-inr`, own
slot. Testing per task: `act smoke` on the slot, `act test` when backend code changed, plus the task's **Check**
(happy path, curl or one browser pass). The full demo run (K-V1 to K-V8) is F7. Placement lines go in
`docs/decisions.md` as each task adds a template piece.

```text
F1 done → F2 solo → [ F3 → F6  (backend lane) | F4 → F5  (voice + counter lane) ] → F7 → Gate F → F8 (Sarvam, needs H4)
```

### F2 — `kirana-inr` in Tamil · 0.25 d · solo

TRD 5. Replace the manifest and fixtures: Murugan Stores, Chennai, Tanglish persona, `voice` and `restock` blocks,
`store.upiVpa`; the 7 PRD key items with aliases, groups, sales share, avg daily sales, purchase prices and lost
sales; ~20 Tamil fillers; `distributors.json`; one demo shopper. Add the optional schema fields (`store.upiVpa`,
`voice`, `restock`) to `packages/core/src/storyline.ts`. `seed-storyline.ts` writes the new catalog fields to product
and variant `metadata`. Update V19's expectation to "Murugan Stores, Soundbox agent replies in Tanglish".
**Check:** `act seed` on a fresh slot; `/store/products` shows Gold Winner ₹180 stock 13, Aashirvaad stock 0, and the
aliases in metadata; `act smoke` passes (query `atta`).

### F3 — Merchant routes: stock, lost sales, forecast · 0.5 d · backend lane

TRD 6.1–6.4. `kirana_ops` module with `lost_sale` (the other three tables come in F6); seed 5 lost sales for
Aashirvaad from fixtures; routes `GET /merchant/stock`, `POST /merchant/lost-sales`, `GET /merchant/forecast`,
`GET /merchant/audit`; item resolution as a pure function with fuzzy alias match; auth as TRD 6.1. Unit tests for item
resolution on the PRD cases only.
**Check:** `stock?q=Aashavadha atta` → `out` with substitute Pillsbury ₹265; `stock?q=sunflower oil` → `choice` with
₹180 / ₹195 / ₹170; lost-sale post → `weekCount` 6; forecast: Aashirvaad 0, Gold Winner 4, sugar 8,
tea 20; then a UCP POS cart + checkout + complete for Pillsbury + Gold Winner = ₹445.

### F4 — Voice worker (LiveKit, TypeScript, stage 1) · 0.5 d · voice lane

TRD 8. `apps/voice` workspace package on `@livekit/agents` 1.x: `GemmaSTT` adapter (clip → Ollama `input_audio` with
`voice.sttPrompt`), LLM via `@livekit/agents-plugin-openai` with the Ollama base URL, no TTS; tools as thin `fetch`
calls (UCP cart/checkout + `check_stock`, `log_lost_sale`, `get_forecast`; `approve_restock` stubbed until F6);
phrase matching before the LLM; `kc.events` data messages. Storefront token route. `act run voice` starts
`livekit-server --dev` on a slot port and the worker; `act preflight` checks `livekit-server` and the Gemma model.
**Check:** with `lk` (livekit-cli) or a tiny script, send the text "Aashirvaad atta 5 kg irukka?" into a room → tool
event `check_stock` → `out` and an agent reply naming Pillsbury ₹265; send a 3 s WAV of the same phrase → transcript
contains "atta".

### F5 — Soundbox counter page · 0.5 d · voice lane

TRD 7. React port of `soundbox-demo (2).html` at `[countryCode]/(pos)/counter`: device, bill lines from cart +
`kc.events`, phases and keys, QR with `qrcode`, customer phone Pay, debug tool lines, Play demo, browser voice for
replies. `/api/counter` server route for key actions (reuses `ucp-client.ts` and the `manual` adapter). The UI
sample's HTML stays outside the repo; copy only what the port needs.
**Check:** one browser pass (claude-in-chrome) of TRD 7.4 by typing: out line, lost sales 6, choice, ₹445, `D` → QR
₹445, Pay → paid, Gold Winner available 12, restock card shown.

### F6 — Restock engine, distributors, admin page · 0.75 d · backend lane

TRD 9. `restock_run`, `quote`, `purchase_order` tables; restock routes; `create_purchase_order` with the mandate check;
`decide` and the B negotiation as pure functions (unit tests on the PRD numbers only); Distributor B routes;
Distributor A storefront page `/distributor/[token]` with the 20 s auto-reply toggle; admin route "Restock" (TRD 9.6);
`approve_restock` wired in the voice worker; `procurement` and `supplier-3p` registry entries set `active`;
`POST /merchant/demo/reset` (TRD 10).
**Check:** reset → restock run with auto-reply on → decisions A ₹2,550 and B ₹10,260, tea declined, total ₹12,810,
sugar saving ₹360; approve → two POs `placed`; the admin page shows the same.

### F7 — Demo run, fallbacks · 0.25 d · solo

Reset button on the counter page, Play demo script, fallback toggles (typed input, voice off, A auto-reply).
Carried over from F3–F6: (a) `act seed` must work on a slot whose kirana DB is stale (F3, F4 and F6 each had to drop it
by hand); (b) wire the voice `approve_restock` tool to `POST /merchant/restock/:runId/approve` and have the agent speak
`summary_speech` when a run reaches `awaiting_approval`; (c) replace the restock summary template in
`lib/restock/decide.ts` with the PRD line: "Aashirvaad atta 10 packs from Sri Balaji tomorrow, ₹2,550 on credit, with
one free. Gold Winner 30 pouches and sugar 2 bags from Chennai Wholesale, ₹10,260; sugar comes on the 6-day truck and
saves ₹360. Total ₹12,810, within your weekly limit. I skipped the tea offer; you have 20 days of stock. Order
pannattuma?"; (d) open the admin Restock page in the browser once; (e) the counter card's Run restock check calls the
F6 route. (f) the counter page's session timer shows `29911984:57` (counts from epoch, not session start).
**Check:** K-V1 to K-V8 (TRD 14) by voice and by typing, three runs in a row with a reset between them.

**Gate F.** `code-reviewer` on the Phase F diff against `docs/kirana-trd.md`: no bill module or bill tools, UCP reused,
no Python, storyline stays JSON, placement lines logged.

### F8 — Stage 2: Sarvam · 0.25 d · solo · needs H4

TRD 8.3. `VOICE_STAGE=sarvam`: Sarvam STT (`saaras:v3`), Sarvam LLM through the OpenAI plugin, Bulbul TTS
(`bulbul:v4-flash`, else `bulbul:v3`); pin the model names the account accepts; `{display, speech}` only if Bulbul reads
Tanglish badly.
**Check:** K-V1 and K-V2 by voice with Sarvam; the reply is spoken by Bulbul.

---

## Phase G — A2A distributors, merchant console, spending limit in Medusa (hackathon)

Design: [`docs/kirana-trd.md`](docs/kirana-trd.md) section 16. **Hackathon mode:** working feature first, improve
after. Checks are one happy-path pass per task (`act smoke` + the task's **Check**); no new test suites. Two lanes in
worktrees; Lane 1 owns everything under `apps/backend/src/lib/restock/`, `apps/backend/src/lib/kirana/`,
`apps/supplier-agent/`, `scripts/act-run`, the distributor fixtures and the distributor page; Lane 2 owns only new
files plus the admin Restock page and the merchant page. Settings come only from `getRestockSettings(c)`
(`lib/restock/settings.ts`, done in G0).

```text
G0 done → [ Lane 1: G1 → G2 → G3 → G4 | Lane 2: G5 → G6 ] → G7 → Gate G
```

### G1 — Distributor data · 0.25 d · lane 1

TRD 16.1. Replace `fixtures/distributors.json` with `fixtures/distributors/sri-balaji.json` and
`chennai-wholesale.json`: name, kind (`local` / `wholesale`), persona, terms, credit days, approval (`requiresApproval`,
`approvalTimeoutSec`), and per sku: price (`listPrice`), delivery days, stock, `floorPrice`, scheme; Chennai adds
truck price/days and the upsell. Sri Balaji's prices sit above Chennai's list price for every item, delivery 1 day.
No `scripted` block. Update `lib/restock/fixtures.ts` to load the folder.
**Check:** `act seed` on the slot; both files load.

### G2 — Distributor agent service (A2A) · 0.5 d · lane 1

TRD 16.2. `apps/supplier-agent` (TypeScript, `@a2a-js/sdk` 1.3.0, Express, OpenAI SDK pointed at Sarvam):
agent card, `quote` / `counter` / `order`, language model pricing clamped to `[floor, list]`, `input-required` for
Sri Balaji until approved or timed out, console API, `x-agent-key`. `act run suppliers` (and in `all`) on slot ports,
printing one service line each, exporting `SUPPLIER_AGENT_URLS`. Env names in `apps/supplier-agent/.env.template`.
**Check:** both agent cards load; a `quote` message to Chennai returns offers; to Sri Balaji it waits, then approve
via `/console/tasks/:id/approve` completes it.

### G3 — Merchant side over A2A · 0.5 d · lane 1

TRD 16.3. Restock engine as A2A client; language-model bargaining within `restock.negotiation`; `order` after
approval; POs placed on `confirmed`. Use `getRestockSettings(c)` everywhere (mandate, reorder days, `periodDays`
window, `trendBandPct` in `priceTrend`). Delete `negotiate.ts`, `api/distributors/a|b`, the auto-reply and `a_token`
use; `runView` per 16.3 (`distributors`, `thread`). Summary speech phrases from the storyline. Reset calls each
agent's `/console/reset`. Counter page: remove the A auto-reply switch.
**Check:** reset → `POST /merchant/restock` → run reaches `awaiting_approval` with offers from both agents (approve
Sri Balaji's quote via his console API) → approve → two POs `placed`.

### G4 — Distributor console · 0.25 d · lane 1

TRD 16.4. `/(pos)/distributor/[id]` replaces `/distributor/[token]`: thread, approve/edit card (Sri Balaji),
orders received; polls the agent's `/console`.
**Check:** one browser pass: run restock → approve Sri Balaji's quote on his page → order appears there after approval.

### G5 — Merchant console · 0.5 d · lane 2

TRD 16.4. `/(pos)/merchant` from the `merchant-agent.html` layout (copy only what the port needs), `GET
/merchant/summary` (sales today and bills from today's POS orders, missed asks from `lost_sale` in the period, items
at or under reorder days, open approvals, period spend vs limit from `getRestockSettings`). Reads the run from
`GET /merchant/restock/:runId`; uses `thread` and `distributors` when present, else falls back to `quotes`. Approve
calls `POST /merchant/restock/:runId/approve`. Live counter events from `GET /merchant/audit?since=`.
**Check:** one browser pass: brief shows numbers → Run restock check → panel fills → Approve → orders placed.

### G6 — Spending limit in Medusa Admin · 0.25 d · lane 2

TRD 16.4. `GET/POST /admin/restock/settings` with `getRestockSettings` / `saveRestockSettings`; a Settings section on
the admin Restock page (`@medusajs/ui` inputs; approved distributors as checkboxes from the storyline list).
**Check:** change the limit in Admin → `GET /admin/restock/settings` and `/merchant/summary` show the new value.

### G7 — Demo run · 0.25 d · solo

Merge both lanes; G-V1 to G-V6 (TRD 16.5) in the browser; `boot-and-test` and `storylines/kirana-inr/smoke.md` updated
for the new flow. Counter "Play demo" stays, labelled as the presenter's player.

### G8 — Distributor chat, PO approval, reject → next best · 0.5 d · lane 1

TRD 17. Supplier agent: quotes always automatic; `order` waits for Approve/Reject when `poNeedsApproval` (data), no
timeout; Chennai confirms. Distributor console as chat, current run only; chat with own agent (tools: change
price/delivery, availability) or send to Murugan Stores over A2A. Backend: merchant agent card + A2A endpoint for
inbound follow-ups into `thread` with a model reply; export `sendFollowUp`; PO statuses `awaiting_distributor` /
`rejected`, `reject_reason`, `alternatives`, approve places alternatives.
**Check:** run → quotes arrive with no approval → approve run → Sri Balaji PO waits → Reject with a reason → merchant
run shows the alternative from Chennai → approve → placed. A typed follow-up from Sri Balaji's chat reaches the
merchant thread and gets a reply.

### G9 — Merchant chat with tools, no voice · 0.5 d · lane 2

TRD 17. Remove STT/TTS (voice switch, speech) from the merchant console. `POST /merchant/chat` (model + tools) and
the console chat wired to it; current run only; follow-ups, PO waiting/rejected and alternatives shown in chat, with
the approval card for alternatives.
**Check:** "what is running low?", "run a restock check", "why Sri Balaji for atta?", "ask Chennai if sugar can come
Friday" each get a real answer; approve an alternative from the card.

**Gate G.** `code-reviewer` on Phase F + G (absorbs Gate F), light: blockers only.

---

## 5. Verification checklist

All happy path. Use the active slot's ports (slot 0: backend 9000, storefront 8000). `PK` = the storefront publishable
key read into a shell variable, never printed.

| ID | Check | Expected |
| --- | --- | --- |
| V1 | `pnpm install` | completes, no new lockfile |
| V2 | `act preflight` | exit 0; with `STORYLINE=nope` exit 1 with a clear message |
| V3 | `curl :9000/health`, `curl :8000/.well-known/ucp` | 200, 200 |
| V4 | `curl :9000/.well-known/ucp`, `curl :9000/.well-known/acp.json` | 200, 200 |
| V5 | `curl -H "x-publishable-api-key: $PK" ':9000/store/products?limit=1'` | JSON with one product from the active storyline |
| V6 | `POST :8000/ucp/v1/catalog/search {"query":"<smoke query>"}` | results from the active storyline |
| V7 | `:8000` `/.well-known/poppy.json`, `/.well-known/oauth-authorization-server/oauth`, `/poppy/openapi.json`, `/.well-known/ai-catalog.json`, `/.well-known/http-message-signatures-directory`, `/auth.md`, `/robots.txt`, `/oauth-ui/sign-in` | all 200 |
| V8 | `curl :9000/oauth/ok` | 200 |
| V9 | unsigned `/.well-known/ucp` call; `POST :9000/ucp/checkout-sessions/x/complete` | backend log `decision principal=anonymous`; body `{"type":"anonymous_checkout",...}` |
| V10 | `pnpm --dir apps/buyer-agent start` | prints cart, checkout and an order ID; log `decision principal=verified` |
| V11 | Shopper agent purchase: in the storefront assistant, search → add → consent → pay (Stripe test card in Stripe's field, or `manual`) → order | order ID shown; order visible in admin. Drive in the browser (claude-in-chrome) or the existing eval runner with one case |
| V12 | Shopper agent return: on a seeded returnable order, ask for a return → return quote card → confirm | return created in Medusa |
| V13 | PDA flow (external, `~/aj/poc/pda`, H3): discovery → sign-in → consent → order → status | order ID; `getOrder` returns "pending" |
| V14 | `GET :9000/agent/spend?customer_email=<email>` with `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` | after V11 or V13, `spent_minor` > 0 for that shopper. Counts used payment consents only, so the signed buyer agent (V10) correctly shows 0 |
| V15 | `act test` (backend unit) | 21/21 pass (plus any unit tests added for the adapter) |
| V16 | `act test all` | HTTP integration no worse than baseline 1/3; module suite has no tests |
| V17 | `act check` | backend 0 lint errors; storefront at or below 16 lint errors; storefront tsc clean; backend tsc at or below the 4 pre-existing errors (`stripe-agentic-ucp.e2e.spec.ts` 196/335/336, `seed-demo-customer.ts` 36) |
| V18a | `grep -rI "Mira" apps/ packages/ --exclude-dir=node_modules` | no hits |
| V18b | `grep -rIE "€|\"eur\"|'eur'" apps/*/src packages --exclude-dir=node_modules`, excluding tests and `initial-data-seed.ts` | no hits |
| V19 | `STORYLINE=kirana-inr`: storefront and agent | Murugan Stores, ₹ prices with `en-IN` format, Tamil kirana catalog, Soundbox agent replies in Tanglish |
| V20a | Two checkouts (main + worktree) `act run all` at the same time | different ports and databases, both pass `act smoke` |
| V20b | `act ledger` | `docs/LEDGER.md` lists each task branch with elapsed time, active time, tokens by type and model, estimated cost; totals match the sum of rows |

---

## 6. Status

Numbers come from `docs/LEDGER.md` after A5. Status: `todo` · `doing` · `review` · `done` · `blocked`.

| ID | Task | Lane | Status | Commit | Notes |
| --- | --- | --- | --- | --- | --- |
| P0 | Plan (TRD + TASKS) | solo | done | (this commit) | Opus |
| A1 | Import blueprint, baseline | solo | done | e6a7e05 | V11-V14 deferred to Gate B (need browser/PDA) |
| A2 | `act` scripts | solo | done | 088c672 | |
| A3 | Hooks + shared settings | solo | done | 43c02ae | verify settings keys; then H2 |
| A4 | Claude setup in repo | solo | done | f5f6622 | |
| A5 | Factory ledger | solo | done | 0c7d30a | verify prices |
| AF | Phase A review fixes | solo | done | a6be4dc | |
| Gate A | Harness gate | solo | done | 2b7dcd7 | |
| B1 | Storyline loader | solo | done | eee9283 | storyline.json manifest (decision log) |
| B2 | Brand + persona | 1 | done | fa40a2d | Mira → storyline brand; palette key brand |
| B3 | Currency + locale | 2 | done | 4063726 | Intl formatting from region currency/locale |
| B4 | Payment adapter | 3 | done | 7d2919f | adapters in storefront lib/payment; manual uses pp_system_default |
| B5 | Data-driven seeding | 1 | done | 503aafa | merged into BD; fashion keeps legacy seed scripts |
| B6 | Agent registry | 1 | done | 86f65b2 | registry files only; seeding wiring deferred |
| C1 | `new-storyline` skill | 1 | done | 86f65b2 | new-storyline skill |
| C2 | `template-or-storyline` skill | 2 | done | 86f65b2 | template-or-storyline skill |
| C3 | Placeholders | 3 | done | 86f65b2 | docs/extensions placeholders |
| D1 | Kirana storyline | solo | done | 503aafa | kirana-inr storyline (BD) |
| D2 | Kirana flows | solo | done | 1a5baaf | INR order via manual adapter (order_01M7ED24…, ₹98.00); 3 fixes: region, slot UCP URLs, cart currency |
| E1 | README, v0.1 | solo | done | a587bfa | README; final kirana test; fashion smoke regression pass; tag v0.1 |
| P1 | Kirana TRD + Phase F plan | solo | done | (this commit) | Opus; docs/kirana-trd.md |
| F1 | POS channel | solo | done | bc320f0 | counter pickup, walk-in buyer, POS key |
| F2 | kirana-inr in Tamil | solo | done | a826ccc | 27 products (7 PRD + 20 Tamil fillers); sugar SKU `SUGAR`, bag via purchaseUnitQty |
| F3 | Merchant routes: stock, lost sales, forecast | BE | done | 0cc521a | resolution adds `none`; ₹445 sale needed a raised spend cap (fixed in F6) |
| F4 | Voice worker (LiveKit, stage 1 Gemma) | voice | done | 58d2e9f | WAV transcript 'Aashavadatta' still resolves to Aashirvaad |
| F5 | Soundbox counter page | voice | done | aca0c79 | typed UC1–UC3 → ₹445 paid, GW 13→12; worker fixes: update_cart line ids, qty guard |
| F6 | Restock engine, distributors, admin page | BE | done | e0834b4 | PRD totals match (₹2,550 + ₹10,260 = ₹12,810, saving ₹360); kirana caps.json |
| F7 | Demo run, fallbacks | solo | done | f7240f3 | one typed run K-V1–K-V7 + Play demo pass; spoken-turn fix; K-V8 ×3 after F8 |
| Gate F | Phase F review | solo | merged into Gate G | | |
| F8 | Stage 2: Sarvam | solo | done | 2afc4a9 | sarvam-105b-conversations + saaras:v3 + bulbul:v3/kavitha (v4 not in plugin 1.10); ~2 s to first audio; STT mergeFrames fix |
| G0 | A2A plan + restock settings module | solo | done | | TRD 16; `lib/restock/settings.ts` |
| G1 | Distributor data | 1 | done | 9bf76c1 | see docs/RUNLOG.md |
| G2 | Distributor agent service (A2A) | 1 | done | 78c9122 | see docs/RUNLOG.md |
| G3 | Merchant side over A2A | 1 | done | 29bb41b | see docs/RUNLOG.md |
| G4 | Distributor console | 1 | done | e49039c | see docs/RUNLOG.md |
| G5 | Merchant console | 2 | done | 29c6641 | `/merchant` page, `GET /merchant/summary`, `/api/merchant` |
| G6 | Spending limit in Medusa Admin | 2 | done | ff74f32 | `GET/POST /admin/restock/settings`, Settings section |
| G7 | Demo run | solo | done | 6525fa0 | one API run on slot 0: A2A quotes, Sri Balaji approval, bargaining, 2 POs ₹12,634; browser pass by user |
| G8 | Distributor chat, PO approval, reject → next best | 1 | done | f4e3a63 | see docs/RUNLOG.md |
| G9 | Merchant chat with tools, no voice | 2 | done | b7ee198 | `POST /merchant/chat`, `lib/merchant-chat.ts`, chat-only console |
| G12 | Hands-free counter conversation | solo | done | b81457e | Start/End button, STT turn detection, spoken greeting, Tanglish display, no keypad; see docs/RUNLOG.md |
| G13 | Counter fixes from the live run | solo | done | (see RUNLOG) | unknown brand → offer; venaam declines offer; turn timing; show_bill_qr; tool log |
| Gate G | Phase F + G review (light) | solo | todo | | |
