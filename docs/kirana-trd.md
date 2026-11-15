# TRD — Kirana Commerce Agent (Phase 1 demo MVP)

> **Status:** draft for review · **Date:** 2026-11-15 · **Source PRD:**
> [Kirana Commerce Agent – PRD & Demo Flow](https://claude.ai/artifact/JkDY6WV3i8oYMVNrvDYuPy) · **Builds on:**
> [`TRD.md`](./TRD.md) (template) and the POS channel on `task/F1-pos`
> **Mode:** fast prototype, local only. Testing is the PRD demo flow (UC1–UC6) passing three times in a row. No
> edge-case, negative or coverage suites.

## 1. Purpose and scope

Phase 1 delivers one loop on this template: a shopper builds a bill by voice at a simulated Paytm Soundbox and pays an
exact-amount QR. Stock and lost sales update. A Restock agent then buys from one human and one agent distributor
within an owner mandate, approved by voice.

**In scope:** PRD UC1–UC6, the Phase 1 demo flow, seed data with a reset button, and the fallback switches.
**Out of scope (PRD "Not in Phase 1"):** real payments and deliveries, loans, login and accounts, GST invoicing.
Dictation (UC7) and observation (UC8) modes are Phase 2, and the shopper-agent channel (UC9) is Phase 3. This TRD
only says where those plug in (section 12).

The design rule: **reuse what is built, add the smallest piece for each gap.** Section 3 maps every PRD capability to
built code, an extension or new code.

## 2. Decisions

| ID  | Decision                                                                                                                                                                                                  | Why                                                                                                                                                      |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | The store is this template's Medusa backend. The PRD fallback (a plain SQLite/JSON store) is dropped.                                                                                                     | Catalog, carts, orders, stock, POS channel, policy caps and audit already exist. This answers the PRD's first open question.                             |
| K2  | Everything is TypeScript: Medusa backend, Next.js storefront agent runtime (AI SDK), `apps/mcp`. No Python, no Mastra.                                                                                    | One language, matches the existing agent runtime. Answers the PRD's TypeScript-or-Python question.                                                       |
| K3  | A new storyline, `kirana-chennai` (Murugan's shop, Tamil/English, PRD catalog), built on the POS channel. `kirana-inr` stays as it is.                                                                    | The PRD shop, language and catalog differ from `kirana-inr` (Sharma Kirana, Bengaluru, Hinglish). A new storyline keeps the existing smoke checks green. |
| K4  | A **bill** is a Medusa cart in the POS sales channel. Paying the bill completes the checkout as a walk-in counter sale.                                                                                   | This is exactly what `task/F1-pos` built. No new bill model.                                                                                             |
| K5  | Line states (auto-picked / needs choice / not available) are computed in code from seeded sales share and stock. They are not decided by the LLM.                                                         | Makes the demo repeatable (PRD risk "LLM picks a different item").                                                                                       |
| K6  | Restock decisions (what to reorder, which offer, buy now or wait, mandate) are a pure function in code. The LLM writes only the spoken explanations, with a template string as fallback.                  | Same reason. The PRD rules are exact and fully stated.                                                                                                   |
| K7  | Distributor B is a deterministic simulated agent (list, next-truck and floor prices, an upsell), not an LLM.                                                                                              | Repeatable negotiation that always lands on ₹2,520.                                                                                                      |
| K8  | The mandate lives in the storyline (`restock.mandate`) and is enforced server-side when a purchase order is created. Phase 1 has no owner settings screen.                                                | The PRD says "owner sets once". The existing `policy_cap` has no weekly window or distributor allowlist.                                                 |
| K9  | The audit log reuses `agent_trust.audit_event`.                                                                                                                                                           | A trail with principal, action, outcome and detail already exists.                                                                                       |
| K10 | Payment stays on the `manual` adapter. The QR is a UPI intent for the exact amount. Paytm staging is an optional confirm path behind the same adapter (open question Q2).                                 | The template TRD's D10 keeps Stripe/INR out. `payment-paytm.md` is still an open extension.                                                              |
| K11 | Voice is a browser page (a simulated Soundbox) using Sarvam Saaras (speech-to-text) and Bulbul (text-to-speech) through server routes. Fallbacks are Chrome `ta-IN` speech recognition, then typed input. | No hardware. Keys stay server-side.                                                                                                                      |
| K12 | The reasoning model is set by the existing `MODEL_PROVIDER=openai-compatible`, pointed at Sarvam. If tool calling fails (Q3), use `MODEL_PROVIDER=anthropic`.                                             | No new provider code: `apps/storefront/src/lib/ai/config.ts` already supports this.                                                                      |

Placement (template TRD section 3.1): POS, merchant tools, the restock engine and the distributor endpoints go in the
**template**, switched on by storyline fields, the same way POS is switched on by `channels: ["pos"]`. Storylines
are JSON only (`docs/decisions.md`). Persona, catalog, aliases, sales stats, distributors, quotes and mandate go in the
**storyline**. Each of these gets one line in `docs/decisions.md` through the `template-or-storyline` skill.

## 3. Capability map: PRD to code

| PRD capability                                                                                          | Status                      | Where it is / goes                                                                                     |
| ------------------------------------------------------------------------------------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------ |
| Catalog, variants, prices, stock                                                                        | **Built**                   | Medusa product, pricing and inventory, seeded by `seed-storyline.ts` from `fixtures/catalog.json`      |
| Counter (POS) sale: own sales channel, publishable key, Counter pickup at ₹0, walk-in buyer, no address | **Built (F1, uncommitted)** | `lib/pos.ts`, `lib/pos-channel.ts`, `middlewares.ts`, `seed-storyline.ts` POS block                    |
| Agent runtime with cart, checkout and purchase tools, autonomy levels, consent                          | **Built**                   | `storefront/src/lib/ai/tools.ts`, `policy.ts`, `api/assistant/route.ts` (POS purchase flow in F1)      |
| Payment without a provider                                                                              | **Built**                   | `manual` payment adapter (`storefront/src/lib/payment/`)                                               |
| Audit trail                                                                                             | **Built**                   | `agent_trust.audit_event`                                                                              |
| Agent registry entries for the procurement agent and supplier                                           | **Placeholder → activate**  | `agents/procurement.json`, `agents/supplier-3p.json`                                                   |
| Tamil/English aliases, sales share, avg daily sales, price history                                      | **Extend**                  | New optional fields in `catalog.json`, stored in product/variant `metadata`                            |
| Merchant tools (`check_stock` … `create_purchase_order`)                                                | **New**                     | Backend routes `/merchant/*` (section 6) plus one tool module shared by the counter and restock agents |
| Bill line states, sanity check, merchant review                                                         | **New**                     | `/merchant/bills` routes and the review panel                                                          |
| Exact-amount UPI QR, simulate payment, Paytm callback                                                   | **New (thin)**              | QR card in the counter page, `/merchant/bills/:id/pay`                                                 |
| Lost-sale log, days-of-stock forecast, price trend                                                      | **New**                     | `kirana_ops` module (section 5) and `/merchant/forecast`                                               |
| Restock agent, distributors A and B, mandate, voice approval                                            | **New**                     | Restock engine (backend), distributor pages and routes, `/restock` UI                                  |
| Soundbox voice (Sarvam STT/TTS)                                                                         | **New**                     | `storefront/src/app/api/voice/*`, counter page                                                         |
| Demo screen (Soundbox, audit log, Distributor A phone) and reset button                                 | **New**                     | Storefront route `/[countryCode]/demo`, `/merchant/demo/reset`                                         |

## 4. Architecture

```mermaid
flowchart LR
  subgraph Browser
    SB[Soundbox page<br/>push-to-talk, bill, QR]
    MR[Merchant review<br/>+ restock panel]
    AL[Audit log]
    DA[Distributor A<br/>phone page]
  end
  subgraph Storefront[Next.js storefront]
    VO[/api/voice/stt · tts/]
    CA[Counter agent<br/>/api/assistant, POS flow]
    RA[/api/restock/run<br/>explanations + summary/]
  end
  subgraph Backend[Medusa backend]
    MT[/merchant/* tools/]
    UCP[/ucp/carts · checkout-sessions<br/>+ posChannel middleware/]
    RE[Restock engine<br/>pure rules]
    DB[(Distributor B sim<br/>/distributors/b/*)]
    KO[(kirana_ops module<br/>lost_sale · quote · purchase_order)]
    AT[(agent_trust<br/>audit_event)]
    MED[(Medusa product,<br/>inventory, cart, order)]
  end
  SARVAM[[Sarvam Saaras / Bulbul / LLM]]
  SB --> VO --> SARVAM
  SB --> CA --> MT
  CA --> SARVAM
  MR --> RA --> MT
  MT --> UCP --> MED
  MT --> KO
  MT --> RE
  RE --> DB
  RE -->|quote request| DA
  MT --> AT
  AL -->|poll 1s| MT
```

All agents read and write the shop **only through the merchant tools** (PRD functional requirement). There is one
definition, used in two ways:

- **Backend HTTP routes** `/merchant/*` hold the logic and are the single source of truth.
- **`apps/storefront/src/lib/merchant/tools.ts`** wraps each route as an AI SDK tool for the counter and restock
  agents.
- **`apps/mcp`** registers the same routes as MCP tools (stdio), so Claude or an external agent can drive the shop
  with the same interface. This is a stretch goal for Phase 1 and required by Phase 3.

The counter agent is the existing shopper agent running with the POS purchase flow (F1). Its tool set grows to the
merchant tools; the web tools stay for the `web` channel.

## 5. Data model

### 5.1 Storyline (`storylines/kirana-chennai/storyline.json`)

The existing schema in `packages/core/src/storyline.ts` plus one optional `restock` block:

```jsonc
{
  "id": "kirana-chennai",
  "brand": {
    "storeName": "Murugan Stores",
    "agentName": "Kanmani",
    "persona": "…Tamil/English, short spoken replies…",
  },
  "region": {
    "name": "India",
    "currencyCode": "inr",
    "countries": ["in"],
    "locale": "ta-IN",
  },
  "payment": "manual",
  "channels": ["pos"],
  "store": {
    "address": { "street": "…", "city": "Chennai", "postalCode": "600017" },
    "upiVpa": "murugan@paytm",
  },
  "voice": {
    "sttLanguage": "ta-IN",
    "ttsSpeaker": "<bulbul speaker>",
    "yesWords": ["aamaa", "sari", "yes", "ok"],
    "billWords": ["bill pannu", "that's all"],
  },
  "restock": {
    "reorderDays": 15,
    "mandate": {
      "weeklyLimit": 15000,
      "approvalAbove": 5000,
      "distributors": ["sri-balaji", "chennai-wholesale"],
    },
    "distributors": "./fixtures/distributors.json",
  },
  "fixtures": "./fixtures",
  "smoke": { "productQuery": "atta" },
}
```

New schema fields: `store.upiVpa`, `voice` and `restock`, all optional. `locale: "ta-IN"` must still format ₹
correctly with `Intl` (check during F2; if not, keep `en-IN`). Brand and agent names above are placeholders for the
owner to pick.

### 5.2 Catalog fixtures (`fixtures/catalog.json`), extended

Each product may carry these optional fields, written to `metadata` by `seed-storyline.ts`:

| Field               | Level   | Example                                                 | Used by                                   |
| ------------------- | ------- | ------------------------------------------------------- | ----------------------------------------- |
| `aliases`           | product | `["சூரியகாந்தி எண்ணெய்", "sooriyagandhi ennai", "oil"]` | `check_stock` matching                    |
| `group`             | product | `"sunflower-oil"`                                       | variant choice across brands; substitutes |
| `salesShare`        | variant | `0.43`                                                  | line state: auto-picked when ≥ 0.80       |
| `avgDailySales`     | variant | `3`                                                     | forecast                                  |
| `reorderQty`        | variant | `30`                                                    | restock                                   |
| `unit`              | variant | `"pouch"`, `"kg"`                                       | replies, purchase orders                  |
| `purchasePrices`    | variant | `[168, 171, 174]` (oldest first)                        | price trend                               |
| `lostSalesThisWeek` | variant | `5`                                                     | seeds `lost_sale` rows                    |

The seven PRD key items are seeded exactly as in the PRD table: Aashirvaad 5 kg (₹285, stock 0), Pillsbury Chakki
5 kg (₹265, 20), Gold Winner 1 L (₹185, 13), Sundrop (₹195, 40), Freedom (₹170, 40), sugar loose (₹58/kg, 40 kg),
Chakra Gold 250 g (₹150, 40). Add about 20 filler items with 20+ days of stock. Brand-named products are a demo
fixture only. Sugar is sold per kg and bought in 50 kg bags, so `purchaseUnit: "bag"` and `purchaseUnitQty: 50`
convert between the two.

### 5.3 `kirana_ops` module (new, `apps/backend/src/modules/kirana-ops/`)

| Model            | Fields                                                                                                                                                                                          | Notes                                                                |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `lost_sale`      | `id`, `variant_id`, `requested_text`, `qty`, `substitute_variant_id?`, `bill_id?`, `ts`                                                                                                         | One row per "not available" request, also when a substitute was sold |
| `quote_request`  | `id`, `run_id`, `distributor_id`, `items` (json: variant, qty, days_left, trend), `status` (`sent`/`answered`/`expired`), `token`                                                               | `token` opens the Distributor A page without login                   |
| `quote`          | `id`, `quote_request_id`, `distributor_id`, `variant_id`, `round`, `unit_price`, `delivery_date`, `scheme?`, `credit_days`, `kind` (`offer`/`counter`/`upsell`), `from` (`distributor`/`agent`) | Every offer and counter-offer, used for negotiation history          |
| `purchase_order` | `id`, `run_id`, `distributor_id`, `lines` (json), `total`, `delivery_date`, `payment_terms`, `status` (`proposed`/`approved`/`placed`/`declined`)                                               | Created by `create_purchase_order`                                   |
| `restock_run`    | `id`, `status` (`collecting`/`deciding`/`awaiting_approval`/`done`), `decisions` (json), `summary_text`                                                                                         | One per "Run restock check"                                          |

Distributors are fixture data (`fixtures/distributors.json`), not a table: id, name, kind (`human`/`agent`), credit
days, payment terms. For B it also holds per-item `listPrice`, `listDeliveryDays`, `truckPrice`, `truckDays`,
`floorPrice` and an `upsell`. All of the PRD "Distributor quotes" table goes in this file.

Money is stored in major units (rupees), following the existing decision for kirana fixtures.

### 5.4 Audit events (existing table)

`principal_type: "agent"`, `agent_client_id`: `counter` | `procurement` | `distributor-b`. Actions:

`bill.line_added`, `bill.needs_choice`, `lost_sale.logged`, `bill.confirmed`, `bill.paid`, `restock.started`,
`forecast.computed`, `quote.requested`, `quote.received`, `quote.countered`, `quote.accepted`, `upsell.declined`,
`decision.made`, `mandate.checked`, `approval.requested`, `approval.given`, `po.created`.

`detail` holds the numbers and the one-line reason (for example `"6 customers asked this week"`). The audit log panel
shows `ts · actor · action · reason`.

## 6. Merchant tools (backend `/merchant/*`)

Auth: Phase 1 has no accounts. Routes accept the first-party agent key (`Authorization: Agent <AGENT_FIRST_PARTY_KEY>`,
already used by the agent gateway) or the POS publishable key. The Distributor A page uses its `quote_request.token`.

| Tool (PRD)                   | Route                                           | Input → output                                                                       | Implementation                                                                                                                                                                |
| ---------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check_stock(item)`          | `GET /merchant/stock?q=`                        | text → `matches[]`: `{variant_id, title, price, unit, available, salesShare, group}` | Alias match first (exact, then normalised Tamil/Latin), then the existing product search. `available` = stocked − reserved from Medusa inventory                              |
| `find_substitute(item)`      | `GET /merchant/substitute?variant_id=`          | → closest in-stock item in the same `group` (else the same category), nearest price  | Pure lookup                                                                                                                                                                   |
| `create_bill(items)`         | `POST /merchant/bills`                          | `[{text, qty}]` → bill                                                               | Creates a POS cart through the UCP route with the POS key (F1 middleware applies), then runs `add_to_bill` per item                                                           |
| `add_to_bill(item, qty)`     | `POST /merchant/bills/:id/lines`                | `{text \| variant_id, qty}` → bill with line states and running total                | Resolves the line state (6.1). Resolved lines become cart line items; unresolved ones are kept in `cart.metadata.draft_lines`                                                 |
| _(choice)_                   | `POST /merchant/bills/:id/lines/:lineId/choose` | `{variant_id}` → bill                                                                | Resolves a "needs choice" or substitute chip                                                                                                                                  |
| _(review)_                   | `PATCH /merchant/bills/:id/lines/:lineId`       | `{qty \| variant_id \| remove}` → bill                                               | Merchant correction. **Price is never an input.**                                                                                                                             |
| `confirm_payment(bill_id)`   | `POST /merchant/bills/:id/pay`                  | `{source: "simulate" \| "paytm"}` → `{order_id, paid: true}`                         | Refuses while any line is unresolved. Creates and completes the UCP checkout session (walk-in, Counter pickup, `manual`). Medusa reserves stock, so `available` drops at once |
| _(QR)_                       | `GET /merchant/bills/:id/qr`                    | → `{amount, upi_uri}`                                                                | `upi://pay?pa=<upiVpa>&pn=<storeName>&am=<total>&cu=INR&tr=<bill id>`                                                                                                         |
| `log_lost_sale(item, qty)`   | `POST /merchant/lost-sales`                     | `{variant_id, text, qty, substitute_variant_id?}` → `{weekCount}`                    | Also called from inside `add_to_bill` for "not available" lines                                                                                                               |
| `get_forecast(item)`         | `GET /merchant/forecast?variant_id=` (or all)   | → `{avgDailySales, available, daysLeft, trend, lostSalesWeek}`                       | `daysLeft = floor(available / avgDailySales)`. Trend: last vs first purchase price, ±2% band = stable                                                                         |
| `create_purchase_order(...)` | `POST /merchant/purchase-orders`                | `{distributor_id, lines[{variant_id, qty, unit_price}], delivery_date, run_id}` → PO | **Mandate check runs here** (section 8.4). A PO above `approvalAbove` stays `proposed` until approved                                                                         |
| _(approval)_                 | `POST /merchant/restock/:runId/approve`         | `{utterance}` → `{placed: [po]}`                                                     | Approves and places the run's proposed POs when the utterance matches `voice.yesWords`                                                                                        |
| _(restock)_                  | `POST /merchant/restock`                        | → `{run_id}`                                                                         | Starts the engine (section 8)                                                                                                                                                 |
| _(audit)_                    | `GET /merchant/audit?since=`                    | → events                                                                             | Polled every second by the audit panel                                                                                                                                        |
| _(reset)_                    | `POST /merchant/demo/reset`                     | → ok                                                                                 | Section 10                                                                                                                                                                    |

### 6.1 Line-state rules (pure function, unit-tested on the PRD cases only)

1. Get `matches` for the text. If nothing matches, the agent asks again; no line is added.
2. Take the in-stock matches. If **none** is in stock: the line is **not available**, a lost sale is logged and the
   substitute chip comes from `find_substitute`.
3. One variant has `salesShare ≥ 0.80`, or it is this customer's usual (Phase 2): **auto-picked**, with a "change"
   option.
4. Otherwise: **needs choice**, with chips of up to 3 in-stock matches showing title and price.
5. Sanity check: `qty > 20`, or a line total over 5 × the item's usual basket value, sets `confirm: "Did you mean…?"`.
   The line stays unresolved until confirmed.

## 7. Counter (Soundbox) flow — self-serve

Route: `apps/storefront/src/app/[countryCode]/(pos)/counter/page.tsx`, a full-height Soundbox panel.

1. **Push-to-talk.** The browser records audio (MediaRecorder, webm/opus) and posts it to `POST /api/voice/stt`,
   which calls Sarvam Saaras and returns `{text, language}`. Fallbacks, picked by a dev toggle: Chrome
   `webkitSpeechRecognition` (`ta-IN`), then a text box.
2. **Agent turn.** The text goes to the existing `/api/assistant` route with POS mode on. Tools available: merchant
   tools only (`check_stock`, `find_substitute`, `add_to_bill`, `choose`, `log_lost_sale`). The persona asks for one
   short spoken sentence in the shopper's language. Temperature 0.
3. **Reply.** The text is shown on screen and sent to `POST /api/voice/tts` (Sarvam Bulbul, returns audio). If TTS
   fails or sounds wrong, text only, or English TTS (dev toggle).
4. **Bill panel** (live): lines with their states. Chips can be tapped or spoken; a spoken brand name triggers
   `choose`.
5. **"Bill pannu" / "that's all"** (matched in code against `voice.billWords`, no LLM) switches to **merchant
   review**: the merchant can change qty, swap a variant or remove a line. The shopper UI has no price field
   anywhere.
6. **Confirm** (merchant tap): if every line is resolved, the QR card shows the exact amount, with a **Simulate
   payment** button and a Paytm-staging wait when configured.
7. **Paid:** `confirm_payment` runs, stock and lost-sale counters refresh, and the Soundbox says "₹450 received".

UC1–UC3 map onto this flow as in the PRD. UC2's bill is Pillsbury ₹265 + Gold Winner ₹185 = **₹450**; Gold Winner's
available stock goes from 13 to 12, and Aashirvaad's lost-sale week count goes from 5 to 6.

## 8. Restock agent

### 8.1 Trigger

A **"Run restock check"** button on the merchant panel calls `POST /merchant/restock`. A subscriber on
`order.placed` also checks the threshold after each sale, but in Phase 1 it only logs `restock.suggested`; it never
starts a run on its own.

### 8.2 Engine (backend, `apps/backend/src/lib/restock/`)

```
run():
  items   = get_forecast(all) where daysLeft <= reorderDays          // Chakra Gold (20) drops out
  urgency = daysLeft == 0 ? "out" : lostSalesWeek > 0 ? "high" : "normal"
  in parallel:
    A: create quote_request(token) → wait up to 120 s (auto-reply after 20 s when the fallback is on)
    B: request offers → negotiate up to 3 rounds per item (8.3)
  decide(items, offers)            // pure function, 8.4
  mandate_check(decisions)         // 8.4
  create_purchase_order(...) per distributor → status "proposed"
  summary = template(decisions)     // LLM rewrite optional
  status = awaiting_approval
```

The run's state lives in `restock_run`. Each step writes an audit event, and the UI streams progress by polling
`/merchant/audit`.

### 8.3 Distributors

**A: Sri Balaji Traders (human).** A storefront page `/distributor/[token]`, sized for a phone. It shows the shop's
request (item, qty) and a form per item: price, delivery date, scheme (free text, e.g. "1 free per 10"). Submitting
calls `POST /distributors/a/quotes/:token`. Credit is 15 days. If the 20 s auto-reply is on, the scripted quote
from the fixtures is posted for them. No login.

**B: Chennai Wholesale (simulated agent).** Backend routes `/distributors/b/offers` and `/distributors/b/counter`,
deterministic from `distributors.json`:

| Call                                              | Response rule                                                                                                                |
| ------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Offer request for an item, with a "can wait" flag | Can't wait: `listPrice` at `listDeliveryDays`. Can wait: `truckPrice` at `truckDays`                                         |
| Counter at price p                                | `p ≥ floor` → accept p. Otherwise reply `max(floor, previous − step)`. In the last round reply `floor` and attach the upsell |

Sugar (PRD script): agent offers 2,450 → B says truck price 2,550 → agent offers 2,500 → B says lowest 2,520 and
offers 48 Chakra Gold at 8% off → agent accepts sugar at **2,520** and declines the tea. The agent's offers are set
by code: round 1 = 4% under the truck price, round 2 = halfway. The registry entry `supplier-3p` becomes `active` for
this simulator (transport is plain JSON over HTTP; the `a2a` channel stays the Phase 3 target).

### 8.4 Decision rules (pure function `decide`, from the PRD Rules)

Per item:

1. Skip if `daysLeft > reorderDays`, however good the discount. This also blocks every upsell for such an item.
2. Keep only offers that arrive in time: `deliveryDays < daysLeft`. If `daysLeft == 0`, pick the **fastest**
   offer. On a tie, the lower effective price wins (the scheme lowers the price, e.g. 1 free per 10).
3. Trend **rising**: buy now, the cheapest offer that arrives in time.
4. Trend **falling**: take the later, cheaper delivery if it still arrives in time.
5. Credit terms break ties: 15 days credit beats UPI on delivery at equal price.
6. The reason line names the deciding fact and the lost sales ("6 customers asked this week").

Mandate check, in `create_purchase_order` and in the engine before approval:

- The distributor must be in `mandate.distributors`.
- This week's placed POs + the new total must be ≤ `weeklyLimit`. Otherwise the line is declined with a reason.
  (The tea upsell, ≈ ₹5,960, would take the total to ≈ ₹18,770.)
- A total above `approvalAbove` needs voice approval. Phase 1 asks once for the whole run.

Expected result for the PRD data: A ₹2,550 (Aashirvaad 10 + 1 free, tomorrow, 15 days credit); B ₹10,260 (Gold
Winner 30 × 174 in 2 days + sugar 2 × 2,520 on the 6-day truck); total **₹12,810**; tea declined; sugar saving vs A
**₹360**.

### 8.5 Approval

The summary line (PRD text) is spoken through TTS on the Soundbox and shown on screen. The owner presses talk. STT
text is matched against `voice.yesWords` in code (`aamaa`, `sari`, `yes`), then `POST /merchant/restock/:runId/approve`
places both POs, writes `approval.given` and `po.created` to the audit log, and shows the two POs. Anything else
keeps the run in `awaiting_approval`.

## 9. Demo screen

Route `/[countryCode]/demo`: three columns at 1440 px wide.

| Left                                                                                                                                    | Middle                                                      | Right                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Soundbox: talk button, transcript, bill, QR, merchant review, then the restock panel (days left and trend per item, decisions, Approve) | Audit log, newest last, auto-scroll, actor colour per agent | Distributor A page in an iframe (or opened on a teammate's phone from a QR of its URL) |

The header holds the dev toggles: STT (Sarvam / Chrome / typed), TTS (Sarvam / English / off), Distributor A
auto-reply, and **Reset data**. The dashboard strip shows the lost-sales count per item this week.

## 10. Reset and seed

- `act seed` with `STORYLINE=kirana-chennai` creates the slot DB with the storyline's own region, the POS channel,
  key and walk-in buyer (built), the extended catalog, `lost_sale` seed rows and the distributors fixture.
- `POST /merchant/demo/reset` (and the **Reset data** button) restores every PRD key item's inventory level to its
  fixture value. It deletes this storyline's carts, orders' reservations, `lost_sale` (then re-seeds 5 for
  Aashirvaad), `quote_request`, `quote`, `purchase_order` and `restock_run`, and clears demo audit events. It must
  finish in under 5 s so it can run before each attempt.

## 11. Configuration (env, server-side only)

| Var                                                              | Use                                                               | Fallback when unset                        |
| ---------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------ |
| `SARVAM_API_KEY`                                                 | STT and TTS routes; LLM through the openai-compatible provider    | Chrome STT, typed input, text-only replies |
| `MODEL_PROVIDER`, `OLLAMA_BASE_URL`, `MODEL_ID`, `MODEL_API_KEY` | Existing switches, pointed at Sarvam's OpenAI-compatible endpoint | `MODEL_PROVIDER=anthropic`                 |
| `POS_PUBLISHABLE_KEY`                                            | Built in F1; `act seed` writes it into the slot's storefront env  | —                                          |
| `PAYTM_MID`, `PAYTM_KEY` (optional)                              | Staging dynamic QR and callback, if Q2 is a yes                   | Simulate payment                           |

No new knobs beyond these. The demo toggles in section 9 are client state, not env.

## 12. Later phases: where they plug in

| Phase | PRD feature                                     | Plugs into                                                                                                                                   |
| ----- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| 2     | Dictation mode (UC7)                            | Same bill engine; the speaker is the merchant, so lines go straight to review (`add_to_bill` with `mode: "dictation"`)                       |
| 2     | Observation mode (UC8)                          | Transcript buffered until "bill pannu"; one LLM call extracts the agreed items (dropping "venaam" items), then `create_bill`                 |
| 2     | Live Paytm, real distributors, evening briefing | `payment-paytm` adapter; distributor fixtures become a table; a scheduled job (`src/jobs/`) builds the briefing from forecast and lost sales |
| 3     | Shopper agents order from the kirana (UC9)      | Existing UCP routes with the POS channel and a pickup/delivery choice; the merchant tools are exposed through `apps/mcp`                     |
| 3     | Paytm credit at restock, multi-store, GST       | Payment adapter and PO terms; sales channel per store; out of this TRD                                                                       |

## 13. Build plan

Branch per task (`task/<ID>-<slug>`); build order is counter first, then restock, as in the PRD.

| Task | Scope                                                                                                                  | Done when                                                             |
| ---- | ---------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| F1   | POS channel (in progress, uncommitted on `task/F1-pos`)                                                                | Counter sale completes as walk-in with Counter pickup                 |
| F2   | `kirana-chennai` storyline: manifest, extended catalog with PRD items and aliases, distributors fixture, schema fields | `act seed` loads it; key items show the PRD stock and price           |
| F3   | `kirana_ops` module and merchant tool routes (section 6), line-state and forecast functions                            | UC1 and UC2 run through HTTP calls alone                              |
| F4   | Counter page, voice routes, merchant review, QR and simulate payment                                                   | UC1–UC3 by voice end to end                                           |
| F5   | Restock engine, Distributor A page, Distributor B simulator, mandate, approval                                         | UC4–UC6 produce the PRD totals                                        |
| F6   | Demo screen, audit panel, reset button, fallback toggles                                                               | The PRD demo flow runs three times in a row with a reset between runs |
| F7   | Backup video and pitch-deck screenshots                                                                                | Recorded (not a code task)                                            |

## 14. Verification (happy path only)

| Check                | Expected                                                                                       |
| -------------------- | ---------------------------------------------------------------------------------------------- |
| K-V1 Reset, then UC1 | Substitute offered at Pillsbury ₹265; Aashirvaad lost sales go 5 → 6                           |
| K-V2 UC2             | Three oil chips (₹185 / ₹195 / ₹170); bill ₹450; after payment Gold Winner available is 12     |
| K-V3 Restock check   | Days left: Aashirvaad 0, Gold Winner 4 (rising), sugar 8 (falling); Chakra Gold 20, not listed |
| K-V4 UC4             | A picked for Aashirvaad at ₹2,550, 15 days credit, 1 free                                      |
| K-V5 UC5             | Oil from B at ₹174 × 30; sugar from B at ₹2,520 × 2 on the 6-day truck; saving ₹360            |
| K-V6 UC6             | Tea declined (20 days, over limit); "Aamaa" places two POs, ₹2,550 and ₹10,260; total ₹12,810  |
| K-V7 Fallbacks       | Typed input, simulate payment and A auto-reply each complete the flow with Sarvam unset        |
| K-V8 Repeat          | K-V1 to K-V6 pass three times in a row with a reset between runs                               |

Only `decide` and the line-state function get unit tests, and only on the PRD cases above. Everything else is checked
through the demo flow (`boot-and-test` skill, with `storylines/kirana-chennai/smoke.md` listing the steps).

## 15. Open questions

| #   | Question                                                                     | Default if not answered                                                     |
| --- | ---------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| Q1  | Can the Medusa agentic-commerce blueprint be used as the store if disclosed? | Assumed yes (K1)                                                            |
| Q2  | Will Paytm give staging credentials for dynamic QR and callbacks?            | Simulate payment only                                                       |
| Q3  | Does Sarvam-105B support tool calling through its OpenAI-compatible API?     | Check in F3. If not, use Anthropic for reasoning and keep Sarvam for speech |
| Q4  | Who plays Distributor A: a teammate or the auto-reply?                       | Teammate, with the auto-reply on as backup                                  |
| Q5  | Store and agent names for `kirana-chennai`?                                  | Placeholders in section 5.1                                                 |
| Q6  | What must the Phase 1 submission include (prototype link, video, deck)?      | All three                                                                   |
| Q7  | Is F1 finished as it stands (it is uncommitted), and does F2 branch from it? | F2 branches from `task/F1-pos` once F1 is committed                         |
