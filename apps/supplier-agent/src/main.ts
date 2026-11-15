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
    skill("order", "Order", "Confirm a purchase order."),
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
        const ct: ConsoleTask = { id: taskId, context_id: contextId, skill: "quote", state: "done", items, draft: offers, received_at: ts() }
        agent.tasks.push(ct)
        let sent = offers
        if (d.approval.requiresApproval) {
          const note = `Drafted a quote for ${offers.length} item(s); waiting for ${d.name} to approve it.`
          agent.say(contextId, "distributor", note)
          bus.publish(
            status(taskId, contextId, TaskState.TASK_STATE_INPUT_REQUIRED, message(contextId, taskId, textPart(note), dataPart({ draft: offers, approval_timeout_sec: d.approval.approvalTimeoutSec })))
          )
          interrupted = true
          sent = await agent.waitForApproval(ct)
        }
        ct.state = ct.state === "waiting_approval" ? "done" : ct.state
        await finish({ offers: sent, upsell }, sent.length ? `Quote: ${sent.map(offerLine).join("; ")}. ${d.terms}.` : "Sorry, none of those items are in stock.")
      } else if (body.skill === "counter") {
        const r = await agent.counter(String(body.sku), Number(body.price), Number(body.delivery_days), Number(body.round ?? 1))
        await finish(r, r.status === "accepted" ? `Accepted ${body.sku} at ${rupees(r.unit_price)}.` : `Best I can do on ${body.sku} is ${rupees(r.unit_price)}.`)
      } else if (body.skill === "order") {
        const r = agent.placeOrder(contextId, String(body.po_id), (body.lines ?? []) as OrderLine[], Number(body.total), String(body.delivery_date))
        await finish(r, r.status === "confirmed" ? `Order ${r.order_ref} confirmed, ${rupees(Number(body.total))}.` : `Cannot confirm: ${r.reason}.`, r.status === "confirmed" ? TaskState.TASK_STATE_COMPLETED : TaskState.TASK_STATE_REJECTED)
      } else {
        await finish({ error: "unknown skill" }, "I can quote, counter or take an order.", TaskState.TASK_STATE_REJECTED)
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

// Console API (the distributor's phone page): tasks, thread, orders; approve or edit a drafted quote; reset.
app.get("/console", (_req, res) => {
  res.json({
    distributor: { id: d.id, name: d.name, kind: d.kind, terms: d.terms, approval: d.approval },
    tasks: agent.tasks,
    thread: agent.thread,
    orders: agent.orders,
  })
})
app.post("/console/tasks/:id/approve", express.json(), (req, res) => {
  const edits = Array.isArray(req.body?.offers) ? req.body.offers : undefined
  if (agent.approve(req.params.id, edits)) {
    const t = agent.tasks.find((x) => x.id === req.params.id)
    if (t) agent.say(t.context_id, "distributor", `${d.name} approved the quote.`)
    res.json({ approved: true })
  } else res.status(404).json({ type: "not_waiting" })
})
app.post("/console/reset", (_req, res) => {
  agent.reset()
  res.json({ reset: true })
})

app.listen(port, () => console.log(`[${id}] A2A agent on ${baseUrl}`))
