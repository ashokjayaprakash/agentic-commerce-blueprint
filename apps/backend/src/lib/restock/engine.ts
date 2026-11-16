import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { daysLeft, loadShop, priceTrend } from "../kirana/catalog"
import { storyline } from "../storyline"
import { type Agent, connect, resultData, resultText, send, supplierUrls, taskKind } from "./a2a"
import { audit } from "./audit"
import { checkMandate, decide, decideUpsell, rupees, summarize } from "./decide"
import { loadDistributors } from "./fixtures"
import { askJson, merchantFixture } from "./merchant-llm"
import { MandateError, weekPlaced } from "./purchase-orders"
import { type DistributorView, RunLog, type ThreadLine } from "./run-log"
import { type RestockSettings, getRestockSettings } from "./settings"
import { type Decision, type Offer, type RestockItem, type UpsellDecision, json } from "./types"

const DAY = 24 * 3600 * 1000

const kirana = (c: MedusaContainer) => c.resolve<KiranaOpsModuleService>("kiranaOps")
const startOfDay = (d: Date) => new Date(Math.floor(d.getTime() / DAY) * DAY)
const plusDays = (from: Date, days: number) => new Date(startOfDay(from).getTime() + days * DAY)
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e))

export class RunStateError extends Error {}
/** A distributor agent did not confirm an order (approve answers 502). */
export class OrderError extends Error {}

/** Start a run: the row, then the engine in the background. */
export async function startRun(c: MedusaContainer) {
  const run = await kirana(c).createRestockRuns({ status: "collecting" })
  await audit(c, "procurement", "restock.started", run.id, { reason: "restock check started" })
  void execute(c, run.id).catch(async (err: unknown) => {
    console.error("[restock] run failed", err)
    await kirana(c).updateRestockRuns({ id: run.id, status: "cancelled", summary_text: `Restock run failed: ${errText(err)}` })
  })
  return run
}

type Quoted = { agent: Agent; offers: Offer[]; upsell?: { sku: string; qty: number; unit_price: number } }

type Round = { round: number; counter: number; reply: number; status: string }
type Negotiation = { sku: string; distributor_id: string; offered: number; final: number; rounds: Round[] }

/** Ask one distributor for a quote over A2A. Quotes are always automatic. */
async function askQuote(
  c: MedusaContainer,
  runId: string,
  log: RunLog,
  agent: Agent,
  items: RestockItem[]
): Promise<Quoted | undefined> {
  const fx = merchantFixture()
  const text = `Quote request from ${storyline.brand.storeName}: ${items.map((i) => `${i.title} x${i.qty} ${i.daysLeft > 0 ? `within ${i.daysLeft} days` : "needed now"}`).join("; ")}.`
  log.say(agent.id, "merchant", text)
  await audit(c, "procurement", "quote.requested", runId, { distributor: agent.id, items: items.map((i) => ({ sku: i.sku, qty: i.qty })), reason: `quote requested from ${agent.name}` })
  try {
    const task = await send(
      agent,
      runId,
      { skill: "quote", items: items.map((i) => ({ sku: i.sku, title: i.title, qty: i.qty, unit: i.unit, needByDays: i.daysLeft })) },
      text,
      fx.llmTimeoutSec + fx.waitMarginSec
    )
    if ((await taskKind(task)) !== "completed") throw new Error(resultText(task) ?? "no quote")
    const data = resultData<{ offers: Omit<Offer, "distributor_id" | "distributor_name">[]; upsell?: Quoted["upsell"] }>(task)
    const offers = (data?.offers ?? []).map((o) => ({ ...o, distributor_id: agent.id, distributor_name: agent.name }))
    log.say(agent.id, "distributor", resultText(task) ?? `${offers.length} offers`)
    log.status(agent.id, "quoted")
    await audit(c, "distributor", "quote.received", runId, {
      distributor: agent.id,
      offers: offers.map((o) => ({ sku: o.sku, unit_price: o.unit_price, delivery_days: o.delivery_days, kind: o.kind })),
      reason: `${agent.name} quoted ${offers.length} offers`,
    })
    return { agent, offers, upsell: data?.upsell }
  } catch (err) {
    console.error(`[restock] quote from ${agent.id} failed`, err)
    log.say(agent.id, "distributor", `No quote: ${errText(err)}`)
    log.status(agent.id, "failed")
    return undefined
  }
}

