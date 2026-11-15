// Happy-path probe: joins a room like the counter page would, sends text on lk.chat or a WAV as a push-to-talk clip,
// and prints kc.events, transcripts and agent replies. Usage: tsx src/probe.ts text "<message>" | wav <file.wav>
import {
  AudioFrame,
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

room.on(RoomEvent.DataReceived, (payload, _p, _k, topic) => {
  if (topic === "kc.events")
    console.log("kc.events", new TextDecoder().decode(payload))
})
room.registerTextStreamHandler("lk.transcription", async (reader, info) => {
  const attrs = reader.info.attributes ?? {}
  const text = await reader.readAll()
  if (text.trim())
    console.log(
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

if (mode === "text") {
  await room.localParticipant?.sendText(arg, { topic: "lk.chat" })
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
  await room.localParticipant?.publishData(
    new TextEncoder().encode(JSON.stringify({ type: "ui", action: "ptt_end" })),
    { topic: "kc.ui", reliable: true },
  )
}
await new Promise((r) => setTimeout(r, waitMs))
await room.disconnect()
process.exit(0)
