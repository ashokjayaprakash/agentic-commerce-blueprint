# Agentic Commerce Template

A reusable template for agentic commerce on Medusa 2.x and Next.js. One shared core (trust, protocols, agent runtime,
payments) serves every use case; each use case is a **storyline**: brand, persona, region, data and payment choice.

Built from `agentic-commerce-blueprint` @ `af3a362`, tagged `v0.1`. Design: [`docs/TRD.md`](docs/TRD.md). Plan and
checklist: [`TASKS.md`](TASKS.md). What was done: [`docs/RUNLOG.md`](docs/RUNLOG.md). Decisions:
[`docs/decisions.md`](docs/decisions.md). Cost and time: [`docs/LEDGER.md`](docs/LEDGER.md).

> Local prototype only. Everything runs on one machine; all credentials below are local test values.

## Architecture

```mermaid
flowchart LR
  subgraph Callers
    H["Shopper<br/>(browser)"]
    M["Merchant<br/>(browser)"]
    BA["Reference buyer agent<br/>apps/buyer-agent<br/>key directory :8787"]
    MC["MCP client<br/>(Claude, IDE)"]
    PDA["Personal agent (PDA)<br/>:5173 · out of scope"]
  end

  subgraph SF["Storefront · Next.js · :8000+N"]
    UI["Shop UI<br/>/[country]/..."]
    AST["Shopper agent 'Munna' / 'Mira'<br/>/api/assistant · AI SDK"]
    PAY["Payment adapter<br/>stripe | manual"]
    SUCP["UCP surface<br/>/ucp/mcp · /ucp/v1 · /.well-known/ucp"]
    OUI["OAuth sign-in / consent<br/>/oauth-ui/*"]
  end

  subgraph BE["Backend · Medusa 2.22 · :9000+N"]
    GW["Agent gateway<br/>Web Bot Auth · DPoP · rate limit<br/>policy caps · audit"]
    PROT["Protocols<br/>UCP /ucp/* · ACP /acp/* · Poppy /poppy/*"]
    OA["OAuth server<br/>Better Auth /oauth/*"]
    CORE["Commerce core<br/>catalog · cart · orders · regions<br/>store API /store/*"]
    ADM["Medusa Admin<br/>/app"]
    TRUST["agent-trust module<br/>principals · consents · audit"]
  end

  subgraph Infra["Local infrastructure"]
    PG[("PostgreSQL 15<br/>docker dtc-postgres :5434<br/>db per slot + storyline")]
    OL["Ollama :11434<br/>gemma4:latest"]
    ANT["Anthropic API<br/>(optional model)"]
    STR["Stripe test mode<br/>(fashion-eur only)"]
  end

  CFG["storylines/&lt;id&gt;/storyline.json<br/>+ fixtures · via @act/core"]

  H --> UI --> CORE
  H --> AST
  AST -->|tools over UCP| PROT
  AST --> PAY
  PAY -->|stripe: shared payment token| STR
  PAY -->|manual: system provider| PROT
  AST --> OL
  AST -.-> ANT
  M --> ADM
  BA -->|signed UCP/ACP| GW
  PDA -.->|Poppy + OAuth| GW
  MC --> MCPS["MCP server apps/mcp<br/>(stdio)"] --> CORE
  UI --> SUCP
  OUI --> OA
  GW --> PROT --> CORE
  GW --> TRUST
  OA --> TRUST
  CORE --> PG
  TRUST --> PG
  OA --> PG
  CFG -.-> SF
  CFG -.-> BE
```

Request path for an agent purchase (kirana): shopper asks the assistant → assistant searches and builds a cart over UCP
(cart and checkout carry the storyline currency) → the shopper approves the pay card (recorded consent) → the `manual`
adapter settles through Medusa's system payment provider → order created → `getOrder` reads it back. Every agent call
passes the gateway (identity, caps, audit).

## Deployment stack