/** The merchant's counter price: the model proposes, code keeps it between `2 x opening discount` under and 1 rupee under their price. */
async function counterPrice(item: RestockItem, o: Offer, current: number, last: number | undefined, round: number, s: RestockSettings): Promise<number> {
  const opening = s.negotiation.openingDiscountPct
  if (opening <= 0) return current
  const fallback = last === undefined ? Math.round(current * (1 - opening / 100)) : Math.round((last + current) / 2)
  const lo = Math.max(Math.round(current * (1 - (2 * opening) / 100)), last ?? 0)
  const hi = current - 1
  if (lo > hi) return current
  const asked = await askJson<{ price?: number }>(
    `You are bargaining for ${item.title} (${item.qty} ${item.unit}) with ${o.distributor_name}. Their price is ${current} per ${item.unit}, delivery in ${o.delivery_days} days; your stock lasts ${item.daysLeft} days. Round ${round} of ${s.negotiation.maxRounds}. Your last counter was ${last ?? "none"}. A good opening is about ${opening}% under their price. Reply {"price": <your counter in whole rupees>}.`,
    `counter ${item.sku}`
  )
  const p = typeof asked?.price === "number" && Number.isFinite(asked.price) ? Math.round(asked.price) : fallback
  return Math.min(hi, Math.max(lo, p))
}

/** Bargain over one offer (the one `decide` would pick) within the owner's limits. Updates the offer's price in place. */
async function bargain(c: MedusaContainer, runId: string, log: RunLog, agent: Agent, item: RestockItem, o: Offer, s: RestockSettings): Promise<Negotiation | undefined> {
  const fx = merchantFixture()
  const offered = o.unit_price
  const rounds: Round[] = []
  let current = offered
  let last: number | undefined
  log.status(agent.id, "negotiating")
  try {
    for (let round = 1; round <= s.negotiation.maxRounds; round++) {
      const counter = await counterPrice(item, o, current, last, round, s)
      if (counter >= current) break
      const text = `Counter for ${item.title}: ${rupees(counter)} (round ${round}).`
      log.say(agent.id, "merchant", text)
      const task = await send(agent, runId, { skill: "counter", sku: item.sku, title: item.title, price: counter, delivery_days: o.delivery_days, round }, text, fx.llmTimeoutSec + fx.waitMarginSec)
      const reply = resultData<{ status: string; unit_price: number }>(task)
      if (!reply) break
      log.say(agent.id, "distributor", resultText(task) ?? `${reply.status} at ${rupees(reply.unit_price)}`)
      rounds.push({ round, counter, reply: reply.unit_price, status: reply.status })
      await audit(c, "procurement", "quote.countered", item.sku, { distributor: agent.id, round, counter, reply: reply.unit_price, reason: `round ${round}: counter ${rupees(counter)}, reply ${rupees(reply.unit_price)}` })
      const moved = reply.unit_price < current
      current = Math.min(current, reply.unit_price)
      last = counter
      // Stop when they accept, or when they hold their price (another round would only repeat the same counter).
      if (reply.status === "accepted" || !moved) break
    }
  } catch (err) {
    console.error(`[restock] bargaining with ${agent.id} failed`, err)
    log.say(agent.id, "distributor", `Bargaining stopped: ${errText(err)}`)
  }
  log.status(agent.id, "quoted")
  if (!rounds.length) return undefined
  o.unit_price = current
  await audit(c, "procurement", "quote.accepted", item.sku, { distributor: agent.id, unit_price: current, rounds: rounds.length, reason: `${rupees(current)} after ${rounds.length} rounds (offered ${rupees(offered)})` })
  return { sku: item.sku, distributor_id: agent.id, offered, final: current, rounds }
}

