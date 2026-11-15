import { randomBytes } from "node:crypto"
import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { daysLeft, loadShop, priceTrend } from "../kirana/catalog"
import { storyline } from "../storyline"
import { audit } from "./audit"
import { checkMandate, decide, decideUpsell, rupees, summarize } from "./decide"
import { agentDistributor, humanDistributor } from "./fixtures"
import { bOffer, negotiate } from "./negotiate"
import { MandateError, mandate, weekPlaced } from "./purchase-orders"
import { type Decision, type Offer, type RestockItem, type UpsellDecision, json } from "./types"

const DAY = 24 * 3600 * 1000
/** Distributor A: the run waits this long for the quote, and the scripted auto-reply (when on) fires after 20 s. */
export const A_WAIT_MS = 120_000
export const A_AUTO_REPLY_MS = 20_000
/** The shop's own cost of an item with no purchase history: this share of the retail price. */
const DEFAULT_COST_SHARE = 0.9

const kirana = (c: MedusaContainer) => c.resolve<KiranaOpsModuleService>("kiranaOps")
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const startOfDay = (d: Date) => new Date(Math.floor(d.getTime() / DAY) * DAY)
const dayDiff = (to: Date, from: Date) => Math.max(0, Math.round((startOfDay(to).getTime() - startOfDay(from).getTime()) / DAY))
const plusDays = (from: Date, days: number) => new Date(startOfDay(from).getTime() + days * DAY)

export class RunStateError extends Error {}

export type ALine = { sku: string; price: number; delivery_date: Date; scheme?: string }

/** Start a run: the row, the Distributor A token, then the engine in the background. */
export async function startRun(c: MedusaContainer, autoReplyA: boolean) {
  if (!storyline.restock) throw new Error(`Storyline ${storyline.id} has no restock settings`)
  const run = await kirana(c).createRestockRuns({
    status: "collecting",
    a_token: randomBytes(16).toString("hex"),
    auto_reply_a: autoReplyA,
  })
  await audit(c, "procurement", "restock.started", run.id, { autoReplyA, reason: "restock check started" })
  void execute(c, run.id).catch(async (err: unknown) => {
    console.error("[restock] run failed", err)
    await kirana(c).updateRestockRuns({
      id: run.id,
      status: "cancelled",
      summary_text: `Restock run failed: ${err instanceof Error ? err.message : String(err)}`,
    })
  })
  return run
}

/** Save Distributor A's answer (the page, or the scripted auto-reply). Returns false when A already answered. */
export async function saveAQuote(c: MedusaContainer, runId: string, lines: ALine[], autoReply = false): Promise<boolean> {
  const k = kirana(c)
  const human = humanDistributor()
  if (!human) throw new Error("No human distributor in the fixtures")
  if ((await k.listQuotes({ run_id: runId, distributor_id: human.id, sent_by: "distributor" })).length) return false
  const shop = await loadShop(c)
  const rows = lines.flatMap((l) => {
    const v = shop.find((s) => s.sku === l.sku)
    return v && l.price > 0
      ? [
          {
            run_id: runId,
            distributor_id: human.id,
            variant_id: v.variant_id,
            round: 0,
            unit_price: l.price,
            delivery_date: l.delivery_date,
            scheme: l.scheme || null,
            credit_days: human.creditDays,
            kind: "offer" as const,
            sent_by: "distributor" as const,
          },
        ]
      : []
  })
  await k.createQuotes(rows)
  await audit(c, "distributor-a", "quote.received", runId, {
    distributor: human.id,
    items: rows.length,
    autoReply,
    reason: autoReply ? "scripted auto-reply" : `${human.name} sent a quote`,
  })
  return true
}

async function collectA(c: MedusaContainer, runId: string, items: RestockItem[], autoReply: boolean, t0: number) {
  const human = humanDistributor()
  if (!human) return
  const k = kirana(c)
  await audit(c, "procurement", "quote.requested", runId, {
    distributor: human.id,
    items: items.map((i) => ({ sku: i.sku, qty: i.qty })),
    reason: `quote requested from ${human.name}`,
  })
  for (;;) {
    if ((await k.listQuotes({ run_id: runId, distributor_id: human.id, sent_by: "distributor" })).length) return
    const waited = Date.now() - t0
    if (autoReply && waited >= A_AUTO_REPLY_MS) {
      const lines = items.flatMap((i) => {
        const s = human.scripted[i.sku]
        return s ? [{ sku: i.sku, price: s.price, scheme: s.scheme, delivery_date: plusDays(new Date(), s.deliveryDays) }] : []
      })
      await saveAQuote(c, runId, lines, true)
      return
    }
    if (waited >= A_WAIT_MS) return
    await sleep(500)
  }
}

