import { fixture, type MerchantAgentFixture } from "./fixtures"

/** The merchant agent's language model (OpenAI-compatible, Sarvam; same env names as the voice worker). */
export const merchantFixture = (): MerchantAgentFixture => fixture<MerchantAgentFixture>("merchant-agent.json")

/** One JSON answer from the model. Returns undefined (and logs) on any failure so the caller falls back to its rule. */
export async function askJson<T>(user: string, label: string): Promise<T | undefined> {
  const m = merchantFixture()
  try {
    const res = await fetch(`${process.env.SARVAM_BASE_URL || "https://api.sarvam.ai/v1"}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${process.env.SARVAM_API_KEY ?? ""}` },
      body: JSON.stringify({
        model: process.env.SARVAM_LLM_MODEL || "sarvam-105b-conversations",
        temperature: 0,
        messages: [
          { role: "system", content: `${m.persona}\nReply with one JSON object only, no other text.` },
          { role: "user", content: user },
        ],
      }),
      signal: AbortSignal.timeout(m.llmTimeoutSec * 1000),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const text = ((await res.json()) as { choices?: { message?: { content?: string } }[] }).choices?.[0]?.message?.content ?? ""
    const a = text.indexOf("{")
    const b = text.lastIndexOf("}")
    if (a < 0 || b < a) throw new Error(`no JSON in reply: ${text.slice(0, 120)}`)
    return JSON.parse(text.slice(a, b + 1)) as T
  } catch (err) {
    console.warn(`[restock] ${label}: model call failed, using the rule: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}