async function execute(c: MedusaContainer, runId: string) {
  const k = kirana(c)
  const settings = await getRestockSettings(c)
  const { mandate } = settings
  const fx = merchantFixture()
  const log = new RunLog(c, runId)
  const run = await k.retrieveRestockRun(runId)
  const start = run.created_at as Date

  // Discover: the agents in SUPPLIER_AGENT_URLS that the mandate approves.
  const data = loadDistributors()
  const ids = Object.keys(supplierUrls()).filter((id) => mandate.distributors.includes(id))
  const agents: Agent[] = []
  for (const id of ids) {
    const kind = data.find((d) => d.id === id)?.kind ?? "wholesale"
    try {
      const agent = await connect(id)
      agents.push(agent)
      log.add({ id, name: agent.name, kind })
    } catch (err) {
      log.add({ id, name: id, kind })
      log.say(id, "distributor", `Agent not reachable: ${errText(err)}`)
      log.status(id, "failed")
    }
  }
  const known = new Set(data.filter((d) => ids.includes(d.id)).flatMap((d) => Object.keys(d.items)))

  const shop = await loadShop(c)
  const lost = await k.listLostSales({ ts: { $gte: new Date(Date.now() - mandate.periodDays * DAY) } })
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
      trend: priceTrend(v.purchasePrices, settings.trendBandPct),
      lostSalesWeek: lost.filter((l) => l.variant_id === v.variant_id).length,
    }))
    .sort((a, b) => a.daysLeft - b.daysLeft)
  const items = forecast.filter((i) => i.daysLeft <= settings.reorderDays)
  await k.updateRestockRuns({ id: runId, items: json(items) })
  await audit(c, "procurement", "forecast.computed", runId, {
    items: items.map((i) => ({ sku: i.sku, daysLeft: i.daysLeft, trend: i.trend, lostSalesWeek: i.lostSalesWeek })),
    reason: `${items.length} items at ${settings.reorderDays} days or less`,
  })

  // Quotes from every agent in parallel.
  const quoted = (await Promise.all(agents.map((a) => askQuote(c, runId, log, a, items)))).filter((q): q is Quoted => !!q)
  const offers = quoted.flatMap((q) => q.offers)
  await k.createQuotes(
    offers.flatMap((o) => {
      const v = shop.find((s) => s.sku === o.sku)
      return v
        ? [{ run_id: runId, distributor_id: o.distributor_id, variant_id: v.variant_id, round: 0, unit_price: o.unit_price, delivery_date: plusDays(start, o.delivery_days), scheme: o.scheme ?? null, credit_days: o.credit_days, kind: "offer" as const, sent_by: "distributor" as const }]
        : []
    })
  )

  // Bargain over the offer `decide` would pick for each item.
  await k.updateRestockRuns({ id: runId, status: "negotiating" })
  const negotiation: Negotiation[] = []
  await Promise.all(
    items.map(async (item) => {
      const mine = offers.filter((o) => o.sku === item.sku)
      const pick = decide([item], mine, settings.reorderDays).decisions[0]
      const target = pick && mine.find((o) => o.distributor_id === pick.distributor_id && o.delivery_days === pick.delivery_days && o.unit_price === pick.unit_price)
      const agent = target && agents.find((a) => a.id === target.distributor_id)
      if (!target || !agent) return
      const n = await bargain(c, runId, log, agent, item, target, settings)
      if (n) negotiation.push(n)
    })
  )

  await k.updateRestockRuns({ id: runId, status: "deciding" })
  const { decisions, skipped } = decide(forecast, offers, settings.reorderDays)
  const total = decisions.reduce((n, d) => n + d.line_total, 0)
  const placed = await weekPlaced(c, mandate.periodDays)

  let upsell: UpsellDecision | undefined
  const up = quoted.find((q) => q.upsell)?.upsell
  const tea = up && shop.find((s) => s.sku === up.sku)
  if (up && tea) {
    upsell = decideUpsell({ ...up, title: tea.title, daysLeft: daysLeft(tea.available, tea.avgDailySales) ?? 0 }, settings.reorderDays, total, placed, mandate.weeklyLimit)
    if (!upsell.accepted) await audit(c, "procurement", "upsell.declined", upsell.sku, { total: upsell.total, reason: upsell.reason })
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
  const check = checkMandate(mandate, [...byDistributor.keys()], total, placed)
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
    lines: json(ds.map((d) => ({ variant_id: d.variant_id, sku: d.sku, title: d.title, qty: d.qty, free_qty: d.free_qty, unit_price: d.unit_price, unit: d.unit }))),
    total: ds.reduce((n, d) => n + d.line_total, 0),
    delivery_date: plusDays(start, Math.max(...ds.map((d) => d.delivery_days))),
    payment_terms: ds[0].terms,
    status: "proposed" as const,
  }))
  const ok = check.ok && pos.length > 0
  if (ok) await k.createPurchaseOrders(pos)

  const summary = summarize(decisions, upsell, total, fx.speech, mandate.periodDays)
  log.result = {
    decisions,
    skipped,
    offers,
    upsell: upsell ?? null,
    negotiation,
    totals: {
      total,
      byDistributor: Object.fromEntries([...byDistributor.entries()].map(([id, ds]) => [id, ds.reduce((n, d) => n + d.line_total, 0)])),
      saving: decisions.reduce((n, d) => n + d.saving, 0),
    },
    mandate: check,
  }
  log.flush()
  await log.idle()
  await k.updateRestockRuns({
    id: runId,
    status: ok ? "awaiting_approval" : "cancelled",
    summary_text: ok ? summary.text : check.ok ? "No distributor could quote the items." : `Outside the mandate: ${check.problems.join("; ")}`,
    summary_speech: ok ? summary.speech : fx.speech.outsideMandate,
  })
  if (ok) {
    await audit(c, "procurement", "approval.requested", runId, {
      total,
      reason: check.needsApproval ? `${rupees(total)} is over ${rupees(check.approvalAbove)}, owner approval needed` : "within approval limit",
    })
  }
}

