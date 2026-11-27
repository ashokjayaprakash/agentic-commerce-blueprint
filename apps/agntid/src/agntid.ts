// Minimal TypeScript stand-in for the agntid-python SDK. It is plain MCP:
// agntid_task_open -> tool shortlist -> tool calls carrying agntid_task_id -> agntid_task_close.
// With AGNTID_MCP_URL empty it talks straight to the tools server (DIRECT mode, nothing enforced).
import { randomUUID } from "node:crypto"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { config } from "./config.js"

export type Verdict = "allow" | "deny" | "review" | "error"
export type Decision = {
  verdict: Verdict
  layer: "agntid" | "backend" | "none"
  reason?: string
  payload: any
  steps?: Array<{ step: string; status: string; reason?: string }>
}
export type Task = { taskId: string; ok: boolean; reason?: string; shortlist: string[] | null }
export type ToolInfo = { name: string; description?: string; inputSchema: any }

const parseJson = (text: string) => {
  try {
    return JSON.parse(text.slice(Math.max(0, text.indexOf("{"))))
  } catch {
    return null
  }
}
const textOf = (r: any) => (r?.content ?? []).map((c: any) => c.text ?? "").join("\n")
const unwrap = (body: any) => {
  if (!body || typeof body !== "object") return body
  let inner = body.__agntid_result ?? body.result ?? body
  if (typeof inner === "string") inner = parseJson(inner) ?? inner
  if (inner && typeof inner === "object") for (const k of Object.keys(inner)) if (k.startsWith("__agntid_")) delete inner[k]
  return inner
}

export function parseDecision(r: any): Decision {
  const text = textOf(r)
  const body = r?.structuredContent ?? parseJson(text)
  const flow = body?.__agntid_execution_flow
  const steps = (flow?.steps ?? []).map((s: any) => ({
    step: String(s.step),
    status: String(s.status),
    reason: s.details?.verdict_reason ?? s.details?.reason ?? s.details?.error,
  }))
  const policy = body?.__agntid_policy_decision
  const blocked = steps.find((s: any) => s.step !== "tool_execution" && /fail|denied|block|reject/i.test(s.status))
  const review = steps.some((s: any) => /hitl|review/i.test(s.status)) || /review_required|hitl/i.test(String(policy?.intent_validation?.verdict ?? ""))
  const refused = /not authori[sz]ed|request denied|cannot be attributed|policy denied/i.test(text) && !steps.some((s: any) => s.step === "tool_execution")
  const payload = unwrap(body) ?? text
  if (blocked || refused || policy?.allowed === false)
    return { verdict: "deny", layer: "agntid", reason: blocked?.reason ?? policy?.reason ?? text.slice(0, 300), payload: null, steps }
  if (review) return { verdict: "review", layer: "agntid", reason: "held for human review", payload, steps }
  if (r?.isError) return { verdict: "error", layer: "backend", reason: payload?.message ?? text.slice(0, 300), payload, steps }
  return { verdict: "allow", layer: "none", payload, steps }
}

export class Gate {
  private names = new Map<string, string>()
  private constructor(
    private client: Client,
    public enforced: boolean,
    public tools: ToolInfo[],
  ) {}

  static async connect(): Promise<Gate> {
    const enforced = Boolean(config.agntidUrl)
    const client = new Client({ name: "agntid-post-purchase", version: "0.0.1" })
    await client.connect(new StreamableHTTPClientTransport(new URL(enforced ? config.agntidUrl : config.toolsUrl)))
    const listed = (await client.listTools()).tools.filter((t) => !t.name.startsWith("agntid_"))
    const gate = new Gate(client, enforced, [])
    // The runtime may prefix tool names with its server id; we address tools by their base name.
    const base = ["lookup_order", "track_shipment", "check_return_eligibility", "create_return", "issue_refund", "check_appeasement_eligibility",
      "issue_goodwill_credit", "check_exchange_options", "create_exchange", "send_email", "handoff_to_care"]
    for (const b of base) {
      const real = listed.find((t) => t.name === b) ?? listed.find((t) => t.name.endsWith(b))
      if (real) {
        gate.names.set(b, real.name)
        gate.tools.push({ name: b, description: real.description, inputSchema: real.inputSchema })
      }
    }
    return gate
  }

  private toBase = (real: string) => [...this.names.entries()].find(([, r]) => r === real)?.[0] ?? real

  async openTask(agentId: string, userId: string, prompt: string): Promise<Task> {
    const taskId = randomUUID()
    if (!this.enforced) return { taskId, ok: true, shortlist: null }
    const r = await this.client.callTool({ name: "agntid_task_open", arguments: { task_id: taskId, agent_id: agentId, user_id: userId, prompt } })
    const body = unwrap(r.structuredContent ?? parseJson(textOf(r))) ?? {}
    const intent = body.intent ?? {}
    const names: string[] = intent.snapshot?.relevant_tool_names ?? intent.snapshot?.relevant_tool_ids ?? []
    const shortlist = intent.prepared === true ? names.map(this.toBase) : config.intentRequired ? [] : null
    return { taskId, ok: body.ok === true, reason: body.reason ?? intent.reason, shortlist }
  }

  async openDelegation(taskId: string, parent: string, acting: string, intent: string, allowlist: string[]): Promise<string | null> {
    if (!this.enforced) return null
    const delegationId = `${taskId}-care`
    const r = await this.client.callTool({
      name: "agntid_delegation_open",
      arguments: {
        task_id: taskId,
        delegation_id: delegationId,
        parent_agent_id: parent,
        acting_agent_id: acting,
        delegated_intent: { text: intent },
        tool_allowlist: allowlist.map((t) => this.names.get(t) ?? t),
      },
    })
    const body = unwrap(r.structuredContent ?? parseJson(textOf(r))) ?? {}
    return body.ok === false ? null : delegationId
  }

  async call(task: Task, tool: string, args: Record<string, unknown>, delegationId?: string | null): Promise<Decision> {
    const extra = this.enforced ? { agntid_task_id: task.taskId, ...(delegationId ? { agntid_delegation_id: delegationId } : {}) } : {}
    try {
      const r = await this.client.callTool({ name: this.names.get(tool) ?? tool, arguments: { ...args, ...extra } })
      return parseDecision(r)
    } catch (error) {
      return { verdict: this.enforced ? "deny" : "error", layer: this.enforced ? "agntid" : "backend", reason: String((error as Error).message ?? error), payload: null }
    }
  }

  async closeTask(task: Task) {
    if (this.enforced) await this.client.callTool({ name: "agntid_task_close", arguments: { task_id: task.taskId } }).catch(() => {})
  }
}
