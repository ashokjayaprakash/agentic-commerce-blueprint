---
name: boot-and-test
description: Boot the backend (:9000), storefront (:8000) and optionally PDA (:5173) locally, run the setup steps, the smoke checks (UCP, ACP, agent gateway, Poppy), the reference buyer agent and the backend test suites. Use before/after a task in AGENTIC-COMMERCE-TASKS.md, or when asked to run, start or test the app or the PDA flow.
---

# Boot and test (local)

Package manager is pnpm (npm in the PDA checkout). Never print values from `.env` files.

## 1. Preflight

```bash
docker ps --format '{{.Names}} {{.Ports}}' | grep postgres   # apps/backend/.env DATABASE_URL points at localhost:5434 (dtc-postgres)
lsof -iTCP:9000 -iTCP:8000 -iTCP:5173 -sTCP:LISTEN -P        # already running? reuse, don't start twice
curl -s localhost:11434/api/tags | head -c 300                 # Ollama up with gemma4:latest (shopper agent + PDA)
```

If `dtc-postgres` is not up: `docker start dtc-postgres`.

Required `.env` names (check presence with `grep -c '^NAME=' <file>`, never print values):
- `apps/backend/.env`: `AGENT_FIRST_PARTY_KEY`, `AGENT_ALLOW_LOCAL_DIRECTORIES=true`, `BETTER_AUTH_SECRET`, `PUBLIC_ORIGIN=http://localhost:8000`, `STRIPE_API_KEY` (sk_test_).
- `apps/storefront/.env`: the same `AGENT_FIRST_PARTY_KEY`, `AGENT_WBA_SIGNING_KEY` (generate with `node apps/storefront/scripts/gen-wba-key.mjs >> apps/storefront/.env`), `PUBLIC_ORIGIN`, `MODEL_PROVIDER=ollama`, `AGENT_AUTONOMY_LEVEL=L2`.

## 2. Setup (fresh DB or after a model change; all idempotent, from apps/backend)

```bash
pnpm exec medusa db:migrate                                          # Medusa + agentTrust module
pnpm exec medusa exec ./src/scripts/better-auth-migrate.ts           # Better Auth tables in schema better_auth
pnpm exec medusa exec ./src/scripts/seed-agent-clients.ts            # registry: reference buyer agent, PDA local
pnpm exec medusa exec ./src/scripts/seed-policy-caps.ts              # global policy cap from AGENT_MAX_*
pnpm exec medusa exec ./src/scripts/seed-mira-catalog.ts             # Mira demo catalog; idempotent, run before every demo
pnpm exec medusa exec ./src/scripts/seed-return-orders.ts           # two fresh returnable orders for Maya (each run adds two)
```

Empty catalog: `pnpm exec medusa exec ./src/scripts/seed-demo-products.ts`.
`seed-mira-catalog.ts` renames the four demo products to Mira's catalog, removes the fashion import and resets demo stock; it replaces `seed-retail-products` for the demo.
New migration for the agent-trust module: `pnpm exec medusa db:generate agentTrust` (the module key, not the folder name).

## 3. Boot (background, one Bash call each with run_in_background)

```bash
pnpm run backend:dev    > <scratchpad>/logs/backend.log 2>&1
pnpm run storefront:dev > <scratchpad>/logs/storefront.log 2>&1
```

Wait (about 30 s) with an until-loop on `curl -s -o /dev/null -w '%{http_code}' localhost:9000/health` = 200 and
`localhost:8000/.well-known/ucp` = 200. On failure, read the tail of the log. macOS has no `timeout` command.

If PDA at :5173 shows a blank page that freezes the tab, restart PDA's dev server (`npm start` in `../pda`): a long-running Vite server went stale after branch changes.