type PoRow = { id: string; distributor_id: string; total: unknown; delivery_date: unknown; lines: unknown }
type PoLineRow = { sku: string; title?: string; qty: number; unit_price: number; free_qty?: number; variant_id?: string; unit?: string }
export type Alternative = {
  for_po_id: string
  distributor_id: string
  distributor_name: string
  lines: (PoLineRow & { variant_id: string })[]
  total: number
  delivery_days: number
  terms: string
}

/** Send one `order` over A2A. A distributor whose person must approve answers input-required: the PO waits and a watcher follows the task. */
async function sendOrder(c: MedusaContainer, log: RunLog, runId: string, po: PoRow) {
  const k = kirana(c)
  const fx = merchantFixture()
  const lines = (po.lines as PoLineRow[]).map((l) => ({ sku: l.sku, qty: l.qty, unit_price: l.unit_price, free_qty: l.free_qty }))
  const text = `Order ${po.id}: ${lines.map((l) => `${l.sku} x${l.qty}`).join(", ")}, total ${rupees(Number(po.total))}.`
  log.say(po.distributor_id, "merchant", text)
  let agent: Agent
  let task
  try {
    agent = await connect(po.distributor_id)
    task = await send(agent, runId, { skill: "order", po_id: po.id, lines, total: Number(po.total), delivery_date: new Date(po.delivery_date as Date).toISOString() }, text, fx.llmTimeoutSec + fx.waitMarginSec)
  } catch (err) {
    await log.idle()
    throw new OrderError(`${po.distributor_id} did not answer the order: ${errText(err)}`)
  }
  if ((await taskKind(task)) === "input-required") {
    log.say(po.distributor_id, "distributor", resultText(task) ?? "Waiting for approval.")
    log.status(po.distributor_id, "waiting_approval")
    await k.updatePurchaseOrders({ id: po.id, status: "awaiting_distributor" })
    void watchOrder(c, runId, agent, po, task.id).catch((e) => console.error(`[restock] watching ${po.id} failed`, e))
    return
  }
  await settleOrder(c, log, runId, po, task)
}

