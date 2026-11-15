import { readFileSync } from "node:fs"

/** Voice words and persona from the active storyline manifest (storylines/<id>/storyline.json). */
export type VoiceStoryline = {
  id: string
  brand: { storeName: string; persona: string }
  region: { currencyCode: string; countries: string[]; locale: string }
  voice: {
    language: string
    sttPrompt: string
    yesWords: string[]
    billWords: string[]
    removeWords: string[]
  }
}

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
  sarvamTtsModel: env("SARVAM_TTS_MODEL", "bulbul:v3"),
  sarvamTtsSpeaker: env("SARVAM_TTS_SPEAKER", "kavitha"),
  ucpBaseUrl: env("AGENTIC_UCP_BASE_URL", "http://localhost:9000"),
  ucpAgentHeader: env(
    "UCP_AGENT_HEADER",
    'profile="http://localhost:8000/.well-known/ucp"',
  ),
  agentKey: process.env.AGENT_FIRST_PARTY_KEY,
  posKey: process.env.POS_PUBLISHABLE_KEY,
}
