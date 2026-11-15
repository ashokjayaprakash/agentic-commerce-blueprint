import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../modules/kirana-ops/service"
import { daysLeft, loadShop, priceTrend } from "./kirana/catalog"
import { resolveItem } from "./kirana/resolve"
import * as a2a from "./restock/a2a"
import { startRun, runView } from "./restock/engine"
import { fillerWords, fixture, loadDistributors } from "./restock/fixtures"
import { merchantFixture } from "./restock/merchant-llm"
import { getRestockSettings } from "./restock/settings"

/** Merchant chat (kirana TRD 17): the merchant language model (OpenAI-compatible, Sarvam) with tools over the existing logic. */
type ChatFixture = { chat: { instructions: string; messageUnavailable: string } }
export type ChatMessage = { role: "user" | "assistant"; content: string }
type ToolCall = { id: string; function: { name: string; arguments: string } }
type ModelMessage = { role: string; content?: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }

const DAY_MS = 24 * 3600 * 1000
const MAX_STEPS = 5

const fn = (name: string, description: string, properties: Record<string, unknown> = {}, required: string[] = []) => ({
  type: "function",
  function: { name, description, parameters: { type: "object", properties, required } },
})
const TOOLS = [
  fn("stock", "Look up an item by name: stock on hand and matching variants.", { q: { type: "string" } }, ["q"]),
  fn("forecast", "Every item's average daily sales, stock, days left and price trend."),
  fn("missed_asks", "Items customers asked for that were out of stock, in the settings period."),
  fn("start_restock", "Start a restock check: ask every distributor for quotes. Returns the run id; it continues in the background."),
  fn("run_status", "Status, decisions with reasons, purchase orders and follow-up thread of a restock run (default: the current run).", { run_id: { type: "string" } }),
  fn(
    "message_distributor",
    `Send a message to a distributor in the current run and get its reply. distributor_id is one of: ${loadDistributors().map((d) => d.id).join(", ")}.`,
    { distributor_id: { type: "string" }, text: { type: "string" } },
    ["distributor_id", "text"]
  ),
]

async function latestRunId(c: MedusaContainer) {
  const [r] = await c.resolve<KiranaOpsModuleService>("kiranaOps").listRestockRuns({}, { order: { created_at: "DESC" }, take: 1 })
  return r?.id
}

type Ctx = { c: MedusaContainer; runId?: string; started?: string }

