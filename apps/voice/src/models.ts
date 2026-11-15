import { type llm, type stt } from "@livekit/agents"
import * as openai from "@livekit/agents-plugin-openai"
import { config, storyline } from "./config.js"
import { GemmaSTT } from "./stt.js"

export type Models = { stt: stt.STT; llm: llm.LLM }

/**
 * The one switch between stages (TRD 8.3). Stage 1 `local`: Gemma on Ollama hears (GemmaSTT) and thinks (OpenAI-compatible
 * LLM); there is no TTS, the page speaks the reply. Stage 2 `sarvam` (F8) plugs in here: Saaras STT, Sarvam LLM, Bulbul TTS.
 */
export const buildModels = (): Models => {
  switch (config.stage) {
    case "local":
      return {
        stt: new GemmaSTT({
          baseUrl: config.ollamaBaseUrl,
          model: config.sttModel,
          prompt: storyline.voice.sttPrompt,
        }),
        llm: new openai.LLM({
          baseURL: config.ollamaBaseUrl,
          apiKey: "ollama",
          model: config.llmModel,
          temperature: 0,
        }),
      }
    default:
      throw new Error(
        `VOICE_STAGE=${config.stage} is not implemented yet (stage 2 is F8); use VOICE_STAGE=local`,
      )
  }
}
