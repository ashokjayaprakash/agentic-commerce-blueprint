import { type llm, type stt, type tts } from "@livekit/agents"
import * as openai from "@livekit/agents-plugin-openai"
import * as sarvam from "@livekit/agents-plugin-sarvam"
import { config, storyline } from "./config.js"
import { GemmaSTT } from "./stt.js"

export type Models = { stt: stt.STT; llm: llm.LLM; tts?: tts.TTS }

/**
 * The one switch between stages (TRD 8.3). Stage 1 `local`: Gemma on Ollama hears (GemmaSTT) and thinks (OpenAI-compatible
 * LLM); there is no TTS, the page speaks the reply. Stage 2 `sarvam` (F8): Saaras STT, Sarvam LLM (OpenAI-compatible),
 * Bulbul TTS (the worker speaks; the page mutes its browser voice).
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
    case "sarvam":
      return {
        stt: new sarvam.STT({
          apiKey: config.sarvamApiKey,
          model: config.sarvamSttModel as "saaras:v3",
          languageCode: storyline.voice.language as sarvam.STTV3Languages,
          // translit: romanised output, so the transcript uses the same script as catalog aliases, the storyline's
          // phrase words and the model's tool arguments (Tamil-script words never matched them).
          mode: "translit",
        }),
        llm: new openai.LLM({
          baseURL: config.sarvamBaseUrl,
          apiKey: config.sarvamApiKey,
          model: config.sarvamLlmModel,
          temperature: storyline.voice.llmTemperature,
        }),
        tts: new sarvam.TTS({
          apiKey: config.sarvamApiKey,
          model: storyline.voice.tts.model as "bulbul:v3",
          speaker: storyline.voice.tts.speaker,
          pace: storyline.voice.tts.pace,
          temperature: storyline.voice.tts.temperature,
          targetLanguageCode: storyline.voice.language as sarvam.TTSLanguages,
        }),
      }
    default:
      throw new Error(`Unknown VOICE_STAGE=${config.stage} (local | sarvam)`)
  }
}
