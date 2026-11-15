import "server-only"

import { createOpenAICompatible } from "@ai-sdk/openai-compatible"
import { anthropic } from "@ai-sdk/anthropic"
import type { LanguageModel } from "ai"

import { storyline } from "@lib/storyline"

/**
 * Provider-agnostic model client.
 *
 * MODEL_PROVIDER=ollama → local Gemma (L0/L1 demos only)
 * MODEL_PROVIDER=anthropic → hosted Claude (required for L2 public traffic)
 * MODEL_PROVIDER=openai-compatible → any OpenAI-compatible endpoint
 *
 * Keys stay server-side; never in client code.
 */
export type ModelProvider = "ollama" | "anthropic" | "openai-compatible"

export const MODEL_PROVIDER = (process.env.MODEL_PROVIDER as ModelProvider) ?? "ollama"

const openaiCompatible = createOpenAICompatible({
  name: MODEL_PROVIDER === "openai-compatible" ? "openai-compatible" : "ollama",
  baseURL:
    process.env.OLLAMA_BASE_URL ?? process.env.OLLAMA_URL ?? "http://localhost:11434/v1",
  apiKey: process.env.MODEL_API_KEY,
})

export const defaultModelId = (): string => {
  switch (MODEL_PROVIDER) {
    case "anthropic":
      return process.env.ANTHROPIC_MODEL ?? "claude-sonnet-5-5"
    case "ollama":
      return process.env.OLLAMA_MODEL ?? "gemma4:latest"
    default:
      return process.env.MODEL_ID ?? "gemma4:latest"
  }
}

export const modelFor = (modelId: string = defaultModelId()): LanguageModel => {
  if (MODEL_PROVIDER === "anthropic") {
    if (!process.env.ANTHROPIC_API_KEY) {
      throw new Error("MODEL_PROVIDER=anthropic requires ANTHROPIC_API_KEY (server-side only)")
    }
    return anthropic(modelId)
  }
  return openaiCompatible.chatModel(modelId)
}

export const AGENTIC_UCP_BASE_URL = (
  process.env.AGENTIC_UCP_BASE_URL ?? "http://localhost:9000"
).replace(/\/+$/, "")

export const UCP_AGENT_HEADER =
  process.env.UCP_AGENT_HEADER ?? 'profile="http://localhost:8000/.well-known/ucp"'

/**
 * Counter-sale (POS) storyline: the agent's UCP calls carry the POS publishable key, so the backend puts carts in the
 * POS sales channel with Counter pickup and a walk-in buyer (no address, no buyer details). Same tools as web.
 */
export const POS_CHANNEL = storyline.channels[0] === "pos"
export const WALK_IN_EMAIL = `walkin@${storyline.id}.local`
