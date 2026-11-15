# Agentic Commerce Template

A reusable template for agentic commerce on Medusa 2.x and Next.js. One shared core (trust, protocols, agent runtime,
payments) serves every use case; each use case is a **storyline**: brand, persona, region, data and payment choice.

Built from `agentic-commerce-blueprint` @ `af3a362`. Design: [`docs/TRD.md`](docs/TRD.md). Plan and checklist:
[`TASKS.md`](TASKS.md). What was done: [`docs/RUNLOG.md`](docs/RUNLOG.md). Decisions: [`docs/decisions.md`](docs/decisions.md).

## What's inside

| Part | Where |
| --- | --- |
| Medusa backend: commerce, agent gateway (Web Bot Auth, OAuth + DPoP), consent, policy caps, audit, UCP/ACP/Poppy | `apps/backend` |
| Next.js storefront + shopper agent (AI SDK, Ollama Gemma 4 or Anthropic) | `apps/storefront` |
| MCP server, reference buyer agent | `apps/mcp`, `apps/buyer-agent` |
| Storyline schema and loader, agent registry schema | `packages/core` (`@act/core`) |
| Storylines | `storylines/fashion-eur` (Stripe, EUR), `storylines/kirana-inr` (manual payment, INR, Hinglish) |
| Agent payment adapters | `apps/storefront/src/lib/payment` (`stripe`, `manual`) |
| Agent registry | `agents/` |
| Future capabilities (placeholders) | `docs/extensions/` (voice, A2A, Paytm, forecasting, procurement, suppliers) |

## Quick start

Needs Node 22+, pnpm 10, Docker Postgres (`dtc-postgres` on 5434), Ollama with `gemma4:latest` (or an Anthropic key).

```bash
scripts/act setup                      # hooks, pnpm install
# copy apps/backend/.env.template and apps/storefront/.env.template to .env and fill them (see AGENTS.md)
STORYLINE=kirana-inr scripts/act seed  # creates and seeds this slot's database for the storyline
STORYLINE=kirana-inr scripts/act run all
STORYLINE=kirana-inr scripts/act smoke
scripts/act run stop
```

`scripts/act help` lists every command. Each git worktree gets its own slot (ports `9000+N` / `8000+N` and its own
database), so parallel work never collides. A new database has a new publishable key; `act` handles it for worktree
slots, and for slot 0 set `NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY` after the first seed.

## Add a use case

Ask Claude Code to use the **`new-storyline`** skill with a short brief (use case, names, persona and language,
region/currency/locale, payment adapter, catalog). It creates `storylines/<id>/` (manifest + fixtures), seeds a slot
and runs the smoke checks. `storylines/kirana-inr` is the reference example.

## Where does a change go?

Use the **`template-or-storyline`** skill. Short version: anything a second storyline would need, or that touches
trust, protocols, payments or the agent runtime, goes in the template; data, copy, persona and provider choices go in
the storyline; a new capability gets an extension point in the template and its implementation in the storyline.
Every decision is logged in `docs/decisions.md`.

## Cost and time ledger

`scripts/act ledger` writes `docs/LEDGER.md`: tokens, active time, model split and estimated cost per task (branch
`task/<ID>-...`), phase and model, from Claude Code's local session logs. Costs are estimates at list prices, not a bill.
Start Claude Code sessions in this folder so work is attributed correctly.
