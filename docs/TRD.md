# TRD — Agentic Commerce Template

> **Status:** approved for autonomous run · **Date:** 2026-11-15 · **Source:** `~/aj/poc/agentic-commerce-blueprint` at
> commit `af3a362` · **Plan:** [`../TASKS.md`](../TASKS.md)
> **Mode:** fast prototype, local only. Testing is a happy-path sanity check that the end-to-end flows work; no
> edge-case, negative or coverage suites.

## 1. Purpose

Turn the working, tested blueprint into a **template**: same capabilities, refactored so a new use case is a
**storyline** (brand, persona, locale, data, payment choice) and new capabilities have a clear place to go.

**Primary goal:** everything that works in the blueprint today works in the template, end to end.
**Not a goal:** new capabilities. Voice, A2A, new payment providers, forecasting and procurement are placeholders only.

## 2. Decisions

| ID | Decision |
| --- | --- |
| D1 | Commerce engine stays Medusa 2.x. |
| D2 | New repo `~/aj/poc/agentic-commerce-template`, fresh git history, local only, never pushed. The blueprint stays as it is. |
| D3 | Code is imported from the blueprint's tracked files at `af3a362` (`git archive`), so the starting point is reproducible. |
| D4 | A **storyline** is a workspace package under `storylines/<name>`; `STORYLINE=<name>` picks the active one. |
| D5 | Payments go behind an agent payment adapter: `stripe` (today's flow) and `manual` (dev approval, no provider). |
| D6 | Currency and locale come from the storyline region. No hardcoded currency, symbol or brand name in core. |
| D7 | Agents are listed in an **agent registry** (`agents/`). Today's agents are real entries; future agents are placeholder entries. |
| D8 | Everything the harness needs lives in the repo (Claude setup, scripts, hooks, ledger). Nothing depends on `~/.claude`. |
| D9 | Implementation runs on Sonnet (`implementer`, `tester`); Opus does verify items, gate reviews and placement decisions. |
| D10 | Stripe with INR is out of scope. The kirana storyline uses `manual` payments. |

## 3. What is template and what is storyline

| Template (core) | Storyline |
| --- | --- |
| Medusa backend, Next.js storefront, MCP server, reference buyer agent | Store and agent names, persona prompt, logo, colours |
| Trust core: agent principals, Web Bot Auth, OAuth (Better Auth) + DPoP, consent, policy caps, audit | Region, currency, locale |
| Protocol adapters: UCP/ACP (plugin), Poppy, MCP | Payment adapter choice |
| Agent runtime (shopper agent loop, tools, autonomy levels) | Data: catalog, customers, returnable orders, policy caps, agent clients |
| Payment adapter interface + `stripe` + `manual` | Smoke steps specific to the storyline |
| Storyline loader, agent registry, seeding engine | Storyline-specific tools (later, via extension points) |
| Harness: `act` scripts, hooks, skills, agents, ledger | |

### 3.1 Placement rules (the `template-or-storyline` skill applies these)

1. Needed by a second storyline, or touches trust, protocols, the payment interface or the agent runtime → **template**.
2. Data, copy, persona, tool configuration or a provider choice → **storyline**.
3. A new capability → the template gets an **extension point** (interface + placeholder), the **implementation lives in
   the storyline** until a second storyline needs it, then moves to the template.
4. Every placement decision gets one line in `docs/decisions.md`.

## 4. Storyline manifest

```ts
// storylines/<name>/index.ts
export default defineStoryline({
  id: "fashion-eur",
  brand: { storeName, agentName, persona, logo, colors },
  region: { name, currencyCode, countries, locale },
  payment: "stripe" | "manual",
  fixtures: "./fixtures",          // catalog, customers, orders, caps, agent-clients (JSON)
  smoke: "./smoke.md",             // extra happy-path steps for this storyline
})
```

Storylines import only from the template's public entry point (`@act/core`), enforced by ESLint
`no-restricted-imports`. Core never imports a storyline; it loads the active one by name.

## 5. Agent payment adapter

```ts
interface AgentPaymentAdapter {
  id: "stripe" | "manual" | string
  createCredential(consent: Consent): Promise<Credential>   // bound to amount, currency, expiry
  verify(credential: Credential, cart: Cart): Promise<void> // throws on mismatch
  settle(credential: Credential, order: Order): Promise<SettleResult>
  requiresUserStep: boolean
}
```

`stripe` is today's shared-payment-token flow moved behind the interface, with no behaviour change. `manual` approves
without a provider, for local storylines.

## 6. Agent registry

`agents/<id>.json`, typed by a schema in core:

| Field | Meaning |
| --- | --- |
| `id`, `name` | e.g. `shopper`, `reference-buyer`, `pda-local` |
| `kind` | `internal` (runs in this repo) or `external` (calls us) |
| `role` | `shopper`, `buyer`, `merchant`, `supplier` |
| `channels` | `web-chat`, `ucp`, `acp`, `poppy`, `mcp`, later `voice`, `a2a` |
| `principal` | how the trust core identifies it: `first-party-key`, `web-bot-auth`, `oauth-dpop` |
| `status` | `active` or `placeholder` |
| `extension` | for placeholders: link to `docs/extensions/<name>.md` |

Entries at start: `shopper` (active), `reference-buyer` (active), `pda-local` (active, external, lives in `~/aj/poc/pda`),
`procurement` (placeholder), `supplier-3p` (placeholder). `seed-agent-clients` reads the registry instead of a
hardcoded list.

## 7. Placeholders (docs only, no code)

`docs/extensions/<name>.md` for each, stating purpose, intended extension point, open questions:
`voice-livekit` (Python vs Node SDK open), `a2a`, `payment-paytm`, `forecasting-mcp`, `procurement-agent`,
`supplier-agent-3p`.

## 8. Harness

| Piece | Where |
| --- | --- |
| `CLAUDE.md`, `AGENTS.md` | repo root |
| Agents `implementer`, `tester` (Sonnet), `code-reviewer`, `design-reviewer` | `.claude/agents/` |
| Skills `boot-and-test`, `new-storyline`, `template-or-storyline` | `.claude/skills/` |
| Shared settings: hooks, status line, Medusa skills plugin, permissions | `.claude/settings.json` (committed) |
| `act` commands: `help`, `setup`, `slots`, `preflight`, `run`, `seed`, `check`, `test`, `smoke`, `ledger`, `statusline` | `scripts/` |
| Git hooks | `.githooks/` via `core.hooksPath` |
| Claude hooks: `format-on-edit`, `no-push`, `ledger-on-session-end` | `.claude/hooks/` |
| Task plan + verification checklist | `TASKS.md` |
| Run log (one entry per task) | `docs/RUNLOG.md` |
| Cost, token, model and time ledger (generated) | `.factory/ledger.jsonl` → `docs/LEDGER.md` |

### 8.1 Factory ledger

Claude Code writes every session to `~/.claude/projects/<folder>/<session>.jsonl` (subagents under
`<session>/subagents/`). Each assistant message carries `model`, `usage` (input, output, cache read, cache write),
`timestamp`, `gitBranch` and `sessionId`.

- Each task runs on branch `task/<ID>-<slug>`, so **branch = task**.
- `act ledger` scans the transcripts of this repo and its worktrees (`.worktrees/*`), groups by branch and model, and
  writes one row per task and model to `.factory/ledger.jsonl`: first and last timestamp, elapsed, active time,
  tokens by type, request count, estimated cost.
- Cost uses `.factory/prices.json` (per-model prices, checked against Anthropic's published pricing when written).
- `docs/LEDGER.md` is regenerated from the JSONL: per task, per phase, per model, and totals.
- A `SessionEnd` Claude hook runs `act ledger` so it stays current without anyone remembering.

## 9. Verification

The full checklist (V1-V20) is in `TASKS.md`. The template is done when every check passes on `fashion-eur` and the
shopper flows pass on `kirana-inr`.

## 10. Non-goals

- New capabilities (voice, A2A, Paytm, forecasting, procurement): placeholders only.
- Stripe with INR.
- Commerce engines other than Medusa; non-local deployment; production hardening.
- Edge-case, negative or coverage test suites; eval suites.
