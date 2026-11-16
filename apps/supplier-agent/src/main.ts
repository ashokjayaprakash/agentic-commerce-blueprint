import { randomUUID } from "node:crypto"
import {
  type AgentCard,
  type Message,
  type Part,
  Role,
  type Task,
  TaskState,
} from "@a2a-js/sdk"
import {
  type AgentExecutor,
  AgentEvent,
  DefaultRequestHandler,
  type ExecutionEventBus,
  InMemoryTaskStore,
  type RequestContext,
} from "@a2a-js/sdk/server"
import { UserBuilder, agentCardHandler, jsonRpcHandler } from "@a2a-js/sdk/server/express"
import express from "express"
import { DistributorAgent, type ConsoleTask, rupees } from "./agent.js"
import { type OrderLine, type QuoteItem, loadDistributor } from "./data.js"
import { type Change, tellMerchant } from "./merchant.js"

const id = process.env.DISTRIBUTOR
const port = Number(process.env.SUPPLIER_AGENT_PORT)
if (!id || !port) throw new Error("Set DISTRIBUTOR and SUPPLIER_AGENT_PORT (act run suppliers does)")
const agentKey = process.env.AGENT_FIRST_PARTY_KEY
if (!agentKey) throw new Error("AGENT_FIRST_PARTY_KEY is not set")

const agent = new DistributorAgent(loadDistributor(id))
const d = agent.d
const baseUrl = `http://localhost:${port}`

const textPart = (text: string): Part => ({ content: { $case: "text", value: text }, metadata: undefined, filename: "", mediaType: "text/plain" })
const dataPart = (value: unknown): Part => ({ content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "application/json" })
const message = (contextId: string, taskId: string, ...parts: Part[]): Message => ({
  messageId: randomUUID(),
  contextId,
  taskId,
  role: Role.ROLE_AGENT,
  parts,
  metadata: undefined,
  extensions: [],
  referenceTaskIds: [],
})

const skill = (sid: string, name: string, description: string) => ({
  id: sid,
  name,
  description,
  tags: [sid],
  examples: [],
  inputModes: ["application/json", "text/plain"],
  outputModes: ["application/json", "text/plain"],
  securityRequirements: [],
})