| Layer | Technology | Version | Where |
| --- | --- | --- | --- |
| Runtime | Node.js | 22+ (tested on 24.21) | host |
| Package / task runner | pnpm workspaces + Turborepo | pnpm 10.11 | repo root |
| Commerce backend | Medusa | 2.22.0 | `apps/backend` |
| Agent protocols | `@financedistrict/medusa-plugin-agentic-commerce` (UCP, ACP) + custom Poppy routes | 1.1.6 | `apps/backend` |
| Identity | Better Auth (OAuth provider, DPoP-bound sessions), Web Bot Auth (RFC 9421) | 1.7 | `apps/backend` |
| Storefront | Next.js (App Router) + React + Tailwind | 16.3 / 19.0 | `apps/storefront` |
| Shopper agent | Vercel AI SDK | 7.0 | `apps/storefront/src/lib/ai` |
| LLM | Ollama `gemma4:latest` (default) or Anthropic (`MODEL_PROVIDER`) | — | host :11434 / API |
| Payments | Stripe test mode (`stripe` adapter) or Medusa system provider (`manual` adapter) | stripe 15.12 | `apps/storefront/src/lib/payment` |
| Database | PostgreSQL in Docker (`dtc-postgres`, image `postgres:15`) | 15 | host :5434 |
| Storyline config | `@act/core` (zod schema + loader) | 0.0.0 | `packages/core`, `storylines/` |
| MCP server | `@modelcontextprotocol/sdk`, stdio | — | `apps/mcp` |
| Redis | not used (in-memory defaults) | — | — |

## Ports and resources

`scripts/act` gives every checkout a **slot** N: the main checkout is slot 0, each git worktree claims the next free
slot (max 3). Ports and databases follow the slot, so parallel checkouts never collide.

| Resource | Slot 0 (main checkout) | Slot N (worktree) | Notes |
| --- | --- | --- | --- |
| Backend (Medusa) | http://localhost:9000 | `9000+N` | API, protocols, OAuth, Admin |
| Medusa Admin (merchant) | http://localhost:9000/app | `9000+N/app` | login below |
| Storefront (Next.js) | http://localhost:8000 | `8000+N` | shop + shopper agent |
| MCP server | stdio (port `7000+N` reserved, unused) | — | `node apps/mcp/dist/index.js` |
| Reference buyer agent key directory | http://localhost:8787 | 8787 (fixed; one run at a time) | only while `act smoke` V10 runs |
| PostgreSQL | localhost:5434 (`dtc-postgres`) | same server | shared container |
| Database | `act_template` (fashion-eur), `act_template_kirana_inr` | `act_template_N`, `act_template_N_<storyline>` | one DB per slot + storyline |
| Ollama | http://localhost:11434 | same | `gemma4:latest`, `gemma4:26b` |
| PDA (personal agent) | http://localhost:5173 | — | separate repo `../pda`; out of scope for now |
| Logs | `.factory/logs/<service>.log` | `<worktree>/.factory/logs/` | gitignored |

`scripts/act slots` prints the live table (● listening, ○ free).

### Key URLs (slot 0)

| What | URL |
| --- | --- |
| Shop home (kirana) | http://localhost:8000/in |
| Shop home (fashion) | http://localhost:8000/gb |
| Shopper agent API | `POST http://localhost:8000/api/assistant` (the assistant panel in the shop UI) |
| Merchant admin | http://localhost:9000/app |
| Backend health | http://localhost:9000/health |
| Store API | http://localhost:9000/store/products (header `x-publishable-api-key`) |
| UCP discovery | http://localhost:9000/.well-known/ucp · http://localhost:8000/.well-known/ucp |
| ACP discovery | http://localhost:9000/.well-known/acp.json |
| UCP REST / MCP (storefront) | http://localhost:8000/ucp/v1 · http://localhost:8000/ucp/mcp |
| Poppy | http://localhost:8000/.well-known/poppy.json · http://localhost:8000/poppy/openapi.json |
| OAuth metadata / sign-in | http://localhost:8000/.well-known/oauth-authorization-server/oauth · http://localhost:8000/oauth-ui/sign-in |
| Agent spend (first-party) | `GET http://localhost:9000/agent/spend?customer_email=…` with `Authorization: Agent <AGENT_FIRST_PARTY_KEY>` |

## Credentials (local test values)

| Who | Where | Email | Password |
| --- | --- | --- | --- |
| Merchant admin | Medusa Admin http://localhost:9000/app | `admin@act.local` | `act-admin-local` |
| Demo shopper | Storefront account and OAuth sign-in | `e2e-shopper@blueprint.test` | `e2e-5d3183cdd847` |
| Stripe test card (fashion-eur only) | Stripe card field | `4242 4242 4242 4242` | any future expiry, any CVC |