type BResult = {
  offers: Offer[]
  upsell?: { sku: string; qty: number; unit_price: number }
  negotiation: { sku: string; kind: string; offered: number; final: number; rounds: unknown[] }[]
}

async function negotiateB(c: MedusaContainer, runId: string, items: RestockItem[], start: Date): Promise<BResult> {
  const b = agentDistributor()
  const result: BResult = { offers: [], negotiation: [] }
  if (!b) return result
  const k = kirana(c)
  const shop = await loadShop(c)
  await k.updateRestockRuns({ id: runId, status: "negotiating" })
  const q = (i: RestockItem, round: number, price: number, kind: "offer" | "counter" | "upsell", by: "distributor" | "agent", days: number) =>
    k.createQuotes({
      run_id: runId,
      distributor_id: b.id,
      variant_id: i.variant_id,
      round,
      unit_price: price,
      delivery_date: plusDays(start, days),
      scheme: null,
      credit_days: b.creditDays,
      kind,
      sent_by: by,
    })
  for (const item of items) {
    const fx = b.items[item.sku]
    if (!fx) continue
    const offer = bOffer(fx, item.trend === "falling" ? item.daysLeft : null)
    await q(item, 0, offer.unit_price, "offer", "distributor", offer.delivery_days)
    await audit(c, "procurement", "quote.requested", item.sku, { distributor: b.id, qty: item.qty, waitDays: item.trend === "falling" ? item.daysLeft : null })
    await audit(c, "distributor-b", "quote.received", item.sku, {
      distributor: b.id,
      kind: offer.kind,
      unit_price: offer.unit_price,
      delivery_days: offer.delivery_days,
      reason: `${offer.kind} price ${rupees(offer.unit_price)} in ${offer.delivery_days} days`,
    })
    const neg = negotiate(fx, offer)
    for (const r of neg.rounds) {
      await q(item, r.round, r.agent, "counter", "agent", offer.delivery_days)
      await audit(c, "procurement", "quote.countered", item.sku, { round: r.round, counter: r.agent, reply: r.b, reason: `round ${r.round}: counter ${rupees(r.agent)}, reply ${rupees(r.b)}` })
      if (r.status === "countered") await q(item, r.round, r.b, "offer", "distributor", offer.delivery_days)
    }
    if (neg.rounds.length) {
      await audit(c, "procurement", "quote.accepted", item.sku, {
        distributor: b.id,
        unit_price: neg.final,
        rounds: neg.rounds.length,
        reason: `accepted ${rupees(neg.final)} after ${neg.rounds.length} rounds (offered ${rupees(offer.unit_price)})`,
      })
    }
    result.negotiation.push({ sku: item.sku, kind: offer.kind, offered: offer.unit_price, final: neg.final, rounds: neg.rounds })
    result.offers.push({
      distributor_id: b.id,
      distributor_name: b.name,
      sku: item.sku,
      unit_price: neg.final,
      delivery_days: offer.delivery_days,
      credit_days: b.creditDays,
      terms: b.terms,
      kind: offer.kind,
    })
    if (neg.upsell && b.upsell) {
      const tea = shop.find((s) => s.sku === b.upsell!.sku)
      const base = tea ? (tea.purchasePrices.at(-1) ?? tea.price * DEFAULT_COST_SHARE) : 0
      if (tea && base > 0) {
        const unit = Math.round(base * (1 - b.upsell.discountPct / 100) * 100) / 100
        result.upsell = { sku: tea.sku, qty: b.upsell.qty, unit_price: unit }
        await q({ ...item, variant_id: tea.variant_id }, neg.rounds.length, unit, "upsell", "distributor", fx.listDays)
      }
    }
  }
  return result
}