async function runTool(x: Ctx, name: string, args: Record<string, string>): Promise<unknown> {
  const { c } = x
  switch (name) {
    case "stock":
      return resolveItem(args.q ?? "", await loadShop(c), undefined, fillerWords())
    case "forecast": {
      const { trendBandPct } = await getRestockSettings(c)
      return (await loadShop(c))
        .filter((v) => v.avgDailySales > 0)
        .map((v) => ({
          sku: v.sku,
          title: v.title,
          avg_daily_sales: v.avgDailySales,
          available: v.available,
          days_left: daysLeft(v.available, v.avgDailySales),
          trend: priceTrend(v.purchasePrices, trendBandPct),
        }))
    }
    case "missed_asks": {
      const { mandate } = await getRestockSettings(c)
      const rows = await c
        .resolve<KiranaOpsModuleService>("kiranaOps")
        .listLostSales({ ts: { $gte: new Date(Date.now() - mandate.periodDays * DAY_MS) } })
      const shop = await loadShop(c)
      const by = new Map<string, number>()
      for (const r of rows) {
        const t = shop.find((v) => v.variant_id === r.variant_id)?.title ?? r.requested_text
        by.set(t, (by.get(t) ?? 0) + 1)
      }
      return { period_days: mandate.periodDays, total: rows.length, by_item: Object.fromEntries(by) }
    }
    case "start_restock": {
      const run = await startRun(c)
      x.started = run.id
      x.runId = run.id
      return { run_id: run.id, status: run.status, note: "Running in the background; ask run_status in a while." }
    }
    case "run_status": {
      const id = args.run_id || x.runId || (await latestRunId(c))
      if (!id) return { error: "No restock run yet." }
      const v = await runView(c, id)
      const extra = v as unknown as { alternatives?: unknown }
      return {
        run_id: v.run_id,
        status: v.status,
        summary: v.summary_text,
        decisions: v.result?.decisions,
        skipped: v.result?.skipped,
        totals: v.result?.totals,
        purchase_orders: v.purchase_orders.map((p) => ({ id: p.id, distributor_id: p.distributor_id, total: p.total, status: p.status, reject_reason: (p as { reject_reason?: string }).reject_reason })),
        alternatives: extra.alternatives,
        thread: v.thread,
        approval: v.status === "awaiting_approval" ? "Waiting; the owner approves with the Approve button on the card." : undefined,
      }
    }
    case "message_distributor": {
      const send = (a2a as { sendFollowUp?: (c: MedusaContainer, runId: string, distributorId: string, text: string) => Promise<unknown> }).sendFollowUp
      if (typeof send !== "function") return { error: fixture<ChatFixture>("merchant-agent.json").chat.messageUnavailable }
      const id = x.runId || (await latestRunId(c))
      if (!id) return { error: "No restock run yet." }
      // The model may pass the name ("Chennai Wholesale") instead of the id; match either.
      const want = (args.distributor_id ?? "").toLowerCase()
      const d = loadDistributors().find((x) => x.id === want || x.name.toLowerCase().startsWith(want) || want.startsWith(x.id.split("-")[0]))
      if (!d) return { error: `Unknown distributor "${args.distributor_id}". Known: ${loadDistributors().map((x) => x.id).join(", ")}` }
      const reply = await send(c, id, d.id, args.text ?? "")
      return { sent: true, distributor: d.name, reply: reply ?? "no answer yet" }
    }
    default:
      return { error: `unknown tool ${name}` }
  }
}

/** One chat turn. Throws if the model call fails (the route reports it; no canned answers). */
export async function chat(c: MedusaContainer, messages: ChatMessage[], runId?: string): Promise<{ reply: string; run_id?: string }> {
  const m = merchantFixture()
  const x: Ctx = { c, runId: runId || undefined }
  const convo: ModelMessage[] = [
    { role: "system", content: `${m.persona}\n${fixture<ChatFixture>("merchant-agent.json").chat.instructions}\nCurrent run id: ${x.runId ?? "none"}.` },
    ...messages.slice(-20),
  ]
  for (let step = 0; step < MAX_STEPS; step++) {
    const res = await fetch(`${process.env.SARVAM_BASE_URL || "https://api.sarvam.ai/v1"}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.SARVAM_API_KEY ?? ""}` },
      body: JSON.stringify({ model: process.env.SARVAM_LLM_MODEL || "sarvam-105b-conversations", temperature: 0, messages: convo, tools: TOOLS }),
      signal: AbortSignal.timeout(m.llmTimeoutSec * 1000),
    })
    if (!res.ok) throw new Error(`model call failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`)
    const msg = ((await res.json()) as { choices?: { message?: ModelMessage }[] }).choices?.[0]?.message
    if (!msg) throw new Error("model call failed: empty reply")
    if (!msg.tool_calls?.length) return { reply: (msg.content ?? "").trim(), run_id: x.started }
    convo.push({ role: "assistant", content: msg.content ?? null, tool_calls: msg.tool_calls })
    for (const t of msg.tool_calls) {
      let out: unknown
      try {
        out = await runTool(x, t.function.name, JSON.parse(t.function.arguments || "{}") as Record<string, string>)
      } catch (e) {
        out = { error: e instanceof Error ? e.message : String(e) }
      }
      convo.push({ role: "tool", tool_call_id: t.id, content: JSON.stringify(out) })
    }
  }
  throw new Error("model call failed: too many tool steps")
}
