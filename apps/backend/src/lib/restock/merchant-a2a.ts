import { randomUUID } from "node:crypto"
import type { AgentCard, Message, Part } from "@a2a-js/sdk" with { "resolution-mode": "import" }
import type { AgentExecutor, ExecutionEventBus, RequestContext } from "@a2a-js/sdk/server" with { "resolution-mode": "import" }
import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { storyline } from "../storyline"
import { audit } from "./audit"
import { askJson } from "./merchant-llm"
import { RunLog } from "./run-log"
import { json } from "./types"

/**
 * The merchant's own A2A agent (TRD 17): hosted by the backend at /a2a/merchant. Distributor agents send follow-ups
 * and quote changes here; they land in the run's thread (contextId = run id) and the merchant model replies.
 */

const sdk = () => import("@a2a-js/sdk")
const server = () => import("@a2a-js/sdk/server")

const textPart = (text: string): Part => ({ content: { $case: "text", value: text }, metadata: undefined, filename: "", mediaType: "text/plain" })

export async function merchantCard(baseUrl: string): Promise<AgentCard> {
  return {
    name: `${storyline.brand.storeName} (merchant agent)`,
    description: `Buying agent of ${storyline.brand.storeName}. Takes follow-ups and quote changes from distributors.`,
    supportedInterfaces: [{ url: `${baseUrl}/a2a/merchant/jsonrpc`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" }],
    provider: undefined,
    version: "1.0.0",
    capabilities: { streaming: false, pushNotifications: false, extensions: [] },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["application/json", "text/plain"],
    defaultOutputModes: ["application/json", "text/plain"],
    skills: [{ id: "message", name: "Message", description: "A follow-up or a quote change from a distributor.", tags: ["message"], examples: [], inputModes: ["application/json", "text/plain"], outputModes: ["text/plain"], securityRequirements: [] }],
    signatures: [],
  }
}

type Change = { sku: string; unit_price?: number; delivery_days?: number }
type Body = { skill?: string; distributor_id?: string; change?: Change }

/** Record the message, apply a lower price to a still-proposed PO, and answer with the merchant model. */
async function receive(c: MedusaContainer, runId: string, distributorId: string, text: string, change?: Change): Promise<string> {
  const k = c.resolve<KiranaOpsModuleService>("kiranaOps")
  const log = await RunLog.load(c, runId)
  log.say(distributorId, "distributor", text)
  await audit(c, "distributor", "message.received", runId, { distributor: distributorId, change: change ?? null, reason: text.slice(0, 200) })
  let note = ""
  if (change?.unit_price !== undefined) {
    const po = (await k.listPurchaseOrders({ run_id: runId, distributor_id: distributorId, status: "proposed" }))[0]
    const lines = (po?.lines ?? []) as unknown as { sku: string; qty: number; unit_price: number }[]
    const line = lines.find((l) => l.sku === change.sku)
    if (po && line && change.unit_price <= line.unit_price) {
      line.unit_price = change.unit_price
      await k.updatePurchaseOrders({ id: po.id, lines: json(lines), total: lines.reduce((n, l) => n + l.qty * l.unit_price, 0) })
      note = " The proposed order now uses the new price."
    } else if (po && line) note = " The price went up, so the owner has to review it before anything changes."
  }
  const recent = log.thread.filter((l) => l.distributor_id === distributorId).slice(-6)
  const orders = (await k.listPurchaseOrders({ run_id: runId, distributor_id: distributorId })).map((p) => `${p.status} ₹${Number(p.total)}`)
  const asked = await askJson<{ reply?: string }>(
    `Your distributor writes: "${text}".${note ? ` (${note.trim()})` : ""} Facts: your orders with this distributor in this run: ${orders.join(", ") || "none"}. Recent thread: ${JSON.stringify(recent.map((l) => `${l.from}: ${l.text}`))}.\nReply to this distributor in one or two short, polite sentences as the buyer. Acknowledge what they said and say you will tell the owner when a decision is needed. Do not give them instructions about other distributors, do not promise orders or prices, and do not invent facts. You cannot approve spending; the owner does. Reply {"reply": "..."}.`,
    "follow-up reply"
  )
  const reply = `${asked?.reply ?? "Noted, thanks. I will pass it to the owner."}${note}`
  log.say(distributorId, "merchant", reply)
  await log.idle()
  return reply
}

class MerchantExecutor implements AgentExecutor {
  constructor(private c: MedusaContainer) {}

  async execute(ctx: RequestContext, bus: ExecutionEventBus) {
    const { AgentEvent } = await server()
    const { Role, TaskState } = await sdk()
    const { taskId, contextId } = ctx
    const contents = ctx.userMessage.parts.map((p) => p.content)
    const body = (contents.find((x) => x?.$case === "data")?.value ?? {}) as Body
    const text = String(contents.find((x) => x?.$case === "text")?.value ?? "")
    const ts = () => new Date().toISOString()
    bus.publish(AgentEvent.task({ id: taskId, contextId, status: { state: TaskState.TASK_STATE_WORKING, message: undefined, timestamp: ts() }, artifacts: [], history: [ctx.userMessage], metadata: undefined }))
    let state = TaskState.TASK_STATE_COMPLETED
    let reply: string
    try {
      if (!body.distributor_id) throw new Error("distributor_id is required")
      reply = await receive(this.c, contextId, body.distributor_id, text, body.change)
    } catch (err) {
      console.error("[restock] merchant agent could not handle the message", err)
      state = TaskState.TASK_STATE_FAILED
      reply = `Sorry, that failed: ${err instanceof Error ? err.message : String(err)}`
    }
    const msg: Message = { messageId: randomUUID(), contextId, taskId, role: Role.ROLE_AGENT, parts: [textPart(reply)], metadata: undefined, extensions: [], referenceTaskIds: [] }
    bus.publish(AgentEvent.statusUpdate({ taskId, contextId, status: { state, message: msg, timestamp: ts() }, metadata: undefined }))
    bus.finished()
  }

  async cancelTask(taskId: string, bus: ExecutionEventBus) {
    const { AgentEvent } = await server()
    const { TaskState } = await sdk()
    bus.publish(AgentEvent.statusUpdate({ taskId, contextId: "", status: { state: TaskState.TASK_STATE_CANCELED, message: undefined, timestamp: new Date().toISOString() }, metadata: undefined }))
    bus.finished()
  }
}

export async function merchantRequestHandler(c: MedusaContainer, baseUrl: string) {
  const { DefaultRequestHandler, InMemoryTaskStore } = await server()
  return new DefaultRequestHandler(await merchantCard(baseUrl), new InMemoryTaskStore(), new MerchantExecutor(c))
}


/** Same shared key as every agent-to-agent call (prototype; web-bot-auth later). */
export const agentKeyOk = (header: string | string[] | undefined) => !!process.env.AGENT_FIRST_PARTY_KEY && header === process.env.AGENT_FIRST_PARTY_KEY

export const backendUrl = () => process.env.BACKEND_URL ?? "http://localhost:9000"
