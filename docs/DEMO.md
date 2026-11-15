# Kirana Commerce: demo flow

Murugan Stores, a kirana shop in Chennai. A voice agent runs the counter (the Soundbox). A merchant agent restocks the
shop by negotiating with two distributor agents over A2A. Nothing is scripted: prices, stock, limits and personas
come from storyline data and Medusa, and the language models work inside guardrails written in code.

> **Status (2026-11-15):** all five acts pass end to end on `main` (positive flow, checked through the routes the pages
> use). The browser click-through is still to do.

## Cast

| Who                | Where                       | What they do                                                                                                                                                      |
| ------------------ | --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Shopper            | Counter (Soundbox)          | Asks for items in Tanglish and pays by UPI QR                                                                                                                     |
| Owner (Murugan)    | Merchant console            | Chats with the merchant agent, approves restock orders                                                                                                            |
| Merchant agent     | Backend (`lib/restock`)     | Forecasts, asks for quotes, bargains, applies the spending limit, places orders                                                                                   |
| Sri Balaji Traders | Distributor console (phone) | **Local distributor**: above wholesale prices, next-day delivery, 15 days credit. The agent quotes on its own; the **person approves or rejects purchase orders** |
| Chennai Wholesale  | Distributor console         | **Wholesaler**: cheaper, slower, truck price if you can wait, floor price, bulk upsell. Fully automatic                                                           |

## Before the demo

```bash
export STORYLINE=kirana-inr
scripts/act seed          # first time on a slot only
scripts/act run all       # backend, storefront, both distributor agents
scripts/act run voice     # Act 1 by voice only
```

| Screen                                  | URL (slot 0)                                                                                          |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Counter (Soundbox)                      | http://localhost:8000/in/counter                                                                      |
| Merchant console                        | http://localhost:8000/in/merchant (phone view: `?mobile=1`)                                           |
| Sri Balaji's console                    | http://localhost:8000/in/distributor/sri-balaji                                                       |
| Chennai Wholesale's console             | http://localhost:8000/in/distributor/chennai-wholesale                                                |
| Medusa Admin → Restock (spending limit) | http://localhost:9000/app/restock (`admin@act.local` / `act-admin-local`, local seed account)         |
| Agent cards (A2A)                       | http://localhost:7100/.well-known/agent-card.json · http://localhost:7101/.well-known/agent-card.json |

Suggested layout: counter on the left, merchant console in the middle, Sri Balaji's console in a phone-sized window
on the right. Press **Reset data** on the counter before each run.

## Act 1: a sale at the counter, and a missed ask

On the counter, speak (hold Space) or type:

| Shopper                         | What happens                                                                       |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| "Aashirvaad atta 5 kg irukka?"  | Out of stock → agent offers Pillsbury ₹265 and logs a missed ask (5 → 6 this week) |
| "Sari"                          | Pillsbury added                                                                    |
| "Oru sunflower oil"             | Three choices: Gold Winner ₹180, Sundrop ₹195, Freedom ₹170                        |
| "Gold Winner"                   | Total ₹445                                                                         |
| "Bill pannu", owner presses `D` | UPI QR for ₹445                                                                    |
| Customer taps Pay               | Paid; Gold Winner stock 13 → 12; restock card appears                              |

The merchant console updates live: the missed ask and the ₹445 sale appear in its chat and brief.

## Act 2: restock over A2A

On the merchant console the brief shows sales today, bills, missed asks and the items running low (atta out, oil
about 4 days, sugar about 8 days). Then:

1. Click **Run restock check** or type "run a restock check".
2. The negotiation panel opens with one conversation per distributor. Both agents quote **automatically** over A2A.
3. The merchant agent bargains with Chennai on the items it would buy there. The language model proposes and code
   keeps every price at or above the distributor's floor.
4. **Best offer per item**, with the reason:
   - **Atta (out of stock) → Sri Balaji**: the fastest delivery wins even at a local price.
   - **Oil (price rising) → Chennai**: buy now at the cheapest price that arrives in time.
   - **Sugar (price falling) → Chennai**: wait for the cheaper truck because stock lasts.
   - **Tea upsell declined**: 20 days of stock, and it would break the weekly limit.
5. The approval card shows the total against the **spending limit bar**, for example about ₹12,600 of ₹15,000. Totals
   vary a little each run because the agents bargain.
6. **Approve.** On the phone view (`?mobile=1`) this is the fingerprint confirmation.

## Act 3: Sri Balaji rejects, the agent proposes the next best (after G8)

1. After approval, Chennai **confirms its order automatically**.
2. Sri Balaji's order goes to **his** chat as a card with **Approve / Reject**. It waits with no timeout.
3. He taps **Reject** with a reason, for example "atta stock finished today".
4. The merchant chat says "Sri Balaji rejected: atta stock finished today" and proposes the same atta from Chennai
   (slower, cheaper), within the limit.
5. The owner taps **Approve alternatives**, and Chennai confirms. Nothing is reordered without the owner.

To show the happy path instead, Sri Balaji taps **Approve**, and both orders are `placed` and appear in each
distributor's chat.

## Act 4: a real conversation (after G8)

- **Owner → merchant agent**: "why Sri Balaji for atta?", "what is running low?", "ask Chennai if sugar can come
  Friday". The agent answers from live data and can message a distributor over A2A.
- **Distributor → own agent**: Sri Balaji types "give them ₹250 for atta" or "can we deliver Thursday?". His agent
  updates the quote and tells the merchant agent over A2A.
- **Distributor → Murugan Stores**: "send to Murugan Stores" puts a message straight into the merchant's
  conversation, and the merchant agent replies.

Each console shows **only the current run's conversation**.

## Act 5: the owner sets the spending limit in Medusa

1. Medusa Admin → **Restock** → **Settings**: spending limit, period (days), approval threshold, approved
   distributors, reorder days, max bargaining rounds, opening discount, trend band.
2. Lower the limit, for example to ₹9,000, and **Save**.
3. Back on the merchant console, the limit bar shows ₹9,000. The next restock run is checked against it: orders that
   would cross the limit are blocked with the reason.

## Reset and fallbacks

- **Reset data** (counter) restores stock and missed asks, and clears runs, quotes, orders and the distributor agents'
  conversations. Do it between runs, or the last run's orders count against the weekly limit.
- **No microphone**: type on the counter (keys and Pay work the same).
- **"Play demo"** on the counter is the presenter's player for Act 1.
- If a language-model call fails, the distributor agent falls back to its own data price and the merchant chat says
  the model is unavailable. Neither invents an answer.

## What is real

- A2A between three agents (merchant and two distributors): agent cards and JSON-RPC, with a shared key.
- Prices, stock, floors, terms, personas and approval rules: storyline data
  (`storylines/kirana-inr/fixtures/distributors/*.json`).
- Spending limit and restock settings: storyline defaults, edited by the owner in Medusa Admin.
- Guardrails in code: floor prices, the spending limit and approved distributors, owner approval before any order.
- Design: `docs/kirana-trd.md` sections 16–17. Tasks: `TASKS.md` Phase G.
