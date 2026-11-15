import { readFileSync } from "node:fs"

/** Voice words and persona from the active storyline manifest (storylines/<id>/storyline.json). */
export type VoiceStoryline = {
  id: string
  brand: { storeName: string; persona: string }
  region: { currencyCode: string; countries: string[]; locale: string }
  voice: {
    language: string
    sttPrompt: string
    /** Spoken by the worker when the conversation starts and when it ends. */
    greeting: string
    goodbye: string
    yesWords: string[]
    billWords: string[]
    removeWords: string[]
    /** Turn taking (ms / words): wait after the shopper stops, and what counts as a real interruption. */
    turn: { endpointingMs: number; interruptMinMs: number; interruptMinWords: number }
    /** Reply model temperature (tool calls and prices are still checked in code). */
    llmTemperature: number
    /** Bulbul voice: model, speaker and delivery (Sarvam stage). */
    tts: { model: string; speaker: string; pace: number; temperature: number }
    /** Fixed replies for code shortcuts; {item} {total} {n} {error} are filled in. */
    replies: Record<"billEmpty" | "bill" | "removed" | "approved" | "approveFailed" | "declined" | "added", string>
  }
}

/** Fill a storyline reply template. */
export const reply = (key: keyof VoiceStoryline["voice"]["replies"], vars: Record<string, string | number> = {}) =>
  storyline.voice.replies[key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""))

const storylineId = process.env.STORYLINE ?? "kirana-inr"
export const storyline = JSON.parse(
  readFileSync(
    new URL(
      `../../../storylines/${storylineId}/storyline.json`,
      import.meta.url,
    ),
    "utf8",
  ),
) as VoiceStoryline

const env = (name: string, fallback: string) => process.env[name] || fallback

export const config = {
  /** `local` (Gemma on Ollama) is stage 1. `sarvam` is stage 2 (F8). */
  stage: env("VOICE_STAGE", "local"),
  ollamaBaseUrl: env("OLLAMA_BASE_URL", "http://localhost:11434/v1"),
  llmModel: env("VOICE_LLM_MODEL", "gemma4:latest"),
  sttModel: env("VOICE_STT_MODEL", "gemma4:latest"),
  sarvamApiKey: process.env.SARVAM_API_KEY,
  sarvamBaseUrl: env("SARVAM_BASE_URL", "https://api.sarvam.ai/v1"),
  sarvamLlmModel: env("SARVAM_LLM_MODEL", "sarvam-105b-conversations"),
  sarvamSttModel: env("SARVAM_STT_MODEL", "saaras:v3"),
  ucpBaseUrl: env("AGENTIC_UCP_BASE_URL", "http://localhost:9000"),
  ucpAgentHeader: env(
    "UCP_AGENT_HEADER",
    'profile="http://localhost:8000/.well-known/ucp"',
  ),
  agentKey: process.env.AGENT_FIRST_PARTY_KEY,
  posKey: process.env.POS_PUBLISHABLE_KEY,
}