async function execute(c: MedusaContainer, runId: string) {
  const t0 = Date.now()
  const k = kirana(c)
  const cfg = storyline.restock!
  const run = await k.retrieveRestockRun(runId)
  const start = run.created_at as Date
  const human = humanDistributor()
  const agent = agentDistributor()
  const known = new Set([...Object.keys(human?.scripted ?? {}), ...Object.keys(agent?.items ?? {})])
  const shop = await loadShop(c)
  const lost = await k.listLostSales({ ts: { $gte: new Date(Date.now() - 7 * DAY) } })
  const forecast: RestockItem[] = shop
    .filter((v) => v.avgDailySales > 0 && v.reorderQty > 0 && known.has(v.sku))
    .map((v) => ({
      variant_id: v.variant_id,
      sku: v.sku,
      title: v.title,
      qty: v.reorderQty,
      unit: v.purchaseUnit ?? "unit",
      available: v.available,
      avgDailySales: v.avgDailySales,
      daysLeft: daysLeft(v.available, v.avgDailySales) ?? 0,
      trend: priceTrend(v.purchasePrices),
      lostSalesWeek: lost.filter((l) => l.variant_id === v.variant_id).length,
    }))
    .sort((a, b) => a.daysLeft - b.daysLeft)
  const items = forecast.filter((i) => i.daysLeft <= cfg.reorderDays)
  await k.updateRestockRuns({ id: runId, items: json(items) })
  await audit(c, "procurement", "forecast.computed", runId, {
    items: items.map((i) => ({ sku: i.sku, daysLeft: i.daysLeft, trend: i.trend, lostSalesWeek: i.lostSalesWeek })),
    reason: `${items.length} items at ${cfg.reorderDays} days or less`,
  })

  const [, b] = await Promise.all([collectA(c, runId, items, run.auto_reply_a, t0), negotiateB(c, runId, items, start)])

  await k.updateRestockRuns({ id: runId, status: "deciding" })
  const aQuotes = human ? await k.listQuotes({ run_id: runId, distributor_id: human.id, sent_by: "distributor" }) : []
  const offers: Offer[] = [
    ...aQuotes.flatMap((q) => {
      const v = shop.find((s) => s.variant_id === q.variant_id)
      return v && human
        ? [
            {
              distributor_id: human.id,
              distributor_name: human.name,
              sku: v.sku,
              unit_price: Number(q.unit_price),
              delivery_days: dayDiff(q.delivery_date as Date, start),
              scheme: q.scheme ?? undefined,
              credit_days: human.creditDays,
              terms: human.terms,
              kind: "quote" as const,
            },
          ]
        : []
    }),
    ...b.offers,
  ]
  const { decisions, skipped } = decide(forecast, offers, cfg.reorderDays)
  const total = decisions.reduce((n, d) => n + d.line_total, 0)
  const placed = await weekPlaced(c)

  let upsell: UpsellDecision | undefined
  if (b.upsell) {
    const tea = shop.find((s) => s.sku === b.upsell!.sku)!
    upsell = decideUpsell(
      { ...b.upsell, title: tea.title, daysLeft: daysLeft(tea.available, tea.avgDailySales) ?? 0 },
      cfg.reorderDays,
      total,
      placed,
      cfg.mandate.weeklyLimit
    )
    if (!upsell.accepted) {
      await audit(c, "procurement", "upsell.declined", upsell.sku, { total: upsell.total, reason: upsell.reason })
    }
  }
  for (const d of decisions) {
    await audit(c, "procurement", "decision.made", d.sku, {
      distributor: d.distributor_id,
      unit_price: d.unit_price,
      qty: d.qty,
      delivery_days: d.delivery_days,
      line_total: d.line_total,
      reason: d.reason,
    })
  }

  const byDistributor = new Map<string, Decision[]>()
  for (const d of decisions) byDistributor.set(d.distributor_id, [...(byDistributor.get(d.distributor_id) ?? []), d])
  const check = checkMandate(cfg.mandate, [...byDistributor.keys()], total, placed)
  await audit(c, "procurement", "mandate.checked", runId, {
    total,
    weekPlaced: placed,
    weeklyLimit: check.weeklyLimit,
    needsApproval: check.needsApproval,
    reason: check.ok ? "within mandate" : check.problems.join("; "),
  })

  const pos = [...byDistributor.entries()].map(([distributor_id, ds]) => ({
    run_id: runId,
    distributor_id,
    lines: json(ds.map((d) => ({
      variant_id: d.variant_id,
      sku: d.sku,
      title: d.title,
      qty: d.qty,
      free_qty: d.free_qty,
      unit_price: d.unit_price,
      unit: d.unit,
    }))),
    total: ds.reduce((n, d) => n + d.line_total, 0),
    delivery_date: plusDays(start, Math.max(...ds.map((d) => d.delivery_days))),
    payment_terms: ds[0].terms,
    status: "proposed" as const,
  }))
  if (check.ok && pos.length) await k.createPurchaseOrders(pos)

  const summary = summarize(decisions, upsell, total)
  const result = {
    decisions,
    skipped,
    upsell: upsell ?? null,
    negotiation: b.negotiation,
    totals: {
      total,
      byDistributor: Object.fromEntries([...byDistributor.entries()].map(([id, ds]) => [id, ds.reduce((n, d) => n + d.line_total, 0)])),
      saving: decisions.reduce((n, d) => n + d.saving, 0),
    },
    mandate: check,
  }
  await k.updateRestockRuns({
    id: runId,
    status: check.ok ? "awaiting_approval" : "cancelled",
    decisions: json(result),
    summary_text: check.ok ? summary.text : `Outside the mandate: ${check.problems.join("; ")}`,
    summary_speech: check.ok ? summary.speech : "Mandate-ku veliya irukku, order pannala.",
  })
  if (check.ok) {
    await audit(c, "procurement", "approval.requested", runId, {
      total,
      reason: check.needsApproval ? `${rupees(total)} is over ${rupees(check.approvalAbove)}, owner approval needed` : "within approval limit",
    })
  }
}