/** No timeout: poll until the distributor's person approves or rejects (stops if the run is gone, e.g. after a reset). */
async function watchOrder(c: MedusaContainer, runId: string, agent: Agent, po: PoRow, taskId: string) {
  for (;;) {
    await new Promise((r) => setTimeout(r, 2000))
    try {
      await kirana(c).retrieveRestockRun(runId)
    } catch {
      return
    }
    const task = await agent.client.getTask({ tenant: "", id: taskId, historyLength: 0 })
    if ((await taskKind(task)) === "input-required") continue
    const log = await RunLog.load(c, runId)
    await settleOrder(c, log, runId, po, task)
    await log.idle()
    return
  }
}

/** The order's final answer: confirmed -> placed; anything else -> rejected with the reason and, if possible, an alternative. */
async function settleOrder(c: MedusaContainer, log: RunLog, runId: string, po: PoRow, task: Parameters<typeof resultData>[0]) {
  const k = kirana(c)
  const reply = resultData<{ status: string; order_ref?: string; reason?: string }>(task)
  log.say(po.distributor_id, "distributor", resultText(task) ?? reply?.status ?? "no answer")
  if (reply?.status === "confirmed") {
    await k.updatePurchaseOrders({ id: po.id, status: "placed" })
    log.status(po.distributor_id, "ordered")
    await audit(c, "procurement", "po.created", po.id, {
      run_id: runId,
      distributor: po.distributor_id,
      order_ref: reply.order_ref,
      total: Number(po.total),
      reason: `PO ${rupees(Number(po.total))} placed with ${po.distributor_id}`,
    })
    return
  }
  const reason = reply?.reason ?? "not confirmed"
  await k.updatePurchaseOrders({ id: po.id, status: "rejected" })
  log.status(po.distributor_id, "failed")
  log.result.reject_reasons = { ...(log.result.reject_reasons as Record<string, string> | undefined), [po.id]: reason }
  await audit(c, "distributor", "po.rejected", po.id, { run_id: runId, distributor: po.distributor_id, reason: `${po.distributor_id} rejected the order: ${reason}` })
  await proposeAlternatives(c, log, runId, po, reason)
  log.flush()
}

/** After a reject: the same lines from the next-best offer of another approved distributor, mandate-checked. The owner approves before anything is sent. */
async function proposeAlternatives(c: MedusaContainer, log: RunLog, runId: string, po: PoRow, reason: string) {
  const k = kirana(c)
  const settings = await getRestockSettings(c)
  const { mandate } = settings
  const name = log.distributors.find((d) => d.id === po.distributor_id)?.name ?? po.distributor_id
  const rejected = new Set((await k.listPurchaseOrders({ run_id: runId, status: "rejected" })).map((p) => p.distributor_id))
  const run = await k.retrieveRestockRun(runId)
  const items = (run.items ?? []) as RestockItem[]
  const lines = po.lines as PoLineRow[]
  const offers = ((log.result.offers as Offer[] | undefined) ?? []).filter((o) => mandate.distributors.includes(o.distributor_id) && !rejected.has(o.distributor_id))
  const want = items.filter((i) => lines.some((l) => l.sku === i.sku))
  const { decisions } = decide(want, offers, settings.reorderDays)
  const by = new Map<string, Decision[]>()
  for (const d of decisions) by.set(d.distributor_id, [...(by.get(d.distributor_id) ?? []), d])
  const placed = await weekPlaced(c, mandate.periodDays)
  const alternatives: Alternative[] = []
  for (const [distributor_id, ds] of by) {
    const total = ds.reduce((n, d) => n + d.line_total, 0)
    if (!checkMandate(mandate, [distributor_id], total, placed).ok) continue
    alternatives.push({
      for_po_id: po.id,
      distributor_id,
      distributor_name: ds[0].distributor_name,
      lines: ds.map((d) => ({ variant_id: d.variant_id, sku: d.sku, title: d.title, qty: d.qty, free_qty: d.free_qty, unit_price: d.unit_price, unit: d.unit })),
      total,
      delivery_days: Math.max(...ds.map((d) => d.delivery_days)),
      terms: ds[0].terms,
    })
  }
  log.result.alternatives = [...((log.result.alternatives as Alternative[] | undefined) ?? []), ...alternatives]
  log.say(
    po.distributor_id,
    "merchant",
    alternatives.length
      ? `${name} rejected the order: ${reason}. Proposed instead: ${alternatives.map((a) => `${a.distributor_name} ${rupees(a.total)}`).join(", ")}. Waiting for the owner to approve.`
      : `${name} rejected the order: ${reason}. No other approved distributor can supply those lines within the mandate.`
  )
  await audit(c, "procurement", "alternative.proposed", po.id, { run_id: runId, alternatives: alternatives.map((a) => ({ distributor: a.distributor_id, total: a.total })), reason: `${name} rejected: ${reason}` })
}

