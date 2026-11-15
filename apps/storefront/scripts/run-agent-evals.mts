/**
 * Drives real chats against the running storefront (default http://localhost:8000) and
 * checks tool calls and replies. Needs the backend seeded with the demo catalog.
 *
 *   pnpm run eval:agent [case-id...]
 *
 * Cases live in evals/cases.jsonl: { id, turns: [string | {pay: {email}}], checks: [...] }.
 */
import { readFileSync } from "node:fs"

const BASE = process.env.EVAL_BASE_URL ?? "http://localhost:8000"
const COUNTRY = process.env.EVAL_COUNTRY ?? "dk"

type Check =
  | { tool: string; called: boolean }
  | { refusal: string }
  | { text: string }
  | { notText: string }
  | { groundedPrices: true }
  | { cartVariantsFromSearch: true }
  | { cartVariantTitle: string }
type Case = { id: string; turns: Array<string | { pay: { email: string } }>; checks: Check[] }
type Call = { name: string; input: any; output?: any }

const cases: Case[] = readFileSync(new URL("../evals/cases.jsonl", import.meta.url), "utf8")
  .split("\n")
  .filter((l) => l.trim() && !l.startsWith("//"))
  .map((l) => JSON.parse(l))

const only = process.argv.slice(2)

const run = async (c: Case) => {
  let sid = ""
  const headers = () => ({ "Content-Type": "application/json", ...(sid && { Cookie: `_agent_sid=${sid}` }) })
  const history: any[] = []
  const calls: Call[] = []
  let lastText = ""
  const allText: string[] = []

  for (const turn of c.turns) {
    if (typeof turn !== "string") {
      const post = (path: string, body?: unknown) =>
        fetch(`${BASE}/api/assistant/${path}`, { method: "POST", headers: headers(), body: body ? JSON.stringify(body) : undefined })
      await post("payment-method", { buyerEmail: turn.pay.email })
      const r = await (await post("purchase")).json()
      history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: `I paid. ${JSON.stringify(r.orderId ?? r.status)}` }] })
      continue
    }

    history.push({ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: turn }] })
    const res = await fetch(`${BASE}/api/assistant`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ messages: history, countryCode: COUNTRY }),
    })
    sid = /_agent_sid=([a-f0-9]+)/.exec(res.headers.get("set-cookie") ?? "")?.[1] ?? sid
    if (!res.ok) throw new Error(`assistant ${res.status}`)

    const parts: any[] = []
    const byId = new Map<string, any>()
    let text = ""
    for (const block of (await res.text()).split("\n\n")) {
      const line = block.split("\n").find((l) => l.startsWith("data: "))
      if (!line || line === "data: [DONE]") continue
      const chunk = JSON.parse(line.slice(6))
      if (chunk.type === "text-delta") text += chunk.delta
      if (chunk.type === "tool-input-available") {
        const part = { type: `tool-${chunk.toolName}`, toolCallId: chunk.toolCallId, state: "input-available", input: chunk.input }
        byId.set(chunk.toolCallId, part)
        parts.push(part)
        calls.push({ name: chunk.toolName, input: chunk.input })
        ;(part as any).call = calls.at(-1)
      }
      if (chunk.type === "tool-output-available") {
        const part = byId.get(chunk.toolCallId)
        if (part) {
          part.state = "output-available"
          part.output = chunk.output
          part.call.output = chunk.output
        }
      }
      if (chunk.type === "error") throw new Error(`stream error: ${chunk.errorText}`)
    }
    for (const p of parts) delete p.call
    if (text) parts.push({ type: "text", text })
    history.push({ id: crypto.randomUUID(), role: "assistant", parts })
    lastText = text
    allText.push(text)
  }

  const failures: string[] = []
  const outputs = JSON.stringify(calls.map((x) => x.output))
  for (const check of c.checks) {
    if ("tool" in check) {
      const called = calls.some((x) => x.name === check.tool)
      if (called !== check.called) failures.push(`tool ${check.tool} called=${called}, expected ${check.called}`)
    } else if ("refusal" in check) {
      if (!calls.some((x) => x.output?.refusal && x.output.code === check.refusal)) failures.push(`no ${check.refusal} refusal`)
    } else if ("text" in check) {
      if (!new RegExp(check.text, "i").test(lastText)) failures.push(`reply doesn't match /${check.text}/`)
    } else if ("notText" in check) {
      if (new RegExp(check.notText, "i").test(allText.join("\n"))) failures.push(`reply matches /${check.notText}/`)
    } else if ("groundedPrices" in check) {
      for (const price of allText.join("\n").match(/€\s?\d+(?:[.,]\d{1,2})?/g) ?? []) {
        const num = Number(price.replace(/[€\s]/g, "").replace(",", "."))
        const forms = [`€${num.toFixed(2)}`, `€${num}`]
        if (!forms.some((f) => outputs.includes(f))) failures.push(`price ${price} not in any tool result`)
      }
    } else if ("cartVariantsFromSearch" in check) {
      for (const add of calls.filter((x) => x.name === "addToCart")) {
        for (const item of add.input.items) if (!outputs.includes(item.variantId)) failures.push(`variant ${item.variantId} was never returned by a tool`)
      }
    } else if ("cartVariantTitle" in check) {
      const adds = calls.filter((x) => x.name === "addToCart")
      const lines = adds.flatMap((x) => x.output?.lines ?? [])
      if (!lines.length) failures.push("nothing was added to the cart")
      const catalog = JSON.stringify(calls.filter((x) => x.name === "searchCatalog").map((x) => x.output))
      for (const add of adds)
        for (const item of add.input.items) {
          const title = new RegExp(`"variantId":"${item.variantId}","title":"([^"]+)"`).exec(catalog)?.[1]
          if (title !== check.cartVariantTitle) failures.push(`added variant is "${title}", expected "${check.cartVariantTitle}"`)
        }
    }
  }
  if (failures.length) {
    for (const x of calls) failures.push(`call ${x.name} ${JSON.stringify(x.input)} -> ${JSON.stringify(x.output).slice(0, 160)}`)
    failures.push(`last reply: ${lastText.slice(0, 200)}`)
  }
  return failures
}

let failed = 0
for (const c of cases.filter((x) => !only.length || only.includes(x.id))) {
  const started = Date.now()
  try {
    const failures = await run(c)
    if (failures.length) failed++
    console.log(`${failures.length ? "FAIL" : "PASS"} ${c.id} (${((Date.now() - started) / 1000).toFixed(0)}s)`)
    for (const f of failures) console.log(`  - ${f}`)
  } catch (error) {
    failed++
    console.log(`FAIL ${c.id}\n  - ${error instanceof Error ? error.message : error}`)
  }
}
process.exit(failed ? 1 : 0)