/** Approve a run: stamp it, re-check the mandate per order and place the proposed orders. */
export async function placeRun(c: MedusaContainer, runId: string, via: string) {
  const k = kirana(c)
  const run = await k.retrieveRestockRun(runId)
  if (run.status !== "awaiting_approval") throw new RunStateError(`Run is ${run.status}, not awaiting approval`)
  await k.updateRestockRuns({ id: runId, approved_at: new Date() })
  await audit(c, "procurement", "approval.given", runId, { via, reason: `owner approved by ${via}` })
  const proposed = await k.listPurchaseOrders({ run_id: runId, status: "proposed" })
  const cfg = mandate()
  for (const po of proposed) {
    const check = checkMandate(cfg, [po.distributor_id], Number(po.total), await weekPlaced(c))
    if (!check.ok) throw new MandateError(check)
    await k.updatePurchaseOrders({ id: po.id, status: "placed" })
    await audit(c, "procurement", "po.created", po.id, {
      run_id: runId,
      distributor: po.distributor_id,
      total: Number(po.total),
      reason: `PO ${rupees(Number(po.total))} placed with ${po.distributor_id}`,
    })
  }
  await k.updateRestockRuns({ id: runId, status: "placed" })
}

/** Everything the admin page, the counter and the voice worker need about one run. */
export async function runView(c: MedusaContainer, runId: string) {
  const k = kirana(c)
  const run = await k.retrieveRestockRun(runId)
  const shop = await loadShop(c)
  const quotes = (await k.listQuotes({ run_id: runId }, { order: { created_at: "ASC" } })).map((q) => ({
    distributor_id: q.distributor_id,
    sku: shop.find((s) => s.variant_id === q.variant_id)?.sku ?? q.variant_id,
    round: Number(q.round),
    kind: q.kind,
    sent_by: q.sent_by,
    unit_price: Number(q.unit_price),
    delivery_date: q.delivery_date,
    scheme: q.scheme,
  }))
  const pos = await k.listPurchaseOrders({ run_id: runId }, { order: { created_at: "ASC" } })
  return {
    run_id: run.id,
    status: run.status,
    created_at: run.created_at,
    auto_reply_a: run.auto_reply_a,
    approved_at: run.approved_at,
    distributor_a_path: run.a_token ? `/distributor/${run.a_token}` : null,
    distributor_a_url: run.a_token
      ? `${process.env.STOREFRONT_URL ?? "http://localhost:8000"}/${storyline.region.countries[0]}/distributor/${run.a_token}`
      : null,
    a_token: run.a_token,
    items: run.items,
    result: run.decisions,
    summary_text: run.summary_text,
    summary_speech: run.summary_speech,
    quotes,
    purchase_orders: pos.map((p) => ({
      id: p.id,
      distributor_id: p.distributor_id,
      lines: p.lines,
      total: Number(p.total),
      delivery_date: p.delivery_date,
      payment_terms: p.payment_terms,
      status: p.status,
    })),
  }
}

export { dayDiff, plusDays }