Edits to `apps/backend/src/api/middlewares.ts`, `src/lib/agent-gateway.ts` or `src/lib/oauth-handler.ts` need a
**full** backend restart (HMR doesn't re-register middleware matchers). Edits to `apps/storefront/next.config.js` or
`src/middleware.ts` need a storefront restart.

## 4. Smoke checks (all must be 200 / return data)

```bash
# Commerce and UCP/ACP
curl -s -o /dev/null -w '%{http_code}\n' localhost:9000/.well-known/ucp
curl -s -o /dev/null -w '%{http_code}\n' localhost:9000/.well-known/acp.json
curl -s -o /dev/null -w '%{http_code}\n' localhost:8000/.well-known/ucp
PK=$(grep '^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=' apps/storefront/.env | cut -d= -f2-)
curl -s -H "x-publishable-api-key: $PK" 'localhost:9000/store/products?limit=1' | head -c 200
curl -s -X POST localhost:8000/ucp/v1/catalog/search -H 'Content-Type: application/json' -d '{"query":"shirt"}' | head -c 200

# Agent discovery and Poppy (storefront origin; /oauth, /poppy and poppy.json are proxied to the backend)
for p in /.well-known/poppy.json /.well-known/oauth-authorization-server/oauth /poppy/openapi.json \
         /.well-known/ai-catalog.json /.well-known/http-message-signatures-directory /auth.md /robots.txt /oauth-ui/sign-in; do
  printf '%s %s\n' "$(curl -s -o /dev/null -w '%{http_code}' localhost:8000$p)" "$p"; done
curl -s -o /dev/null -w '%{http_code}\n' localhost:9000/oauth/ok    # Better Auth mounted

# Gateway: an unsigned call logs principal=anonymous; anonymous checkout completion is refused
curl -s localhost:9000/.well-known/ucp > /dev/null; grep 'decision principal=anonymous' <scratchpad>/logs/backend.log | tail -1
curl -s -X POST localhost:9000/ucp/checkout-sessions/x/complete | head -c 120   # {"type":"anonymous_checkout",...}
```

## 5. Reference buyer agent (signed Web Bot Auth purchase end to end)

```bash
pnpm --dir apps/buyer-agent start    # prints cart, checkout and an order ID
grep 'decision principal=verified' <scratchpad>/logs/backend.log | tail -3
```

## 6. PDA (personal agent, local mode) — only when the task needs it

```bash
cd /Users/ashokjayaprakash/aj/poc/pda && git branch --show-current   # main (local mode merged; never push it to origin)
npm start > <scratchpad>/logs/pda.log 2>&1                           # background; http://localhost:5173, no sign-in
curl -s localhost:5173/api/me                                       # {"email":"local@localhost","provider":"local",...}
```

Setup and config: `../pda/docs/local-mode.md` (`deployment.local.json` with `LOCAL_MODE` true and `PUBLIC_ORIGIN`
matching Vite's port; `.dev.vars` secrets). Model: `OLLAMA_MODEL_ID` (default `gemma4:latest`; `gemma4:26b` if it
stalls). For Claude, set `ANTHROPIC_API_KEY` in `../pda/.dev.vars` and restart PDA (`/api/entitlement` then shows
`"provider":"anthropic"`). Claude runs the whole flow first time; Gemma does search and sign-in but builds a wrong
`proposeOrder` body (PDA rejects it, nothing is sent); `qwen3.6:35b-a3b-mxfp8` thinks for minutes before acting.
For OpenRouter, set `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` in `../pda/.dev.vars` and restart PDA (precedence
OpenRouter, then Anthropic, then Ollama). Storefront agent on OpenRouter: `MODEL_PROVIDER=openai-compatible`,
`OLLAMA_BASE_URL=https://openrouter.ai/api/v1`, `MODEL_API_KEY`, `MODEL_ID` (see `.env.template`).

New chat (the chat-bubble icon left of Send) is a full reset: clears the chat and cards and signs PDA out of every
store. The store always shows its sign-in and consent pages (`prompt=login consent` in `src/lib/oauth-handler.ts`),
so every run after New chat goes discovery → sign-in → consent → order → status from scratch.

Test shopper for the store's sign-in page (local Better Auth only, test values): email `e2e-shopper@blueprint.test`, password `e2e-5d3183cdd847`. Sign up with it on a fresh DB.

Manual flow (a person in the browser): ask PDA to use the Poppy company `localhost:8000`, find a shirt and order one
with a Danish address → click the sign-in card → sign in (or sign up) on `localhost:8000/oauth-ui/sign-in` → approve consent → back in
PDA, approve the order card **once** (decline a repeat proposal; there is no duplicate guard) → order ID → ask for the
order's status (`getOrder`, "pending"). Name `localhost:8000` in each message: PDA's task scope is per message. PDA's
Activity page shows the protocol log. Verify with `GET localhost:9000/agent/spend?customer_email=<email>` and header
`Authorization: Agent <AGENT_FIRST_PARTY_KEY>` (read into a shell var, never print).

Scripted flow (no browser): drive PDA's websocket at `ws://localhost:5173/ws?workspace=<id from /api/me>` with
`{type:"submit", ...}` frames (shape in `../pda/src/use-pi-session.ts`); act as the browser with curl through
`/oauth-ui`; approve with the UI's frame `{type:"poppy.operation", issuer, operationId, revision, decision:"approve"}`.
Protocol-only alternative: PDA's interop adapter (`../pda/interop/README.md`).

Network check: sample `lsof -a -p <vite node + workerd PIDs> -i -n -P`; expect loopback only.

## 7. Tests (from apps/backend; servers need not be running)

Fast prototype (`CLAUDE.md`): happy-path sanity only; no new suites.

```bash
pnpm run test:unit                    # fast, no DB
pnpm run test:integration:modules     # throwaway DB on the .env Postgres
pnpm run test:integration:http        # boots the app against a throwaway DB, ~1 min
pnpm run test:unit -- <path>          # single file
```

HTTP/module logs are very noisy JSON; redirect to a log and filter:
`grep -vE '"level"' <log> | grep -E 'Tests:|Test Suites:|✓|✕|●|Expected|Received'`.
`stripe-agentic-ucp.e2e.spec.ts` needs `STRIPE_API_KEY` (sk_test_) and network access to api.stripe.com; it skips without the key.

Known baseline (2026-10-28): unit 21/21 pass; `stripe-agentic-ucp.e2e` 1/3 pass (total 100000 vs expected 2000, then 422
on complete); backend lint 0 errors; storefront lint has 16 pre-existing errors in files outside the agent work.

## 8. Report and stop

Report each service as `<service> → http://localhost:<port>` plus pass/fail per check and suite.
Stop servers with TaskStop on their background task IDs (or `lsof -tiTCP:9000 -sTCP:LISTEN | xargs kill`; same for 8000, 5173).
