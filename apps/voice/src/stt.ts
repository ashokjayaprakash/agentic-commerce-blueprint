import { AudioFrame } from "@livekit/rtc-node"
import {
  APIConnectionError,
  asLanguageCode,
  stt,
  type APIConnectOptions,
  type AudioBuffer,
} from "@livekit/agents"

const SAMPLE_RATE = 16000

/** 16-bit mono PCM to a WAV file (what Ollama's `input_audio` expects). */
const toWav = (frame: AudioFrame): Buffer => {
  const pcm = Buffer.from(
    frame.data.buffer,
    frame.data.byteOffset,
    frame.data.byteLength,
  )
  const header = Buffer.alloc(44)
  header.write("RIFF", 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write("WAVEfmt ", 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(frame.sampleRate, 24)
  header.writeUInt32LE(frame.sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write("data", 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

/**
 * Join the clip's frames in one pass. The library's mergeFrames blocked the event loop for ~1.8 s on a 10 s clip of
 * 10 ms frames (measured), which stalled the whole worker per turn.
 */
const concatFrames = (buffer: AudioBuffer): AudioFrame => {
  const frames = Array.isArray(buffer) ? buffer : [buffer]
  const total = frames.reduce((n, f) => n + f.data.length, 0)
  const data = new Int16Array(total)
  let at = 0
  for (const f of frames) {
    data.set(f.data, at)
    at += f.data.length
  }
  const first = frames[0]
  return new AudioFrame(data, first.sampleRate, first.channels, total / first.channels)
}

export type GemmaSTTOptions = { baseUrl: string; model: string; prompt: string }

/**
 * Stage-1 ears: sends one push-to-talk clip to Ollama (`/v1/chat/completions`, `input_audio`) with the storyline's
 * `voice.sttPrompt`, temperature 0. Not streaming: the stream buffers frames until the turn commit flushes it.
 */
export class GemmaSTT extends stt.STT {
  label = "kirana.GemmaSTT"

  constructor(readonly opts: GemmaSTTOptions) {
    super({ streaming: true, interimResults: false, manualFlush: true })
  }

  get model() {
    return this.opts.model
  }

  get provider() {
    return "ollama"
  }

  protected async _recognize(
    buffer: AudioBuffer,
    abortSignal?: AbortSignal,
  ): Promise<stt.SpeechEvent> {
    const frame = concatFrames(buffer)
    const res = await fetch(`${this.opts.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: abortSignal,
      body: JSON.stringify({
        model: this.opts.model,
        temperature: 0,
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: this.opts.prompt },
              {
                type: "input_audio",
                input_audio: {
                  data: toWav(frame).toString("base64"),
                  format: "wav",
                },
              },
            ],
          },
        ],
      }),
    })
    if (!res.ok)
      throw new APIConnectionError({
        message: `Ollama STT ${res.status}: ${await res.text()}`,
      })
    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>
    }
    const text = (body.choices?.[0]?.message?.content ?? "").trim()
    const seconds = frame.samplesPerChannel / frame.sampleRate
    return {
      type: stt.SpeechEventType.FINAL_TRANSCRIPT,
      alternatives: [
        {
          text,
          language: asLanguageCode("ta"),
          startTime: 0,
          endTime: seconds,
          confidence: 1,
        },
      ],
    }
  }

  stream(options?: { connOptions?: APIConnectOptions }): GemmaStream {
    return new GemmaStream(this, options?.connOptions)
  }
}

class GemmaStream extends stt.SpeechStream {
  label = "kirana.GemmaStream"

  constructor(
    private readonly gemma: GemmaSTT,
    connOptions?: APIConnectOptions,
  ) {
    super(gemma, SAMPLE_RATE, connOptions)
  }

  protected async run(): Promise<void> {
    let frames: AudioFrame[] = []
    for await (const input of this.input) {
      if (input !== stt.SpeechStream.FLUSH_SENTINEL) {
        frames.push(input)
        continue
      }
      // Turn committed: transcribe everything held since the last commit.
      if (frames.length === 0) continue
      const clip = frames
      frames = []
      this.output.put({ type: stt.SpeechEventType.START_OF_SPEECH })
      try {
        const ev = await this.gemma.recognize(clip, this.abortSignal)
        if (ev.alternatives?.[0]?.text) this.output.put(ev)
      } finally {
        this.output.put({ type: stt.SpeechEventType.END_OF_SPEECH })
      }
    }
  }
}
