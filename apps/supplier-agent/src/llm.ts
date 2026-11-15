import OpenAI from "openai"

// OpenAI-compatible chat API (Sarvam by default). Env names are shared with the voice worker.
const client = new OpenAI({
  apiKey: process.env.SARVAM_API_KEY || "missing",
  baseURL: process.env.SARVAM_BASE_URL || "https://api.sarvam.ai/v1",
})
const model = process.env.SARVAM_LLM_MODEL || "sarvam-105b-conversations"

/** Ask the language model for one JSON object. Returns undefined (and logs why) on any failure, so callers fall back to data. */
export async function askJson<T>(system: string, user: string, timeoutSec: number, label: string): Promise<T | undefined> {
  try {
    const res = await client.chat.completions.create(
      {
        model,
        temperature: 0,
        messages: [
          { role: "system", content: `${system}\nReply with one JSON object only, no other text.` },
          { role: "user", content: user },
        ],
      },
      { timeout: timeoutSec * 1000 }
    )
    const text = res.choices[0]?.message?.content ?? ""
    const a = text.indexOf("{")
    const b = text.lastIndexOf("}")
    if (a < 0 || b < a) throw new Error(`no JSON in reply: ${text.slice(0, 120)}`)
    return JSON.parse(text.slice(a, b + 1)) as T
  } catch (err) {
    console.warn(`[llm] ${label} failed, using the distributor's data: ${err instanceof Error ? err.message : String(err)}`)
    return undefined
  }
}
