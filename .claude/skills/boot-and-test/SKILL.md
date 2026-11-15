---
name: boot-and-test
description: Boot this repo's backend, storefront and MCP on the current slot with scripts/act, seed a fresh slot, run the smoke checks, the unit/integration tests and lint, and the manual PDA and browser flows. Use before or after a task in TASKS.md, or when asked to run, start or test the app.
---

# Boot and test (local, via act)

pnpm everywhere (npm in the PDA checkout). Never print values from `.env` files. Prototype rule: happy path only.

## 1. Flow

```bash
scripts/act preflight          # Postgres, model, env names, slot ports. Exit 1 = stop and report
scripts/act setup && scripts/act seed   # only on a fresh worktree/slot (new DB). Safe to rerun; each rerun adds 2 return orders
scripts/act run all            # prints one service line per service
scripts/act smoke              # V3-V10 pass/fail lines
scripts/act test               # backend unit tests (act test all adds the HTTP integration suite)
scripts/act check              # lint + tsc against baselines
scripts/act run stop           # when done
```

`act` picks this checkout's slot: slot 0 = main (backend 9000, storefront 8000, DB `act_template`), worktrees get
`9000+N` / `8000+N` and `act_template_N`. Logs: `.factory/logs/<service>.log`. If Postgres is down:
`docker start dtc-postgres`. Details of every command: `AGENTS.md` ("act commands", "Worktrees and slots").

Report each service as `<service> → http://localhost:<port> · storyline=<id> · slot=<n> · branch=<name>` (as `act run`
prints), plus pass/fail per check and suite.

## 2. Restart notes

Edits to `apps/backend/src/api/middlewares.ts`, `src/lib/agent-gateway.ts` or `src/lib/oauth-handler.ts` need a
**full** backend restart (`act run stop`, `act run backend`); HMR doesn't re-register middleware matchers. Edits to
`apps/storefront/next.config.js` or `src/middleware.ts` need a storefront restart.

**Voice (LiveKit) check:** the local `livekit-server --dev` has no dashboard. After `act run voice`, see live rooms
and participants with the `lk` CLI (dev keys, port 7880+slot):
`lk room list --url http://localhost:<7880+N> --api-key devkey --api-secret secret` (then
`lk room participants list <room>` with the same flags). Worker logs: `.factory/logs/voice.log`.

## 3. Known baselines (imported at blueprint af3a362, re-measured in A1/A2)

- Unit 21/21. `stripe-agentic-ucp.e2e` 1/3 (total 100000 vs expected 2000, then 422 on complete); it needs
  `STRIPE_API_KEY` (sk_test_) and network, and skips without the key. Module integration finds no tests.
- Backend lint 0 errors; storefront lint 16 pre-existing errors; storefront tsc clean; backend tsc 4 pre-existing errors
  (`stripe-agentic-ucp.e2e.spec.ts` 196/335/336, `seed-demo-customer.ts` 36).
- HTTP/module test logs are very noisy JSON; redirect to a file and filter:
  `grep -vE '"level"' <log> | grep -E 'Tests:|Test Suites:|✓|✕|●|Expected|Received'`.
- macOS has no `timeout` command; wait with an until-loop on `curl` instead.

## 4. Browser flows (V11 purchase, V12 return)

Drive in the browser (claude-in-chrome) on the storefront origin of your slot. The shopper agent assistant: search, add,
consent, pay, order. Payment uses the **Stripe test card typed into Stripe's own card field** (the agent never holds a
card); with a `manual` payment storyline there is no card step. Return: on a seeded returnable order (Maya, from
`seed-return-orders`), ask for a return, confirm the return quote card, check the return exists in Medusa admin. Model
for the shopper agent: Ollama `gemma4:latest` by default, or `MODEL_PROVIDER=openai-compatible` (see `.env.template`).

## 5. PDA (personal agent, external, local mode) — only when the task needs it (V13)

PDA is out of scope for now (TASKS.md 0.1a).

```bash
cd ../pda && git branch --show-current   # main (local mode merged; never push it)
npm start > <scratchpad>/logs/pda.log 2>&1                           # background; http://localhost:5173, no sign-in
curl -s localhost:5173/api/me                                       # {"email":"local@localhost","provider":"local",...}
```

Setup and config: `../pda/docs/local-mode.md` (`deployment.local.json` with `LOCAL_MODE` true and `PUBLIC_ORIGIN`
matching Vite's port; `.dev.vars` secrets). Model: `OLLAMA_MODEL_ID` (default `gemma4:latest`; `gemma4:26b` if it
stalls). **Anthropic key note:** Claude runs the whole flow first time; Gemma does search and sign-in but builds a wrong
`proposeOrder` body (PDA rejects it, nothing is sent). So set `ANTHROPIC_API_KEY` in `../pda/.dev.vars` (human step H3)
and restart PDA (`/api/entitlement` then shows `"provider":"anthropic"`). `qwen3.6:35b-a3b-mxfp8` thinks for minutes
before acting. OpenRouter: `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `../pda/.dev.vars` (precedence OpenRouter,
Anthropic, Ollama). If PDA's page is blank and freezes the tab, restart its dev server (`npm start` in `../pda`).

New chat (chat-bubble icon left of Send) is a full reset: clears chat and cards and signs PDA out of every store. The
store always shows its sign-in and consent pages (`prompt=login consent` in `src/lib/oauth-handler.ts`), so every run
goes discovery, sign-in, consent, order, status from scratch.

Test shopper for the store's sign-in page (local Better Auth only, test values): email `e2e-shopper@blueprint.test`,
password `e2e-5d3183cdd847`. Sign up with it on a fresh DB.

Manual flow: ask PDA to use the Poppy company `localhost:<storefront port>`, find a shirt and order one with a Danish
address (for the fashion storyline) -> click the sign-in card -> sign in or sign up on `/oauth-ui/sign-in` -> approve
consent -> back in PDA approve the order card **once** (decline a repeat proposal; no duplicate guard) -> order ID ->
ask for the order's status (`getOrder`, "pending"). Name the store host in each message: PDA's task scope is per
message. PDA's Activity page shows the protocol log. Verify with `GET <backend>/agent/spend?customer_email=<email>`
and header `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` (read into a shell variable, never print).

Scripted flow (no browser): drive PDA's websocket at `ws://localhost:5173/ws?workspace=<id from /api/me>` with
`{type:"submit", ...}` frames (shape in `../pda/src/use-pi-session.ts`); act as the browser with curl through
`/oauth-ui`; approve with `{type:"poppy.operation", issuer, operationId, revision, decision:"approve"}`. Protocol-only
alternative: PDA's interop adapter (`../pda/interop/README.md`). Network check: `lsof -a -p <vite node + workerd PIDs>
-i -n -P`; expect loopback only.
