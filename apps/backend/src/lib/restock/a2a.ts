import { randomUUID } from "node:crypto"
import type { Task } from "@a2a-js/sdk" with { "resolution-mode": "import" }
import type { Client, ClientFactory } from "@a2a-js/sdk/client" with { "resolution-mode": "import" }
import type { MedusaContainer } from "@medusajs/framework/types"
import { RunLog } from "./run-log"

/**
 * A2A client side of the restock engine (TRD 16.3): discover the distributor agents and talk to them.
 * The SDK is ESM with a CJS build; it is loaded with `import()` so the backend's CommonJS build type-checks.
 */

const agentFetch: typeof fetch = (url, init) =>
  fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-agent-key": process.env.AGENT_FIRST_PARTY_KEY ?? "" } })

const sdk = () => import("@a2a-js/sdk")

let factoryPromise: Promise<ClientFactory> | undefined
const factory = () =>
  (factoryPromise ??= import("@a2a-js/sdk/client").then(
    (m) =>
      new m.ClientFactory(
        m.ClientFactoryOptions.createFrom(m.ClientFactoryOptions.default, {
          transports: [new m.JsonRpcTransportFactory({ fetchImpl: agentFetch })],
          cardResolver: new m.DefaultAgentCardResolver({ fetchImpl: agentFetch }),
        })
      )
  ))

export type TaskKind = "input-required" | "completed" | "working" | "other"

/** The task's state by name (the SDK's state enum is numeric). */
export async function taskKind(task: Task): Promise<TaskKind> {
  const { TaskState } = await sdk()
  const s = task.status?.state
  return s === TaskState.TASK_STATE_INPUT_REQUIRED ? "input-required" : s === TaskState.TASK_STATE_COMPLETED ? "completed" : s === TaskState.TASK_STATE_WORKING ? "working" : "other"
}

/** `SUPPLIER_AGENT_URLS` = "id=url,id=url" (set by `act run`). */
export function supplierUrls(): Record<string, string> {
  return Object.fromEntries(
    (process.env.SUPPLIER_AGENT_URLS ?? "")
      .split(",")
      .map((p) => p.split("="))
      .filter((p): p is [string, string] => p.length === 2 && !!p[0] && !!p[1])
  )
}

export type Agent = { id: string; url: string; name: string; client: Client }

/** Read the agent card of one distributor and open a client. Throws when the agent is down. */
export async function connect(id: string): Promise<Agent> {
  const url = supplierUrls()[id]
  if (!url) throw new Error(`No agent URL for ${id} in SUPPLIER_AGENT_URLS`)
  const client = await (await factory()).createFromUrl(url)
  const card = await client.getAgentCard()
  return { id, url, name: card.name, client }
}

/** The DataPart body of a task result: the artifact first, else the status message. */
export function resultData<T>(task: Task): T | undefined {
  const parts = [...task.artifacts.flatMap((a) => a.parts), ...(task.status?.message?.parts ?? [])]
  for (const p of parts) if (p.content?.$case === "data") return p.content.value as T
  return undefined
}

/** The TextPart line of the task's status message (what the distributor said). */
export function resultText(task: Task): string | undefined {
  for (const p of task.status?.message?.parts ?? []) if (p.content?.$case === "text") return p.content.value
  return undefined
}

/** Send one message (a DataPart body plus a readable TextPart); `contextId` is the run id. Returns the task. */
export async function send(agent: Agent, contextId: string, body: { skill: string } & Record<string, unknown>, text: string, timeoutSec: number): Promise<Task> {
  const { Role } = await sdk()
  const res = await agent.client.sendMessage(
    {
      tenant: "",
      configuration: undefined,
      metadata: undefined,
      message: {
        messageId: randomUUID(),
        contextId,
        taskId: "",
        role: Role.ROLE_USER,
        extensions: [],
        referenceTaskIds: [],
        metadata: undefined,
        parts: [
          { content: { $case: "data", value: body }, metadata: undefined, filename: "", mediaType: "application/json" },
          { content: { $case: "text", value: text }, metadata: undefined, filename: "", mediaType: "text/plain" },
        ],
      },
    },
    { signal: AbortSignal.timeout(timeoutSec * 1000) }
  )
  if (!("status" in res)) throw new Error(`${agent.id} answered with a message, not a task`)
  return res
}

/**
 * A follow-up from the merchant to one distributor's agent, in the run's context (the run id). Both lines go into the
 * run's thread; returns the distributor's reply text (undefined when the agent did not answer).
 */
export async function sendFollowUp(c: MedusaContainer, runId: string, distributorId: string, text: string): Promise<string | void> {
  const log = await RunLog.load(c, runId)
  log.say(distributorId, "merchant", text)
  let reply: string | undefined
  try {
    const agent = await connect(distributorId)
    reply = resultText(await send(agent, runId, { skill: "message" }, text, 60))
  } catch (err) {
    console.warn(`[restock] follow-up to ${distributorId} failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  log.say(distributorId, "distributor", reply ?? "No answer from the distributor's agent.")
  await log.idle()
  return reply
}

/** Reset every distributor agent's console state (demo reset). Failures are logged, not thrown. */
export async function resetAgents() {
  await Promise.all(
    Object.entries(supplierUrls()).map(async ([id, url]) => {
      try {
        await agentFetch(`${url}/console/reset`, { method: "POST" })
      } catch (err) {
        console.warn(`[restock] could not reset ${id}: ${err instanceof Error ? err.message : String(err)}`)
      }
    })
  )
}
