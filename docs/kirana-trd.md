# TRD — Kirana Commerce Agent (Phase 1 POC, hackathon)

> **Status:** approved for autonomous run · **Date:** 2026-11-15 · **Source PRD:**
> [Kirana Commerce Agent – PRD & Demo Flow](https://claude.ai/artifact/JkDY6WV3i8oYMVNrvDYuPy) · **UI sample:**
> `soundbox-demo (2).html` (Soundbox counter only) · **Builds on:** [`TRD.md`](./TRD.md) (template) and the POS
> channel (F1, `bc320f0`) · **Plan:** [`../TASKS.md`](../TASKS.md) Phase F
> **Mode:** hackathon, speed first. Reuse what exists (here or in the community) and build only the gaps. Testing is
> the PRD demo flow (UC1–UC6) passing three times in a row. No edge-case, negative or coverage suites.

## 1. Purpose and scope

Phase 1 proves one loop on this template, with three actors:

1. **Soundbox (counter) agent.** A shopper builds a bill by voice in Tamil/English. The owner reviews it, the shopper
   pays an exact-amount QR, and stock and lost sales update.
2. **Restock (purchase) agent.** It finds items running low, asks two distributors for quotes, negotiates, applies the
   owner's mandate and gets approval before placing purchase orders.
3. **Distributors.** A is a human who answers on a phone page. B is a simulated agent with fixed pricing rules.

**In scope:** PRD UC1–UC6, the demo flow, the cleaned-up `kirana-inr` storyline with Tamil data, a reset button and
fallbacks.
**UI scope:** the Soundbox counter UI follows the sample file (section 7). The restock screen is a **basic Medusa
Admin page** (section 9.6).
**Out of scope:** real payments, Paytm, deliveries, loans, login, GST. Dictation (UC7), observation (UC8) and shopper
agents (UC9) only get a "where it plugs in" line (section 13).

## 2. Decisions

| ID  | Decision                                                                                                                                                                                                                                                                     | Why                                                                                                                                                                 |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1  | The store is this template's Medusa backend.                                                                                                                                                                                                                                 | Catalog, carts, orders, stock, POS channel, caps and audit already exist                                                                                            |
| K2  | **A bill is a UCP cart; closing it is a UCP checkout.** No bill module, no bill tools. "Bill" is only the word the persona and the screen use.                                                                                                                               | One set of cart/checkout tools for every channel and agent (F1 rule: same tools, the channel is the only difference)                                                |
| K3  | **Voice runs on LiveKit, in TypeScript** (`@livekit/agents` Node SDK) as a worker in `apps/voice`. No Python.                                                                                                                                                                | One language; LiveKit gives rooms, audio transport and turn handling. Settles `docs/extensions/voice-livekit.md`                                                    |
| K4  | **Stage 1 is local Gemma 4** (`gemma4:latest` on Ollama, which has audio and tool calling): Gemma is the ears (audio → Tanglish text) and the brain (tool calls); the browser speaks the reply. **Stage 2 is Sarvam** (Saaras STT, Sarvam LLM, Bulbul TTS), switched by env. | Build and test every flow locally first. Tested 2026-11-15: Gemma 4 transcribed a Tamil clip exactly and a Tanglish clip closely when the prompt names the language |
| K5  | **Clean up `kirana-inr`** into Murugan Stores, Chennai, Tamil/English, with the PRD catalog. No new storyline.                                                                                                                                                               | Old Hinglish Bengaluru data is replaced                                                                                                                             |
| K6  | **Payment is `manual` only.** The exact-amount QR is drawn from the checkout total; the customer phone's **Pay** button (or `P`) completes the checkout. No Paytm.                                                                                                           | The adapter already exists                                                                                                                                          |
| K7  | Item resolution (in stock / needs choice / out of stock) and restock decisions are pure functions in the backend, not LLM output. Fixed phrases ("bill pannu", "sari", "venaam", "aamaa", a number or brand while a choice is open) are matched in code.                     | The demo must be repeatable with a small local model                                                                                                                |
| K8  | Distributor B is a deterministic simulator, not an LLM.                                                                                                                                                                                                                      | The negotiation must always land on ₹2,520                                                                                                                          |
| K9  | The mandate lives in `storyline.json` and is enforced when a purchase order is created.                                                                                                                                                                                      | `policy_cap` has no weekly window or distributor list                                                                                                               |
| K10 | Audit reuses `agent_trust.audit_event`. UCP cart and checkout calls are already audited by the agent gateway.                                                                                                                                                                | No new audit path                                                                                                                                                   |
| K11 | The restock screen is a basic **Medusa Admin** page (admin SDK + `@medusajs/ui`).                                                                                                                                                                                            | Merchant-facing; reuses the admin login and UI kit                                                                                                                  |

Placement (template TRD 3.1): the new merchant routes, the restock engine, the distributor routes, the admin page and
`apps/voice` go in the **template**, switched on by storyline fields (as POS is by `channels: ["pos"]`). Persona,
catalog, aliases, sales stats, distributors, mandate and voice words go in the **storyline**. Each gets one line in
`docs/decisions.md`.

## 3. Reuse vs build

Community checked on 2026-11-15 (Medusa integrations, npm/pkgstats, PyPI; links in Sources).

| PRD need                                                      | Reuse                                                                                                                 | Build                                                                         | Notes                                                                                                                      |
| ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Catalog, prices, stock                                        | Medusa (seeded from fixtures)                                                                                         | Tamil aliases and sales stats in `metadata`                                   | Section 5                                                                                                                  |
| Bill: start, add, remove, total, void                         | **UCP cart**: `create_cart`, `update_cart`, `get_cart`, `cancel_checkout`                                             | —                                                                             | K2                                                                                                                         |
| Counter sale: Counter pickup, walk-in buyer, no address       | **F1 POS channel** (`bc320f0`)                                                                                        | —                                                                             | Community POS (Agilo starter, `@narisolutions/medusa-plugin-pos`) is a separate tablet app; F1 follows Medusa's POS recipe |
| Close bill, take payment, receipt                             | **UCP checkout**: `create_checkout`, `complete_checkout`, `get_checkout` + `manual` adapter                           | QR drawn from the total (`qrcode` npm)                                        | K6                                                                                                                         |
| Item lookup by Tamil/English name, variant choice, substitute | Product search                                                                                                        | `check_stock` (alias match + resolution)                                      | Section 6                                                                                                                  |
| Lost-sale log                                                 | —                                                                                                                     | `log_lost_sale` + `lost_sale` table                                           | Nothing in the community                                                                                                   |
| Days of stock, price trend                                    | —                                                                                                                     | `get_forecast` (~50 lines)                                                    | `stock-monitoring` plugin only sends low-stock emails                                                                      |
| Distributors, quotes, negotiation, purchase orders            | —                                                                                                                     | `kirana_ops` module, distributor routes                                       | PunchCommerce (buyer PunchOut), B2B credit and B2B quotes don't model buying from a supplier                               |
| Restock agent, mandate, approval                              | Registry entries `procurement`, `supplier-3p` (activate)                                                              | Restock engine (pure rules)                                                   | Commercial tools only (Peak, Domo); none on Medusa                                                                         |
| Restock screen                                                | Medusa Admin (admin SDK, `@medusajs/ui`)                                                                              | One admin route                                                               | K11                                                                                                                        |
| Audit log                                                     | `agent_trust.audit_event`                                                                                             | —                                                                             | K10                                                                                                                        |
| Voice transport, rooms, turn handling                         | **LiveKit server + `@livekit/agents` (Node)**                                                                         | `apps/voice` worker                                                           | Section 8                                                                                                                  |
| Ears and brain, stage 1                                       | **Gemma 4 on Ollama** (audio + tools)                                                                                 | A small STT adapter that sends the clip to Gemma with the Tamil-kirana prompt | K4                                                                                                                         |
| Ears, brain, voice, stage 2                                   | `@livekit/agents-plugin-sarvam` (STT, TTS), `@livekit/agents-plugin-openai` with Sarvam's OpenAI-compatible URL (LLM) | —                                                                             | K4                                                                                                                         |
| Soundbox UI                                                   | Sample HTML, `@livekit/components-react`                                                                              | React port                                                                    | Section 7                                                                                                                  |

**Net new code:** one Medusa module (4 tables), 6 merchant routes, 2 distributor routes, 2 pure functions, the B
simulator, one admin page, one LiveKit worker with a Gemma STT adapter, and two storefront pages (counter,
Distributor A).

## 4. Gaps

**Blocker:** UC1–UC6 can't run without it. **Demo:** affects the demo's look or reliability.

| #   | Gap                                                                                                                                               | Severity          | Closed by                                                          |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------ |
| G1  | `kirana-inr` is Sharma Kirana, Bengaluru, Hinglish, 27 Hindi-named products; no PRD items or Tamil aliases                                        | Blocker           | F2                                                                 |
| G2  | ~~POS work uncommitted; POS key not exported~~                                                                                                    | Closed            | F1 (`bc320f0`)                                                     |
| G3  | Product search can't match Tamil/English names or decide auto-pick vs choice vs substitute                                                        | Blocker           | F3 (`check_stock`)                                                 |
| G4  | No lost-sale storage                                                                                                                              | Blocker           | F3                                                                 |
| G5  | No sales history to forecast from                                                                                                                 | Blocker           | F2 seeds `avgDailySales`; F3 computes days left live               |
| G6  | No distributor, quote, negotiation or PO concepts                                                                                                 | Blocker           | F6                                                                 |
| G7  | `policy_cap` has no weekly limit, distributor list or approval threshold                                                                          | Blocker           | F6 (mandate in the storyline)                                      |
| G8  | No voice in the repo; the `act` harness doesn't start a LiveKit server or worker                                                                  | Blocker for voice | F4 (`act run voice`, preflight)                                    |
| G9  | Gemma transcribes Tanglish only when the prompt names the language; spellings are approximate ("Aashavadha", "panunga")                           | Demo              | F4 prompt + F3 fuzzy alias match + K7 phrase matching              |
| G10 | Medusa reserves stock at order and lowers `stocked_quantity` only at fulfilment                                                                   | Demo              | Show **available = stocked − reserved**; reset clears reservations |
| G11 | Kirana policy caps come from `*_EUR` env amounts; the counter needs autonomy L2                                                                   | Demo              | Check the ₹ caps allow ₹445; L2 for the counter                    |
| G12 | Sarvam model names differ by source; the Node Sarvam plugin supports `saaras:v3` (not v4); Bulbul `v4-flash` support in the plugin is unconfirmed | Stage 2           | F8: pin names in env; fall back to `bulbul:v3`                     |
| G13 | Bulbul may read romanised Tamil badly                                                                                                             | Stage 2           | F8: `{display, speech}` reply (Tamil script for speech) if needed  |
| G14 | The Distributor A page on a real phone needs a LAN-reachable URL                                                                                  | Demo              | Iframe or second window by default                                 |

**UI sample vs PRD:**

| Item                     | PRD                                                                                                  | UI sample                                              | Use                            |
| ------------------------ | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------------------------------ |
| Gold Winner 1 L          | ₹185                                                                                                 | ₹180                                                   | **₹180**, bill **₹445**        |
| Oil phrase               | "Oru sooriyagandhi ennai"                                                                            | "Oru sunflower oil"                                    | Both, through aliases          |
| Out-of-stock reply       | "Out of stock. Pillsbury 5 kg is ₹265. Add it?"                                                      | "Aashirvaad illa. Pillsbury 5 kg ₹265. Add pannatuma?" | Sample                         |
| Tool names               | `create_bill`, `add_to_bill`, `confirm_payment`; sample adds `remove_from_bill`, `create_dynamic_qr` | —                                                      | **UCP cart and checkout** (K2) |
| "Venaam" removes an item | Phase 2                                                                                              | Works                                                  | Phase 1, through `update_cart` |
| Keys                     | —                                                                                                    | `D` owner confirm, `P` pay                             | Sample                         |

## 5. Storyline cleanup: `kirana-inr` in Tamil

### 5.1 Manifest (`storylines/kirana-inr/storyline.json`)

```jsonc
{
  "id": "kirana-inr",
  "brand": {
    "storeName": "Murugan Stores",
    "agentName": "Soundbox agent",
    "persona": "You are the Soundbox agent at Murugan Stores, a kirana in Chennai. Reply in one short Tanglish sentence (Tamil in Latin script, English item names), as spoken at a shop counter. Call the cart the bill. Greet with 'Vanakkam! Murugan Stores. Enna venum?'. Never quote a price the tools did not return.",
    "colors": { "primary": "#002e6e", "accent": "#00baf2" },
  },
  "region": {
    "name": "India",
    "currencyCode": "inr",
    "countries": ["in"],
    "locale": "en-IN",
  },
  "payment": "manual",
  "channels": ["pos"],
  "store": {
    "address": {
      "street": "14 Usman Road, T. Nagar",
      "city": "Chennai",
      "postalCode": "600017",
    },
    "upiVpa": "muruganstores@upi",
  },
  "voice": {
    "language": "ta-IN",
    "sttPrompt": "A shopper at a Tamil kirana shop in Chennai speaks Tamil mixed with English item names. Transcribe the audio in Latin script (Tanglish), keeping brand names in English. Output only the transcript.",
    "yesWords": ["aamaa", "sari", "seri", "yes", "ok", "podunga", "add"],
    "billWords": ["bill pannu", "bill panunga", "that's all", "bill"],
    "removeWords": ["venaam", "vendam", "remove", "cancel"],
  },
  "restock": {
    "reorderDays": 15,
    "mandate": {
      "weeklyLimit": 15000,
      "approvalAbove": 5000,
      "distributors": ["sri-balaji", "chennai-wholesale"],
    },
  },
  "fixtures": "./fixtures",
  "smoke": { "productQuery": "atta" },
}
```

New optional schema fields in `packages/core/src/storyline.ts`: `store.upiVpa`, `voice`, `restock`. The locale stays
`en-IN` so ₹ formats as today.

### 5.2 Fixtures

`fixtures/catalog.json` is replaced: the 27 Hindi-named products go; the PRD key items and about 20 Tamil fillers
come in. Optional fields go to `metadata`:

| Field                                           | Level   | Example                                                                  | Used by                                           |
| ----------------------------------------------- | ------- | ------------------------------------------------------------------------ | ------------------------------------------------- |
| `aliases`                                       | product | `["சூரியகாந்தி எண்ணெய்", "sooriyagandhi ennai", "sunflower oil", "oil"]` | `check_stock`                                     |
| `group`                                         | product | `"sunflower-oil"`                                                        | choice options, substitutes                       |
| `salesShare`                                    | variant | `0.43`                                                                   | auto-pick when ≥ 0.80                             |
| `avgDailySales`                                 | variant | `3`                                                                      | forecast                                          |
| `reorderQty`, `purchaseUnit`, `purchaseUnitQty` | variant | `2`, `"bag"`, `50`                                                       | restock (sugar sold per kg, bought in 50 kg bags) |
| `purchasePrices`                                | variant | `[168, 171, 174]` (oldest first)                                         | price trend                                       |
| `lostSalesThisWeek`                             | variant | `5`                                                                      | seeds `lost_sale` rows                            |

**Key items (seed exactly):**

| Item                          | Tamil aliases                                 | Price ₹ | Stock | Avg/day | Days left     | Group / share        | Trend   | Lost (wk) |
| ----------------------------- | --------------------------------------------- | ------- | ----- | ------- | ------------- | -------------------- | ------- | --------- |
| Aashirvaad atta 5 kg          | கோதுமை மாவு, godhumai maavu, Aashirvaad       | 285     | 0     | 2       | 0             | atta / 0.70          | stable  | 5         |
| Pillsbury Chakki atta 5 kg    | கோதுமை மாவு, Pillsbury                        | 265     | 20    | 1       | 20            | atta / 0.30          | stable  | 0         |
| Gold Winner sunflower oil 1 L | சூரியகாந்தி எண்ணெய், sooriyagandhi ennai, oil | 180     | 13    | 3       | 4 (after UC2) | sunflower-oil / 0.43 | rising  | 0         |
| Sundrop sunflower oil 1 L     | sooriyagandhi ennai, Sundrop                  | 195     | 40    | 2       | 20            | sunflower-oil / 0.29 | —       | 0         |
| Freedom sunflower oil 1 L     | sooriyagandhi ennai, Freedom                  | 170     | 40    | 2       | 20            | sunflower-oil / 0.28 | —       | 0         |
| Sugar (loose, per kg)         | சர்க்கரை, சீனி, sakkarai, cheeni              | 58      | 40    | 5       | 8             | —                    | falling | 0         |
| Chakra Gold tea 250 g         | டீ தூள், tea thool, Chakra Gold               | 150     | 40    | 2       | 20            | —                    | —       | 0         |

Purchase prices for the trend: Gold Winner `[168, 171, 174]` (rising), sugar per bag `[2750, 2700, 2650]` (falling),
Aashirvaad `[250, 252, 250]` (stable).

**Fillers** (20+ days of stock, with Tamil aliases): salt (உப்பு), rava (ரவை), Aavin milk 500 ml (பால்), toor dal
(துவரம் பருப்பு), urad dal (உளுத்தம் பருப்பு), ponni rice (பொன்னி அரிசி), tamarind (புளி), sambar powder, rasam
powder, chilli powder, turmeric (மஞ்சள்), mustard (கடுகு), coconut oil (தேங்காய் எண்ணெய்), groundnut oil (கடலை
எண்ணெய்), Good Day biscuits, Marie biscuits, Mysore Pak, bath soap, detergent, agarbatti.

`fixtures/customers.json` keeps one demo shopper. `fixtures/distributors.json` is new (section 9.3).

## 6. Backend (Medusa)

### 6.1 Tools the agents use

The counter agent uses **UCP for the bill** and **new merchant routes** for what UCP doesn't do. Both are called with
the same headers as `storefront/src/lib/ai/ucp-client.ts`: `Authorization: Agent <AGENT_FIRST_PARTY_KEY>`,
`x-publishable-api-key: <POS key>`, the `UCP-Agent` header, and `Idempotency-Key` on writes.

**Reused, UCP (no change):**

| Counter step                       | UCP tool            | Route                                                                         |
| ---------------------------------- | ------------------- | ----------------------------------------------------------------------------- |
| Start the bill                     | `create_cart`       | `POST /ucp/carts` (POS channel via the F1 middleware)                         |
| Add, change qty, remove ("venaam") | `update_cart`       | `PUT /ucp/carts/:id` with the full `line_items`                               |
| Show bill and total                | `get_cart`          | `GET /ucp/carts/:id`                                                          |
| Owner confirms → QR                | `create_checkout`   | `POST /ucp/checkout-sessions` (walk-in, Counter pickup, `ready_for_complete`) |
| Customer pays                      | `complete_checkout` | `POST /ucp/checkout-sessions/:id/complete` with the `manual` credential       |
| Void                               | `cancel_checkout`   | `POST /ucp/checkout-sessions/:id/cancel`, then a new cart                     |

**New, merchant routes (`apps/backend/src/api/merchant/*`):**

| Tool                         | Route                                                                                               | Input → output                                                                                                                                                                                                                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `check_stock(item)`          | `GET /merchant/stock?q=`                                                                            | text → `{resolution, matches[]}`. `resolution` = `ok` (pick) / `choice` (up to 3 options) / `out` (with `substitute`), from 6.2. Each match: `{variant_id, sku, title, short, price, unit, available, salesShare, group}`. Covers the PRD's `find_substitute` |
| `log_lost_sale(item, qty)`   | `POST /merchant/lost-sales`                                                                         | `{variant_id, text, qty, substitute_variant_id?}` → `{weekCount}`                                                                                                                                                                                             |
| `get_forecast(item?)`        | `GET /merchant/forecast[?variant_id=]`                                                              | → `{avgDailySales, available, daysLeft, trend, lostSalesWeek}`. `daysLeft = floor(available / avgDailySales)`; trend = last vs first purchase price, ±2% = stable                                                                                             |
| `create_purchase_order(...)` | `POST /merchant/purchase-orders`                                                                    | `{run_id, distributor_id, lines[{variant_id, qty, unit_price, free_qty?}], delivery_date}` → PO. **Mandate check here**                                                                                                                                       |
| restock                      | `POST /merchant/restock` · `GET /merchant/restock/:runId` · `POST /merchant/restock/:runId/approve` | Section 9                                                                                                                                                                                                                                                     |
| reset                        | `POST /merchant/demo/reset`                                                                         | Section 10                                                                                                                                                                                                                                                    |

The UIs read live events from the existing audit table through `GET /merchant/audit?since=` (a read-only list route).

### 6.2 Item resolution (pure function, unit-tested on the PRD cases only)

1. Match the text against aliases (exact, then normalised and fuzzy, Tamil or Latin, so "Aashavadha atta" still finds
   Aashirvaad), then the existing product search. No match: empty result; the agent says "Sorry, puriyala. Item name
   sollunga."
2. The usual variant (share ≥ 0.80, or the brand the shopper named) is out of stock → **`out`**, with the nearest-price
   in-stock item in the same `group` (else category) as `substitute`.
3. A brand named and in stock, or one variant at share ≥ 0.80 → **`ok`**.
4. Otherwise → **`choice`**, with up to 3 in-stock options.
5. Sanity check: `qty > 20` → `confirm: "Did you mean …?"`.

`out` and `choice` are never stored in the cart; they live in the conversation and on screen until resolved (7.2).

### 6.3 `kirana_ops` module (`apps/backend/src/modules/kirana-ops/`)

| Model            | Fields                                                                                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `lost_sale`      | `id`, `variant_id`, `requested_text`, `qty`, `substitute_variant_id?`, `cart_id?`, `ts`                                                                                                                                              |
| `restock_run`    | `id`, `status` (`collecting` / `negotiating` / `deciding` / `awaiting_approval` / `placed` / `cancelled`), `items` (json), `decisions` (json), `summary_text`, `summary_speech`                                                      |
| `quote`          | `id`, `run_id`, `distributor_id`, `variant_id`, `round`, `unit_price`, `delivery_date`, `scheme?`, `credit_days`, `kind` (`offer` / `counter` / `upsell`), `from` (`distributor` / `agent`); for A, a `token` per run opens its page |
| `purchase_order` | `id`, `run_id`, `distributor_id`, `lines` (json), `total`, `delivery_date`, `payment_terms`, `status` (`proposed` / `placed` / `declined`)                                                                                           |

Money is in rupees, as for the existing kirana fixtures.

### 6.4 Audit actions (existing `audit_event`)

UCP cart and checkout calls are already logged by the agent gateway. New actions, with `agent_client_id` `counter`,
`procurement` or `distributor-b`: `lost_sale.logged`, `restock.started`, `forecast.computed`, `quote.requested`,
`quote.received`, `quote.countered`, `quote.accepted`, `upsell.declined`, `decision.made`, `mandate.checked`,
`approval.requested`, `approval.given`, `po.created`. `detail` holds the numbers and a one-line reason ("6 customers
asked this week").

## 7. Soundbox counter UI (from the sample)

Route `storefront/src/app/[countryCode]/(pos)/counter/page.tsx`: a React port of the sample. Layout, states and keys
stay; the scripted logic is replaced by a LiveKit room and the tools above.

### 7.1 Layout

| Area                | Contents                                                                                                                                                                                                                                                                                                                                                               |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Header              | Brand · **Dark screen**, **Voice** (speak replies on/off), **Debug** · **Play demo** (sends the scripted lines as text into the room)                                                                                                                                                                                                                                  |
| Left: stage         | The **device**: 320×480 screen, "Kirana Commerce · TA · EN", key legend (`D` Pay, `B` QR, `C` Clr, `#` Del, `Hold` Ask), "YOUR BILL" lines, total, status strip (Ready / Listening / Thinking / Speaking / Owner review / Waiting for payment / Paid). Beside it, the **customer phone** (at QR time) with the amount and **Pay**                                      |
| Right: conversation | "Counter agent · LIVE", timer, restart. Debug row: Speech in (Gemma or Saaras), Voice out (browser or Bulbul), agent-turn latency, lost sales for Aashirvaad. Thread: customer bubbles with English gloss, agent and owner bubbles, event dividers, tool lines (debug only). Footer: hold-to-talk mic, typed input, key hints; in debug, **Next step →** and the phase |

### 7.2 Bill lines

| State     | Look                                                                    | Comes from                                    |
| --------- | ----------------------------------------------------------------------- | --------------------------------------------- |
| `ok`      | Name, "1 × ₹265" (or "substitute"), amount, **NEW** badge on the latest | Cart line items                               |
| `out`     | Red, struck through, "Out of stock · lost sale logged", "—"             | `check_stock` result, kept on screen          |
| `choice`  | Amber, "Which one?", options 1–3 with price                             | `check_stock` result, until picked            |
| `removed` | Faded, struck through                                                   | Line dropped by `update_cart`, kept on screen |

The total is the cart total. The fly-in and total animation stay from the sample.

### 7.3 Phases and keys

| Phase        | Enter on                                         | Keys / actions                                                                                                                                         | Call                                                      |
| ------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `shopping`   | Restart: "Vanakkam! Murugan Stores. Enna venum?" | Hold Space/mic to talk; typed input; 1–3 pick; `#` remove last; `C` clear                                                                              | Agent turn (8); keys call `update_cart`                   |
| `review`     | "Bill pannu" with no open choice                 | Banner "Owner: check the bill, press D to confirm"; owner edits qty or removes                                                                         | `update_cart`                                             |
| `qr`         | `D` or `B`                                       | QR overlay "SCAN TO PAY · ANY UPI APP": `upi://pay?pa=<upiVpa>&pn=<storeName>&am=<total>&cu=INR&tr=<checkout id>` drawn with `qrcode`; phone shows Pay | `create_checkout`                                         |
| `paid`       | Pay or `P`                                       | "PAYMENT RECEIVED · Stock updated · lost sale logged", chime, "445 rupees vandhuduchu. Nandri!"                                                        | `complete_checkout`, then `get_forecast`                  |
| after `paid` | —                                                | Card: "6 customers asked for Aashirvaad this week. **Run restock check**"                                                                              | `POST /merchant/restock`; links to the admin restock page |

Keys call the tools from a small storefront server route (`/api/counter`), reusing `ucp-client.ts` and the `manual`
adapter, so they work even when voice is down. The page tells the agent what happened (8.2). `R` starts a new cart;
**Reset data** resets the data.

### 7.4 Script (UC1–UC3, matching the sample)

| Shopper                        | Tools                                                                 | Agent says                                             | Screen                 |
| ------------------------------ | --------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------- |
| "Aashirvaad atta 5 kg irukka?" | `check_stock` → out, substitute Pillsbury ₹265; `log_lost_sale` → 6   | "Aashirvaad illa. Pillsbury 5 kg ₹265. Add pannatuma?" | Out line; lost sales 6 |
| "Sari"                         | `create_cart` + `update_cart`(Pillsbury) → 265                        | "Pillsbury add pannitten. Vera enna?"                  | + Pillsbury ₹265       |
| "Oru sunflower oil"            | `check_stock` → choice (Gold Winner ₹180, Sundrop ₹195, Freedom ₹170) | "Gold Winner ₹180, Sundrop ₹195, illa Freedom ₹170?"   | Choice line            |
| "Gold Winner" (or 1)           | `update_cart` → 445                                                   | "Gold Winner ₹180. Vera enna?"                         | Total ₹445             |
| "Bill pannu"                   | —                                                                     | "Total 445 rupees. Owner, confirm pannunga."           | Review banner          |
| Owner `D`                      | `create_checkout` → ₹445                                              | "Total 445 rupees. QR ready."                          | QR + phone             |
| Customer Pay                   | `complete_checkout` → stock 13 → 12                                   | "445 rupees vandhuduchu. Nandri!"                      | Paid; restock card     |

## 8. Voice agent (`apps/voice`, TypeScript, LiveKit)

### 8.1 Pieces

| Piece          | What                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| LiveKit server | `livekit-server --dev` (installed: 1.13.11; dev keys `devkey`/`secret`), started by `act run voice`; one room per counter session |
| Worker         | `apps/voice` workspace package, `@livekit/agents` 1.x, `voice.AgentSession` with STT, LLM and (stage 2) TTS from env              |
| Token route    | `storefront/src/app/api/livekit/token/route.ts` (`livekit-server-sdk`)                                                            |
| Browser        | `@livekit/components-react` on the counter page: mic, agent audio, transcripts, data messages                                     |

Push-to-talk: the page mutes the mic until Space or the mic button is held; on release the agent commits the turn
(manual turn detection). This matches the sample and avoids the noisy-room problem.

### 8.2 Agent and tools

The agent takes the storyline persona as instructions. Its tools are thin `fetch` calls: the six UCP cart/checkout
tools and `check_stock`, `log_lost_sale`, `get_forecast`, `approve_restock`. The cart id lives in the session's user
data. When `check_stock` returns `out`, the tool wrapper logs the lost sale itself, so it's never skipped.

Phrase matching runs in code before the LLM (K7): `billWords` → review, `removeWords` → `update_cart` without the last
line, `yesWords` while a substitute or restock approval is pending → add it or approve, a digit or brand name while a
choice is open → `update_cart`.

After each tool call the worker publishes `{type: "tool", name, args, result, cart}` on data topic `kc.events`; the
page renders the bill and debug lines from it. Transcripts come from LiveKit. Typed input and Play demo go in as text
on `lk.chat`. Key actions come back on `kc.ui` and are added to the chat context ("Owner confirmed, QR for ₹445").

### 8.3 Stages

|             | Stage 1 (local, default)                                                                                                                              | Stage 2 (Sarvam)                                                                         |
| ----------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Ears (STT)  | `GemmaSTT` adapter: sends the push-to-talk clip (WAV, ≤ 30 s) to Ollama `/v1/chat/completions` as `input_audio` with `voice.sttPrompt`, temperature 0 | `@livekit/agents-plugin-sarvam` STT (`saaras:v3`)                                        |
| Brain (LLM) | `@livekit/agents-plugin-openai` LLM, `baseURL` = Ollama, model `gemma4:latest`                                                                        | Same plugin, `baseURL` = Sarvam, `sarvam-30b` (or `105b`)                                |
| Voice (TTS) | None in the worker; the page speaks the agent transcript with the browser voice (`en-IN`)                                                             | `@livekit/agents-plugin-sarvam` TTS (`bulbul:v4-flash`, else `bulbul:v3`), Tamil speaker |
| Switch      | `VOICE_STAGE=local`                                                                                                                                   | `VOICE_STAGE=sarvam` + `SARVAM_API_KEY`                                                  |

### 8.4 Fallbacks

| Failure                | Fallback                                                                    |
| ---------------------- | --------------------------------------------------------------------------- |
| STT wrong or slow      | Typed input (same room, text path)                                          |
| LLM off-script         | Phrase matching covers the demo lines; temperature 0; stage 2 `sarvam-105b` |
| Voice sounds off       | Voice switch off; text only                                                 |
| LiveKit or worker down | Keys still drive UCP (7.3); backup video                                    |

## 9. Restock (purchase) agent and distributors

### 9.1 Trigger

The **Run restock check** card or the admin page button calls `POST /merchant/restock` → `{run_id}`. No automatic
trigger in Phase 1.

### 9.2 Engine (`apps/backend/src/lib/restock/`, TypeScript)

```
run():
  items = get_forecast(all) where daysLeft <= reorderDays     // Aashirvaad 0, Gold Winner 4, sugar 8; tea 20 skipped
  in parallel:
    A: quote token → wait ≤ 120 s (scripted auto-reply after 20 s when the toggle is on)
    B: offers → negotiate ≤ 3 rounds per item (9.4)
  decisions = decide(items, offers); mandate_check(decisions)   // pure, 9.5
  POs "proposed"; summary_text + summary_speech from a template; status = awaiting_approval
approve(utterance | button): yesWords or the admin button → POs "placed"
```

The restock agent is backend code, not an LLM loop. The voice agent speaks `summary_speech` and calls
`approve_restock` when the owner says "Aamaa".

### 9.3 Distributors (`fixtures/distributors.json`)

```jsonc
[
  {
    "id": "sri-balaji",
    "name": "Sri Balaji Traders",
    "kind": "human",
    "creditDays": 15,
    "terms": "15 days credit",
    "scripted": {
      "<sku atta>": {
        "price": 255,
        "deliveryDays": 1,
        "scheme": "1 free per 10",
      },
      "<sku oil>": { "price": 176, "deliveryDays": 1 },
      "<sku sugar bag>": { "price": 2700, "deliveryDays": 1 },
    },
  },
  {
    "id": "chennai-wholesale",
    "name": "Chennai Wholesale Agent",
    "kind": "agent",
    "creditDays": 0,
    "terms": "UPI on delivery",
    "items": {
      "<sku atta>": { "listPrice": 250, "listDays": 3 },
      "<sku oil>": { "listPrice": 174, "listDays": 2 },
      "<sku sugar bag>": {
        "listPrice": 2650,
        "listDays": 2,
        "truckPrice": 2550,
        "truckDays": 6,
        "floorPrice": 2520,
      },
    },
    "upsell": { "sku": "<sku tea>", "qty": 48, "discountPct": 8 },
  },
]
```

**A: Sri Balaji (human).** Storefront phone page `/distributor/[token]`, no login: "Murugan Stores needs:", then a
price, delivery date and scheme per item, and **Send quote** (`POST /distributors/a/quotes/:token`).

**B: Chennai Wholesale (simulated).** `POST /distributors/b/offers` and `POST /distributors/b/counter`, registered as
`supplier-3p` (now `active`). JSON over HTTP; `a2a` stays the Phase 3 target.

### 9.4 Negotiation with B (deterministic)

| Call                                                   | Rule                                                                                     |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| Offer, can't wait                                      | `listPrice` in `listDays`                                                                |
| Offer, can wait (falling trend, truck arrives in time) | `truckPrice` in `truckDays`                                                              |
| Counter at p                                           | p ≥ floor: accept; else `max(floor, previous − step)`; last round: floor plus the upsell |
| Agent's counters                                       | Round 1 = 4% under truck (₹2,450); round 2 = halfway (₹2,500); then accept the floor     |

### 9.5 Decision rules and mandate (pure functions)

1. Skip if `daysLeft > reorderDays`, whatever the discount (blocks the tea upsell).
2. Keep offers that arrive before stock runs out. `daysLeft == 0` → the **fastest**. Compare on effective price (a
   scheme lowers it).
3. **Rising** trend: buy now, cheapest in time. **Falling**: the later, cheaper delivery if still in time.
4. Equal price: credit terms win. The reason names the deciding fact and the lost sales.

Mandate (engine and `create_purchase_order`): approved distributor; this week's placed POs plus the new total ≤
₹15,000; a run over ₹5,000 needs approval, once per run.

**Expected:** A ₹2,550 (Aashirvaad 10 + 1 free, tomorrow, credit). B ₹10,260 (Gold Winner 30 × ₹174 in 2 days +
sugar 2 × ₹2,520 on the 6-day truck). Total **₹12,810**. Tea declined (≈ ₹18,770 with it). Sugar saving **₹360**.
Summary speech is the PRD line, ending "Order pannattuma?".

### 9.6 Restock screen: basic Medusa Admin page

`apps/backend/src/admin/routes/restock/page.tsx` (admin SDK route, `@medusajs/ui`), in the admin sidebar as
"Restock":

1. **Items** table: item, available, avg/day, days left, trend, lost sales this week (from `get_forecast`).
2. **Run restock check** button → `POST /merchant/restock`; the page polls `GET /merchant/restock/:runId` every second.
3. **Offers** per item and distributor, the negotiation rounds, and the **decisions** with reasons.
4. **Totals** against the weekly limit, the declined upsell, and **Approve** (or say "Aamaa" at the Soundbox).
5. **Purchase orders** once placed, and a link to open the Distributor A page.

Admin routes call the merchant routes with the admin session. A richer restock UI is later work.

## 10. Seed and reset

- `STORYLINE=kirana-inr act seed` loads the manifest and fixtures, POS channel, key and walk-in buyer (F1),
  `lost_sale` rows (5 for Aashirvaad) and distributors.
- `POST /merchant/demo/reset` (**Reset data**) restores inventory to fixture values and clears reservations, open POS
  carts, `lost_sale` (then re-seeds), `quote`, `purchase_order`, `restock_run` and demo audit events. Under 5 s.

## 11. Configuration (env, server-side only)

| Var                                                                                                | Use                                        | Default                                                       |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------- |
| `VOICE_STAGE`                                                                                      | `local` (Gemma, browser voice) or `sarvam` | `local`                                                       |
| `OLLAMA_BASE_URL`, `VOICE_LLM_MODEL`, `VOICE_STT_MODEL`                                            | Stage 1                                    | `http://localhost:11434/v1`, `gemma4:latest`, `gemma4:latest` |
| `SARVAM_API_KEY`, `SARVAM_LLM_MODEL`, `SARVAM_STT_MODEL`, `SARVAM_TTS_MODEL`, `SARVAM_TTS_SPEAKER` | Stage 2                                    | —                                                             |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`                                             | Worker and token route                     | `ws://localhost:<slot port>`, `devkey`, `secret` (dev server) |
| `AGENTIC_UCP_BASE_URL`, `AGENT_FIRST_PARTY_KEY`, `POS_PUBLISHABLE_KEY`                             | Existing; the worker reuses them           | —                                                             |

## 12. Build plan

See `TASKS.md` Phase F for tasks, lanes and checks.

## 13. Later phases: where they plug in

| Phase | Feature                                                | Plugs into                                                                                                                     |
| ----- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------ |
| 2     | Hands-free Soundbox (always listening, interruptions)  | Same LiveKit worker with automatic turn detection                                                                              |
| 2     | Dictation (UC7)                                        | Same worker and UCP cart; the merchant speaks                                                                                  |
| 2     | Observation (UC8)                                      | Worker buffers the transcript until "bill pannu", then one LLM call builds the cart                                            |
| 2     | Live Paytm, real distributors, evening briefing        | `paytm` adapter at `complete_checkout`; distributors table; a job in `src/jobs/`                                               |
| 2+    | Several open bills, udhaar (credit) bills, GST invoice | Cart metadata label; a credit ledger + "credit" payment option (template extension point); a document generated from the order |
| 3     | Shopper agents order from the kirana (UC9)             | Same UCP cart and checkout, POS channel; merchant routes through `apps/mcp`                                                    |

## 14. Verification (happy path only)

| Check              | Expected                                                                    |
| ------------------ | --------------------------------------------------------------------------- |
| K-V1 Reset, UC1    | Out line for Aashirvaad, substitute Pillsbury ₹265; lost sales 5 → 6        |
| K-V2 UC2           | Oil options ₹180 / ₹195 / ₹170; QR ₹445; Pay; Gold Winner available 13 → 12 |
| K-V3 Restock check | Aashirvaad 0, Gold Winner 4 (rising), sugar 8 (falling); tea not listed     |
| K-V4 UC4           | A for Aashirvaad: ₹2,550, tomorrow, credit, 1 free                          |
| K-V5 UC5           | B oil 30 × ₹174; B sugar 2 × ₹2,520 on the 6-day truck; saving ₹360         |
| K-V6 UC6           | Tea declined; approval places two POs (₹2,550, ₹10,260), total ₹12,810      |
| K-V7 Fallbacks     | Typed input, keys, Pay and A auto-reply complete the flow with voice off    |
| K-V8 Repeat        | K-V1 to K-V6 three times in a row with a reset between runs                 |

Only item resolution, `decide` and the negotiation get unit tests, on the PRD cases only. The rest is the demo flow
(`boot-and-test` skill; steps in `storylines/kirana-inr/smoke.md`).

## 15. Open questions

| #   | Question                                                    | Default                        |
| --- | ----------------------------------------------------------- | ------------------------------ |
| Q1  | Which Sarvam model names does the account accept (stage 2)? | Check at F8                    |
| Q2  | Who plays Distributor A?                                    | Teammate, auto-reply as backup |
| Q3  | What does the submission include?                           | Link, video, deck              |

## Sources

Community review, 2026-11-15: [Medusa POS recipe](https://docs.medusajs.com/resources/recipes/pos/index.html.md) ·
[Agilo POS starter](https://medusajs.com/blog/agilo-starter-pos/) ·
[@narisolutions/medusa-plugin-pos](https://medusajs.com/integrations/@narisolutionsmedusa-plugin-pos) ·
[stock-monitoring](https://www.pkgstats.com/pkg:stock-monitoring) ·
[PunchCommerce plugin](https://medusajs.com/integrations/@punchcommercepunchcommerce-medusa-plugin) ·
[medusa-v2-b2b-credit](https://www.pkgstats.com/pkg:@igorppbr/medusa-v2-b2b-credit) ·
[Gemma audio](https://ai.google.dev/gemma/docs/capabilities/audio) ·
[LiveKit Node Sarvam plugin](https://docs.livekit.io/reference/agents-js/modules/plugins_agents_plugin_sarvam.html) ·
[LiveKit OpenAI-compatible LLMs](https://docs.livekit.io/agents/models/llm/openai-compatible-llms/) ·
[Sarvam SDKs](https://docs.sarvam.ai/api/getting-started/sdks) ·
[Bulbul v4 Flash](https://www.sarvam.ai/blogs/bulbul-v4-flash/)

## 16. Phase G: A2A distributors, merchant console, spending limit in Medusa (2026-11-15)

User direction: **no mocks, no hardcoding; both distributors are A2A agents.** This section replaces K8 (deterministic
B), the `scripted` A prices and auto-reply (9.3), the B routes and rules (9.3–9.4), and the fixed-total checks K-V4 to
K-V6. Hackathon scope: get the feature working end to end on the happy path first, improve after.

### 16.1 Parties

| Party | What it is | Talks over |
| --- | --- | --- |
| Murugan Stores (retailer) | Merchant agent = restock engine in the backend (A2A client, language model for bargaining, rules + mandate in code) | A2A to each distributor; merchant console and Soundbox for the owner |
| Sri Balaji Traders | **Local distributor**: above wholesale prices, next-day delivery, small quantities, 15 days credit. Its agent drafts every quote; the person approves or edits it on the phone console. No answer within `approvalTimeoutSec` → the agent sends the quote under his own pricing data | A2A server |
| Chennai Wholesale | **Wholesaler**: wholesale list prices, slower delivery, truck price when the buyer can wait, a floor price, a bulk upsell. Fully autonomous agent | A2A server |

All prices, stock, floors, terms, schemes, delivery days, persona and timeouts live in
`storylines/kirana-inr/fixtures/distributors/<id>.json` (one file per distributor). Code holds no prices.

### 16.2 Distributor agent service (`apps/supplier-agent`, template)

- TypeScript, `@a2a-js/sdk` 1.3.0 (A2A spec 0.3), Express. One process per distributor: `DISTRIBUTOR=<id>` picks its
  data file; port `7100 + 10·slot + index` (index = position in the storyline's distributor list). `act run suppliers`
  starts them all (also part of `act run all`) and exports
  `SUPPLIER_AGENT_URLS="<id>=http://localhost:<port>,..."` to the backend.
- Agent card at `/.well-known/agent-card.json`, skills `quote`, `counter`, `order`.
- Messages carry one `DataPart` (the structured body below) and one `TextPart` (the human-readable line shown in the
  consoles). `contextId` = restock run id.
  - Every request body carries `skill`. `quote` in: `{skill:"quote",items:[{sku,title,qty,unit,needByDays}]}` → artifact `{offers:[{sku,unit_price,delivery_days,scheme?,credit_days,terms,kind:"list"|"truck"|"quote"}], upsell?:{sku,qty,unit_price}}`
  - `counter` in: `{skill:"counter",sku,price,delivery_days,round}` (`delivery_days` names the offer being countered; Chennai sugar has a list and a truck offer) → `{status:"accepted"|"countered",unit_price,delivery_days}`
  - `order` in: `{skill:"order",po_id,lines:[{sku,qty,unit_price,free_qty?}],total,delivery_date}` → `{order_ref,status:"confirmed"}`
- Pricing and counters come from a language model (OpenAI-compatible, Sarvam; env `SARVAM_API_KEY`, `SARVAM_BASE_URL`,
  `SARVAM_LLM_MODEL`, the same names as the voice worker), prompted with the distributor's persona and data.
  Code clamps every price to `[floorPrice, listPrice]` and refuses items it does not stock or not in that quantity. If
  the model call fails or returns junk, the agent uses its own data price (list price) and logs it.
- Human approval (Sri Balaji): the `quote` task goes to `input-required` (its status message carries the draft and
  `approval_timeout_sec`) until the console approves, then completes with the offers artifact; the caller polls `getTask`.
  No answer within `approvalTimeoutSec` → the agent sends its own draft.
- SDK note: `@a2a-js/sdk` 1.3.0 implements A2A v1.0 (JSON-RPC at `/a2a/jsonrpc`); the v0.3 compat layer is not enabled.
- Console API on the same port: `GET /console` (tasks, thread lines, orders), `POST /console/tasks/:id/approve`
  `{offers?}`, `POST /console/reset`. State in memory (reset clears it).
- Auth between agents: a shared key header `x-agent-key` from env `AGENT_FIRST_PARTY_KEY` (prototype; web-bot-auth later). The agent card is public.

### 16.3 Merchant side (backend `lib/restock/`)

- Discovers distributors from `SUPPLIER_AGENT_URLS` filtered by the mandate's approved list; reads each agent card.
- Sends `quote` to all in parallel; bargains on counterable offers with a language model (same `SARVAM_*` env) within `restock.negotiation` (`maxRounds`, `openingDiscountPct`); `decide` and the mandate check
  stay pure code. After approval sends `order` to each chosen distributor; the PO is `placed` on `confirmed`.
- Settings come only from `getRestockSettings(c)` (`lib/restock/settings.ts`): storyline defaults, owner edits in
  Medusa Admin on top (store `metadata.restock`). `periodDays` replaces the fixed 7-day window; `trendBandPct`
  replaces the fixed ±2%.
- Summary speech: phrases from the storyline (`voice` words), no Tanglish strings in code.
- `runView` drops `a_token`, `auto_reply_a`, `distributor_a_*`; adds `distributors:[{id,name,kind,console_url,status}]`
  and `thread:[{distributor_id,from:"merchant"|"distributor",text,at}]`.
- Reset (`POST /merchant/demo/reset`) also calls each agent's `/console/reset`.

### 16.4 Screens

- **Distributor console** `/(pos)/distributor/[id]` (storefront): the agent's thread, Sri Balaji's approve/edit card,
  orders received. Replaces `/distributor/[token]`.
- **Merchant console** `/(pos)/merchant` (storefront), layout from the `merchant-agent.html` sample: brief (sales today,
  bills, missed asks, items needing restock) from new `GET /merchant/summary`; Run restock check; negotiation panel
  (thread per distributor); best offer per item with reasons; approval card with the spending-limit bar; audit log;
  live counter events by polling `GET /merchant/audit?since=`. Chat box understands "restock" and "approve" only.
- **Spending limit in Medusa Admin**: a Settings section on the Restock admin page (`apps/backend/src/admin/routes/restock`)
  with spending limit, period days, approval threshold, approved distributors, reorder days, max rounds, opening
  discount, trend band. Routes `GET/POST /admin/restock/settings` → `getRestockSettings` / `saveRestockSettings`.

### 16.5 Checks (replace K-V3 to K-V6; happy path)

| Check | Expected |
| --- | --- |
| G-V1 Agents up | both agent cards load; `act run suppliers` prints one line each |
| G-V2 Restock run | both agents quote over A2A; Sri Balaji's quote waits for approval on his console (or times out and sends) |
| G-V3 Decisions | out-of-stock items go to the fastest offer; every price ≥ that distributor's floor; total ≤ spending limit |
| G-V4 Approve | merchant console Approve → `order` sent → each distributor confirms → POs `placed`, shown on both consoles |
| G-V5 Limit from Admin | lower the spending limit in Medusa Admin → the next run's limit bar and mandate check use it |
| G-V6 Repeat | G-V2 to G-V4 three times with a reset between runs |

## 17. Phase G follow-ups: distributor chat, PO approval, merchant chat (2026-11-15)

User direction after reviewing Phase G:

- **Quotes and availability are automatic** for every distributor (no approval step on quotes).
- **Purchase-order approval** is per distributor, from data: `poNeedsApproval` in `fixtures/distributors/<id>.json`
  (Sri Balaji `true`, Chennai Wholesale `false`). With `true`, the `order` task sits in `input-required` until the
  person taps Approve or Reject (with a reason) in their chat. **No timeout**; reset clears it. With `false`, the agent
  confirms. PO statuses: `proposed` → `awaiting_distributor` → `placed` | `rejected`.
- **On reject:** the merchant agent tells the owner in the merchant chat ("Sri Balaji rejected: <reason>") and proposes
  the same lines from the next-best offer of another approved distributor (within the mandate). The owner approves
  again on the card before anything is sent. Run view adds `purchase_orders[].reject_reason` and
  `alternatives:[{for_po_id,distributor_id,distributor_name,lines,total}]`; `POST /merchant/restock/:runId/approve`
  also places pending alternatives.
- **Distributor console = chat** (same look as the merchant console), **current run only** (the merchant's latest
  `contextId`; older runs hidden). The person can (a) talk to **their own agent** (language model with tools: change
  a price or delivery date, answer availability; any change goes to the merchant over A2A) or (b) **message Murugan
  Stores directly** ("send to Murugan Stores"): an A2A message in the same `contextId`.
- **Merchant agent receives follow-ups over A2A**: the backend hosts the merchant's own agent card and A2A endpoint
  (same `x-agent-key`); inbound messages land in the run's `thread`, and the merchant agent replies with its language
  model. `lib/restock/a2a.ts` exports `sendFollowUp(c, runId, distributorId, text)` for the merchant chat to use.
- **Merchant console: chat only.** No speech-to-text or text-to-speech. `POST /merchant/chat` runs the merchant
  language model (Sarvam, OpenAI-compatible) with tools over the existing routes: stock, forecast, missed asks,
  start restock, run status and decision reasons, message a distributor (`sendFollowUp`), propose/approve stays on the
  card. The panel shows only the current run.