const card: AgentCard = {
  name: d.name,
  description: `${d.name} (${d.kind} distributor). ${d.terms}.`,
  supportedInterfaces: [{ url: `${baseUrl}/a2a/jsonrpc`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
  provider: undefined,
  version: "1.0.0",
  capabilities: { streaming: false, pushNotifications: false, extensions: [] },
  securitySchemes: {},
  securityRequirements: [],
  defaultInputModes: ["application/json", "text/plain"],
  defaultOutputModes: ["application/json", "text/plain"],
  skills: [
    skill("quote", "Quote", "Prices, delivery days and terms for a list of items."),
    skill("counter", "Counter", "Answer a counter-offer on one item."),
    skill("order", "Order", "Confirm a purchase order (the owner may approve or reject it first)."),
    skill("message", "Message", "A follow-up question or note from the buyer."),
  ],
  signatures: [],
}

const ts = () => new Date().toISOString()
const status = (taskId: string, contextId: string, state: TaskState, msg?: Message) =>
  AgentEvent.statusUpdate({ taskId, contextId, status: { state, message: msg, timestamp: ts() }, metadata: undefined })

type Body = { skill?: string } & Record<string, unknown>

const offerLine = (o: { sku: string; unit_price: number; delivery_days: number; scheme?: string }) =>
  `${o.sku} ${rupees(o.unit_price)}, ${o.delivery_days} day(s)${o.scheme ? `, ${o.scheme}` : ""}`

const store = new InMemoryTaskStore()

class Executor implements AgentExecutor {
  async execute(ctx: RequestContext, bus: ExecutionEventBus) {
    const { taskId, contextId } = ctx
    const parts = ctx.userMessage.parts
    const body = (parts.map((p) => p.content).find((c) => c?.$case === "data")?.value ?? {}) as Body
    const line = parts.map((p) => p.content).find((c) => c?.$case === "text")?.value
    if (typeof line === "string") agent.say(contextId, "merchant", line)
    const task: Task = {
      id: taskId,
      contextId,
      status: { state: TaskState.TASK_STATE_WORKING, message: undefined, timestamp: ts() },
      artifacts: [],
      history: [ctx.userMessage],
      metadata: undefined,
    }
    bus.publish(AgentEvent.task(task))
    let interrupted = false
    const finish = async (result: unknown, text: string, state = TaskState.TASK_STATE_COMPLETED) => {
      agent.say(contextId, "distributor", text)
      const artifact = { artifactId: randomUUID(), name: body.skill ?? "result", description: "", parts: [dataPart(result)], metadata: undefined, extensions: [] }
      const msg = message(contextId, taskId, textPart(text), dataPart(result))
      bus.publish(AgentEvent.artifactUpdate({ taskId, contextId, artifact, append: false, lastChunk: true, metadata: undefined }))
      bus.publish(status(taskId, contextId, state, msg))
      bus.finished()
      // After input-required the request handler stopped listening, so the finished task is written to the store directly.
      if (interrupted) {
        await store.save({ ...task, status: { state, message: msg, timestamp: ts() }, artifacts: [artifact], history: [ctx.userMessage, msg] }, ctx.context)
      }
    }
    try {
      if (body.skill === "quote") {
        const items = (body.items ?? []) as QuoteItem[]
        const { offers, upsell } = await agent.draft(items)
        agent.tasks.push({ id: taskId, context_id: contextId, skill: "quote", state: "done", items, draft: offers, received_at: ts() })
        agent.quotes.set(contextId, offers)
        await finish({ offers, upsell }, offers.length ? `Quote: ${offers.map((o) => offerLine({ ...o, sku: items.find((i) => i.sku === o.sku)?.title ?? o.sku })).join("; ")}. ${d.terms}.` : "Sorry, none of those items are in stock.")
      } else if (body.skill === "counter") {
        const r = await agent.counter(String(body.sku), Number(body.price), Number(body.delivery_days), Number(body.round ?? 1))
        const name = String(body.title ?? body.sku)
        await finish(r, r.status === "accepted" ? `Accepted ${name} at ${rupees(r.unit_price)}.` : `Best I can do on ${name} is ${rupees(r.unit_price)}.`)
      } else if (body.skill === "order") {
        const po = { po_id: String(body.po_id), lines: (body.lines ?? []) as OrderLine[], total: Number(body.total), delivery_date: String(body.delivery_date) }
        if (d.poNeedsApproval) {
          const ct: ConsoleTask = { id: taskId, context_id: contextId, skill: "order", state: "waiting_approval", items: [], draft: [], po, received_at: ts() }
          agent.tasks.push(ct)
          const note = `Purchase order ${po.po_id} for ${rupees(po.total)} is waiting for ${d.name} to approve or reject it.`
          agent.say(contextId, "distributor", note)
          bus.publish(status(taskId, contextId, TaskState.TASK_STATE_INPUT_REQUIRED, message(contextId, taskId, textPart(note), dataPart({ po_id: po.po_id }))))
          interrupted = true
          const verdict = await agent.waitForPo(ct)
          if (!verdict.approve) {
            const reason = verdict.reason || "no reason given"
            await finish({ status: "rejected", reason }, `${d.name} rejected the order: ${reason}.`, TaskState.TASK_STATE_REJECTED)
            return
          }
        }
        const r = agent.placeOrder(contextId, po.po_id, po.lines, po.total, po.delivery_date)
        await finish(r, r.status === "confirmed" ? `Order ${r.order_ref} confirmed, ${rupees(po.total)}.` : `Cannot confirm: ${r.reason}.`, r.status === "confirmed" ? TaskState.TASK_STATE_COMPLETED : TaskState.TASK_STATE_REJECTED)
      } else if (body.skill === "message") {
        const reply = await agent.answerMerchant(String(line ?? ""))
        await finish({ reply }, reply)
      } else {
        await finish({ error: "unknown skill" }, "I can quote, counter, take an order or answer a message.", TaskState.TASK_STATE_REJECTED)
      }
    } catch (err) {
      console.error(`[${id}] ${body.skill} failed`, err)
      await finish({ error: String(err) }, `Sorry, that failed: ${err instanceof Error ? err.message : String(err)}`, TaskState.TASK_STATE_FAILED)
    }
  }

  async cancelTask(taskId: string, bus: ExecutionEventBus) {
    bus.publish(status(taskId, "", TaskState.TASK_STATE_CANCELED))
    bus.finished()
  }
}

const handler = new DefaultRequestHandler(card, store, new Executor())
const app = express()
app.use("/.well-known/agent-card.json", agentCardHandler({ agentCardProvider: handler }))
app.use((req, res, next) => {
  if (req.header("x-agent-key") === agentKey) next()
  else res.status(401).json({ type: "unauthorized" })
})
app.use("/a2a/jsonrpc", jsonRpcHandler({ requestHandler: handler, userBuilder: UserBuilder.noAuthentication }))

// Console API (the distributor's chat page): the current run only; talk to the own agent or to the merchant; decide orders; reset.
app.get("/console", (_req, res) => {
  const ctx = agent.currentContext()
  const mine = <T extends { context_id: string }>(rows: T[]) => rows.filter((r) => r.context_id === ctx)
  res.json({
    distributor: { id: d.id, name: d.name, kind: d.kind, terms: d.terms, poNeedsApproval: d.poNeedsApproval },
    context_id: ctx ?? null,
    tasks: mine(agent.tasks).filter((t) => t.skill === "order"),
    thread: mine(agent.thread),
    orders: mine(agent.orders),
  })
})
app.post("/console/orders/:id/decision", express.json(), (req, res) => {
  const approve = req.body?.approve === true
  const reason = typeof req.body?.reason === "string" ? req.body.reason.trim() : undefined
  const t = agent.tasks.find((x) => x.id === req.params.id)
  if (!approve && !reason) {
    res.status(400).json({ type: "reason_required" })
    return
  }
  if (t && agent.decideOrder(t.id, approve, reason)) {
    if (approve) agent.say(t.context_id, "distributor", `${d.name} approved the order.`)
    res.json({ decided: true })
  } else res.status(404).json({ type: "not_waiting" })
})
// { text, to: "agent" | "merchant" }: "agent" runs the model with tools (changes go to the merchant over A2A); "merchant" is a direct A2A message.
app.post("/console/chat", express.json(), async (req, res) => {
  const text = typeof req.body?.text === "string" ? req.body.text.trim() : ""
  const ctx = agent.currentContext()
  if (!text) {
    res.status(400).json({ type: "text_required" })
    return
  }
  if (!ctx) {
    res.status(409).json({ type: "no_run", message: "No restock run yet." })
    return
  }
  if (req.body?.to === "merchant") {
    agent.say(ctx, "distributor", text)
    const reply = await tellMerchant(ctx, d.id, text)
    agent.say(ctx, "merchant", reply ?? "Murugan Stores did not answer.")
  } else {
    agent.say(ctx, "you", text)
    const r = await agent.converse(text)
    agent.say(ctx, "agent", r.reply)
    if (r.applied) {
      const change: Change = { sku: r.applied.sku, unit_price: r.applied.unit_price, delivery_days: r.applied.delivery_days }
      const note = `Update to the quote: ${r.reply}`
      agent.say(ctx, "distributor", note)
      const reply = await tellMerchant(ctx, d.id, note, change)
      agent.say(ctx, "merchant", reply ?? "Murugan Stores did not answer.")
    }
  }
  res.json({ ok: true })
})
app.post("/console/reset", (_req, res) => {
  agent.reset()
  res.json({ reset: true })
})

app.listen(port, () => console.log(`[${id}] A2A agent on ${baseUrl}`))
