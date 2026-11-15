// Happy-path probe: joins a room like the counter page would, sends text on lk.chat or a WAV as a live mic clip (turns end on their own),
// and prints kc.events, transcripts and agent replies. Usage: tsx src/probe.ts text "<message>" ("/end" = End button) | wav <file.wav>
import {
  AudioFrame,
  AudioStream,
  AudioSource,
  LocalAudioTrack,
  Room,
  RoomEvent,
  TrackPublishOptions,
  TrackSource,
} from "@livekit/rtc-node"
import { AccessToken } from "livekit-server-sdk"
import { readFileSync } from "node:fs"

const [mode, arg] = process.argv.slice(2)
const url = process.env.LIVEKIT_URL ?? "ws://localhost:7880"
const key = process.env.LIVEKIT_API_KEY ?? "devkey"
const secret = process.env.LIVEKIT_API_SECRET ?? "secret"
const waitMs = Number(process.env.PROBE_WAIT_MS ?? 45000)

const token = new AccessToken(key, secret, { identity: `probe-${Date.now()}` })
token.addGrant({
  roomJoin: true,
  room: `probe-${Date.now()}`,
  canPublish: true,
  canPublishData: true,
})
const room = new Room()

let t0 = Date.now() // reset when the message or clip is sent
const ms = () => `+${Date.now() - t0}ms`
let audioMs = 0
let lastAudio = ""
let peak = 0
let frames = 0
// Agent speech (stage 2): report time to first audio and total length.
room.on(RoomEvent.TrackSubscribed, async (track) => {
  console.log("track subscribed", track.kind, ms())
  let first = true
  for await (const f of new AudioStream(track)) {
    // The agent streams silence between replies; count only frames with signal.
    peak = Math.max(peak, ...f.data.slice(0, 64).map(Math.abs))
    frames++
    const loud = f.data.some((v) => Math.abs(v) > 300)
    if (!loud) continue
    if (first) console.log("agent audio first speech frame", ms())
    first = false
    audioMs += (f.samplesPerChannel / f.sampleRate) * 1000
    lastAudio = ms()
  }
})
process.on("exit", () => {
  console.log("audio frames", frames, "peak", peak)
  if (audioMs) console.log("agent speech audio", Math.round(audioMs), "ms, last frame", lastAudio)
})

room.on(RoomEvent.DataReceived, (payload, _p, _k, topic) => {
  if (topic === "kc.events")
    console.log(ms(), "kc.events", new TextDecoder().decode(payload))
})
room.registerTextStreamHandler("lk.transcription", async (reader, info) => {
  const attrs = reader.info.attributes ?? {}
  const text = await reader.readAll()
  if (text.trim())
    console.log(
      ms(),
      attrs["lk.transcribed_track_id"] ? "user transcript:" : "agent reply:",
      text.trim(),
      `(from ${info.identity})`,
    )
})

await room.connect(url, await token.toJwt())
// Wait for the worker to join the room.
for (let i = 0; i < 60 && room.remoteParticipants.size === 0; i++)
  await new Promise((r) => setTimeout(r, 500))
console.log(
  "agent joined:",
  [...room.remoteParticipants.keys()].join(",") || "NO",
)

// The agent greets on join: wait for it before sending anything.
t0 = Date.now()
console.log("waiting for the greeting")
await new Promise((r) => setTimeout(r, Number(process.env.PROBE_GREET_MS ?? 8000)))

if (mode === "text") {
  // "a | b | c" sends several messages in one room, 12 s apart.
  for (const m of arg.split("|")) {
    t0 = Date.now()
    console.log("send:", m.trim())
    if (m.trim() === "/end")
      // the page's End button
      await room.localParticipant?.publishData(
        new TextEncoder().encode(JSON.stringify({ type: "ui", action: "end" })),
        { topic: "kc.ui", reliable: true },
      )
    else await room.localParticipant?.sendText(m.trim(), { topic: "lk.chat" })
    await new Promise((r) => setTimeout(r, 12000))
  }
} else if (mode === "wav") {
  const wav = readFileSync(arg)
  const start = wav.indexOf("data") + 8 // skip the chunk id and size (afconvert adds filler chunks before it)
  const pcm = new Int16Array(
    Uint8Array.from(wav.subarray(start, start + ((wav.length - start) & ~1)))
      .buffer,
  )
  const source = new AudioSource(16000, 1)
  const track = LocalAudioTrack.createAudioTrack("mic", source)
  await room.localParticipant?.publishTrack(
    track,
    new TrackPublishOptions({ source: TrackSource.SOURCE_MICROPHONE }),
  )
  const step = 160 // 10 ms
  for (let i = 0; i < pcm.length; i += step)
    await source.captureFrame(
      new AudioFrame(
        pcm.slice(i, i + step),
        16000,
        1,
        Math.min(step, pcm.length - i),
      ),
    )
  await source.waitForPlayout()
  // Trailing silence, as a live mic would send: Sarvam's VAD ends the turn on it (no commit message).
  const silence = new Int16Array(step)
  for (let i = 0; i < 200; i++) await source.captureFrame(new AudioFrame(silence, 16000, 1, step))
  await source.waitForPlayout()
  t0 = Date.now() // latencies count from the end of the clip
}
await new Promise((r) => setTimeout(r, waitMs))
for (const p of room.remoteParticipants.values())
  console.log("remote tracks", p.identity, [...p.trackPublications.values()].map((t) => `${t.kind}:${t.subscribed}`).join(","))
await room.disconnect()
process.exit(0)