/**
 * Approve a run: stamp it, re-check the mandate per order, send each `order` over A2A. A PO is `placed` on `confirmed`,
 * `awaiting_distributor` while that distributor's person decides. A run that is already placed but holds proposed
 * alternatives (after a reject) places those instead; nothing is ever re-ordered without this call.
 */
export async function placeRun(c: MedusaContainer, runId: string, via: string) {
  const k = kirana(c)
  const run = await k.retrieveRestockRun(runId)
  const log = await RunLog.load(c, runId)
  const alternatives = (log.result.alternatives as Alternative[] | undefined) ?? []
  if (run.status !== "awaiting_approval" && !(run.status === "placed" && alternatives.length)) throw new RunStateError(`Run is ${run.status}, not awaiting approval`)
  const { mandate } = await getRestockSettings(c)
  await audit(c, "procurement", "approval.given", runId, { via, reason: `owner approved by ${via}` })
  let pos: PoRow[]
  if (run.status === "awaiting_approval") {
    await k.updateRestockRuns({ id: runId, approved_at: new Date() })
    pos = await k.listPurchaseOrders({ run_id: runId, status: "proposed" })
  } else {
    log.result.alternatives = []
    pos = await k.createPurchaseOrders(
      alternatives.map((a) => ({
        run_id: runId,
        distributor_id: a.distributor_id,
        lines: json(a.lines),
        total: a.total,
        delivery_date: plusDays(run.created_at as Date, a.delivery_days),
        payment_terms: a.terms,
        status: "proposed" as const,
      }))
    )
  }
  for (const po of pos) {
    const check = checkMandate(mandate, [po.distributor_id], Number(po.total), await weekPlaced(c, mandate.periodDays))
    if (!check.ok) throw new MandateError(check)
    await sendOrder(c, log, runId, po)
  }
  log.flush()
  await log.idle()
  await k.updateRestockRuns({ id: runId, status: "placed" })
}

/** Everything the admin page, the merchant console, the counter and the voice worker need about one run. */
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
  const { thread, distributors, offers: _offers, alternatives, reject_reasons, ...result } = (run.decisions ?? {}) as Record<string, unknown>
  const reasons = (reject_reasons ?? {}) as Record<string, string>
  return {
    run_id: run.id,
    status: run.status,
    created_at: run.created_at,
    approved_at: run.approved_at,
    distributors: (distributors as DistributorView[] | undefined) ?? [],
    thread: (thread as ThreadLine[] | undefined) ?? [],
    items: run.items,
    result: "decisions" in result ? result : null,
    summary_text: run.summary_text,
    summary_speech: run.summary_speech,
    quotes,
    alternatives: ((alternatives ?? []) as Alternative[]).map(({ delivery_days: _d, terms: _t, ...a }) => a),
    purchase_orders: pos.map((p) => ({
      id: p.id,
      distributor_id: p.distributor_id,
      lines: p.lines,
      total: Number(p.total),
      delivery_date: p.delivery_date,
      payment_terms: p.payment_terms,
      status: p.status,
      reject_reason: reasons[p.id] ?? null,
    })),
  }
}

export { plusDays }
