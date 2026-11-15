import { randomUUID } from "node:crypto"
import { Role } from "@a2a-js/sdk"
import { type Client, ClientFactory, ClientFactoryOptions, DefaultAgentCardResolver, JsonRpcTransportFactory } from "@a2a-js/sdk/client"

/** A2A client to the merchant agent hosted by the backend (`BACKEND_URL`, set by `act run`). Same `x-agent-key` as everywhere. */
const agentFetch: typeof fetch = (url, init) =>
  fetch(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-agent-key": process.env.AGENT_FIRST_PARTY_KEY ?? "" } })

let client: Promise<Client> | undefined
const merchant = () =>
  (client ??= (() => {
    const base = process.env.BACKEND_URL
    if (!base) throw new Error("BACKEND_URL is not set (act run sets it)")
    const factory = new ClientFactory(
      ClientFactoryOptions.createFrom(ClientFactoryOptions.default, { transports: [new JsonRpcTransportFactory({ fetchImpl: agentFetch })], cardResolver: new DefaultAgentCardResolver({ fetchImpl: agentFetch }) })
    )
    return factory.createFromUrl(base, "/a2a/merchant/card")
  })())

export type Change = { sku: string; unit_price?: number; delivery_days?: number }

/** Send a text (and an optional change to the current quote) to the merchant in the run's context. Returns the merchant's reply. */
export async function tellMerchant(contextId: string, distributorId: string, text: string, change?: Change): Promise<string | undefined> {
  try {
    const res = await (await merchant()).sendMessage(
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
            { content: { $case: "data", value: { skill: "message", distributor_id: distributorId, change } }, metadata: undefined, filename: "", mediaType: "application/json" },
            { content: { $case: "text", value: text }, metadata: undefined, filename: "", mediaType: "text/plain" },
          ],
        },
      },
      { signal: AbortSignal.timeout(60_000) }
    )
    if (!("status" in res)) return undefined
    for (const p of res.status?.message?.parts ?? []) if (p.content?.$case === "text") return p.content.value
    return undefined
  } catch (err) {
    client = undefined
    console.warn(`[${distributorId}] could not reach the merchant agent: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}
