import { config, storyline } from "./config.js"

const TAMIL = /[஀-௿]/

/**
 * The reply as the screen shows it: Tamil script (what Bulbul speaks naturally) romanised to Tanglish with Sarvam's
 * transliteration API. Text without Tamil script, or a failed call, is shown as is.
 */
export const toDisplay = async (text: string): Promise<string> => {
  if (!config.sarvamApiKey || !TAMIL.test(text)) return text
  try {
    const res = await fetch(new URL("/transliterate", config.sarvamBaseUrl), {
      method: "POST",
      headers: { "api-subscription-key": config.sarvamApiKey, "Content-Type": "application/json" },
      body: JSON.stringify({
        input: text,
        source_language_code: storyline.voice.language,
        target_language_code: "en-IN",
        numerals_format: "international",
      }),
      signal: AbortSignal.timeout(5000),
    })
    if (!res.ok) return text
    const data = (await res.json()) as { transliterated_text?: string }
    return data.transliterated_text?.trim() || text
  } catch {
    return text
  }
}