`scripts/act seed` creates the admin user in each slot's database if it is missing. Secrets (Stripe keys, JWT/cookie
secrets, `AGENT_FIRST_PARTY_KEY`, signing keys) live only in `apps/*/.env`, which are gitignored; templates are in
`apps/*/.env.template`.

## Storylines

| Storyline | Store / agent | Region, currency, locale | Payment | Seeding |
| --- | --- | --- | --- | --- |
| `kirana-inr` (focus) | Sharma Kirana / Munna (Hinglish) | India, INR, en-IN | `manual` | fixtures (27 products, 55 pack-size variants) |
| `fashion-eur` | Mira | Europe, EUR, en-US | `stripe` | legacy seed scripts |

Pick one with `STORYLINE=<id>` on any `act` command (default `fashion-eur`).

## Quick start

```bash
scripts/act setup                               # git hooks, pnpm install, builds @act/core
# first time: copy apps/backend/.env.template and apps/storefront/.env.template to .env and fill them (see AGENTS.md)
export STORYLINE=kirana-inr
scripts/act seed                                # create + seed this slot's DB (also the admin user)
scripts/act run all                             # backend :9000, storefront :8000
scripts/act smoke                               # V3-V10 checks (V10 buyer agent needs fashion-eur)
scripts/act run stop
```

Prerequisites: Docker with `dtc-postgres` running (`docker start dtc-postgres`), Ollama with `gemma4:latest` (or
`MODEL_PROVIDER=anthropic` + key), Node 22+, pnpm 10. `scripts/act help` lists every command.

## Channels: web and POS

A storyline lists the sales channels it serves in `storyline.json` (`"channels": ["web"]` by default; `kirana-inr` is
`["pos"]`). A channel is a Medusa sales channel; the tools are the same on every channel (UCP REST `/ucp/v1`, MCP
`/ucp/mcp`, backend `/ucp/*`), only the channel rules differ.

| | web (delivery) | POS (counter sale) |
| --- | --- | --- |
| Flow | search, cart, address and buyer details, shipping, pay | search, cart, place order |
| Shipping | Standard Shipping (customer address) | Counter pickup, price 0, chosen automatically |
| Address | asked | not asked (the store's own address, from `store.address`, is filled in) |
| Buyer | email required | walk-in `walkin@<storyline-id>.local` unless the caller sends an email |
| Payment | storyline adapter | storyline adapter (kirana: `manual`); the "Place order" card still asks the shopper to approve |

`act seed` creates the `POS` sales channel, its own publishable key, the Counter pickup option and the walk-in customer
for a storyline with `pos`. A POS client sends that key on its UCP calls (`x-publishable-api-key: <POS key>`; read it
from the Admin under Settings, Publishable API keys, "POS"; never commit it) and then calls the same tools, e.g.
`create_checkout` with just `line_items`: the checkout comes back `ready_for_complete` with Counter pickup selected.
Without the key the call is a normal web call. The shopper agent sends the key itself on a POS storyline
(`POS_PUBLISHABLE_KEY`, filled in by `act run` from the slot's database). Design notes: `docs/decisions.md` (F1).

## Add a use case

Use the **`new-storyline`** skill with a short brief (use case, names, persona and language, region/currency/locale,
payment adapter, catalog). It creates `storylines/<id>/` (manifest + fixtures), seeds a slot and runs the smoke checks.
`storylines/kirana-inr` is the reference example.

## Where does a change go?

Use the **`template-or-storyline`** skill: anything a second storyline would need, or that touches trust, protocols,
payments or the agent runtime, goes in the template; data, copy, persona and provider choices go in the storyline; a
new capability gets an extension point in the template and its implementation in the storyline (see
`docs/extensions/`). Every decision is logged in `docs/decisions.md`.

## Cost and time ledger

`scripts/act ledger` writes `docs/LEDGER.md`: tokens, active time, model split and estimated cost per task (branch
`task/<ID>-...`), phase and model, from Claude Code's local session logs. Costs are estimates at list prices, not a bill.
Start Claude Code sessions in this folder so work is attributed correctly.

## Known gaps (v0.1)

- PDA flow is out of scope; the reference buyer agent (`act smoke` V10) and the old eval cases assume the fashion catalog.
- Policy-cap env vars are still named `AGENT_MAX_*_EUR` (values are in the storyline currency).
- `agents/` registry is documentation; seeding still uses `seed-agent-clients`.
