"use client"

import { LiveKitRoom, useRoomContext } from "@livekit/components-react"
import { ConnectionState, RoomEvent } from "livekit-client"
import QRCode from "qrcode"
import { useCallback, useEffect, useRef, useState } from "react"

import {
  applyEvent,
  emptyBill,
  hasOpenChoice,
  okLines,
  rupees,
  type Bill,
  type CartView,
  type ToolEvent,
} from "./bill"
import {
  ChatPanel,
  type RestockCard,
  type RestockRun,
  type ThreadItem,
} from "./chat-panel"
import { Device, type Phase, type StatusMode } from "./device"
import "./counter.css"

export type CounterProps = {
  storeName: string
  upiVpa: string
  adminRestockUrl: string
}

/** The page owns the room connection: Start fetches a token and connects, End disconnects. */
type Link = { connect: () => Promise<void>; disconnect: () => void }

const TOPIC_EVENTS = "kc.events"
const TOPIC_UI = "kc.ui"
/** TRD 7.4 shopper lines for Play demo. */
const DEMO_LINES = [
  "Aashirvaad atta 5 kg irukka?",
  "Sari",
  "Oru sunflower oil",
  "Gold Winner",
  "Bill pannu",
]
const GLOSS: Record<string, string> = {
  "Aashirvaad atta 5 kg irukka?": "Do you have Aashirvaad atta 5 kg?",
  Sari: "OK",
  "Oru sunflower oil": "One sunflower oil",
  "Bill pannu": "Make the bill",
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
const uid = () => Math.random().toString(36).slice(2, 9)

type Token = { token: string; url: string }

type ForecastItem = { title: string; lostSalesWeek: number }
const aashirvaadLost = (items: ForecastItem[]) =>
  items.find((i) => /aashirvaad/i.test(i.title))?.lostSalesWeek ?? 0

const post = async (body: Record<string, unknown>) => {
  const res = await fetch("/api/counter", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>
  return { ok: res.ok, status: res.status, data }
}

const loadForecast = async (): Promise<ForecastItem[]> => {
  const res = await fetch("/api/counter?action=forecast")
  if (!res.ok) return []
  return ((await res.json()) as { items?: ForecastItem[] }).items ?? []
}

/** Soft tones from the sample (tick on a new line, chime on payment). */
let audio: AudioContext | undefined
const tone = (f: number, d: number, w = 0, v = 0.1) => {
  try {
    audio = audio ?? new AudioContext()
    const o = audio.createOscillator()
    const g = audio.createGain()
    o.frequency.value = f
    g.gain.setValueAtTime(v, audio.currentTime + w)
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + w + d)
    o.connect(g).connect(audio.destination)
    o.start(audio.currentTime + w)
    o.stop(audio.currentTime + w + d)
  } catch {
    // no audio available
  }
}
const tick = () => {
  tone(880, 0.08)
  tone(1320, 0.1, 0.06)
}
const chime = () => {
  tone(660, 0.25)
  tone(880, 0.25, 0.12)
  tone(1320, 0.5, 0.24)
}

/** A chip flies from the last customer bubble to the new bill line. */
const fly = async (text: string, lineId: string) => {
  const target = document.getElementById(lineId)
  if (!target) return
  const bubbles = document.querySelectorAll('[id^="kc-last-customer-"]')
  const srcEl =
    bubbles[bubbles.length - 1] ?? document.querySelector(".kc .thread")
  if (!srcEl) return
  const src = srcEl.getBoundingClientRect()
  target.style.opacity = "0"
  const r = target.getBoundingClientRect()
  const chip = document.createElement("div")
  chip.className = "kc fly"
  chip.textContent = text
  chip.style.left = `${src.left}px`
  chip.style.top = `${src.top}px`
  document.body.appendChild(chip)
  await wait(20)
  chip.style.transform = `translate(${r.left - src.left}px,${
    r.top - src.top
  }px) scale(.92)`
  await wait(780)
  chip.style.opacity = "0"
  target.style.opacity = ""
  tick()
  await wait(200)
  chip.remove()
}

const Switch = ({ on, label, set }: { on: boolean; label: string; set: (v: boolean) => void }) => (
  <button className="switch" role="switch" aria-checked={on} onClick={() => set(!on)}>
    <span className="track" aria-hidden="true" />
    {label}
  </button>
)

const Counter = ({ storeName, upiVpa, adminRestockUrl, connect, disconnect }: CounterProps & Link) => {
  const room = useRoomContext()

  const [bill, setBillState] = useState<Bill>(emptyBill)
  const [cart, setCartState] = useState<CartView | null>(null)
  const [phase, setPhaseState] = useState<Phase>("shopping")
  const [thread, setThread] = useState<ThreadItem[]>([])
  const [lost, setLost] = useState(0)
  const [latency, setLatency] = useState("–")
  const [live, setLive] = useState(false)
  const [starting, setStarting] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [dark, setDark] = useState(false)
  const [voiceOn, setVoiceOn] = useState(true)
  const [debug, setDebug] = useState(false)
  const [demo, setDemo] = useState(false)
  const [checkout, setCheckout] = useState<{
    id: string
    total: number
  } | null>(null)
  const [paying, setPaying] = useState(false)
  const [qrImage, setQrImage] = useState("")
  const [restock, setRestock] = useState<RestockCard | null>(null)
  const [sarvam, setSarvam] = useState(false)
  const [micReady, setMicReady] = useState(true)
  const [timer, setTimer] = useState("00:00")
  const [paidMinor, setPaidMinor] = useState(0)

  // Refs mirror state so event handlers and key listeners always see the latest values.
  const billRef = useRef<Bill>(emptyBill)
  const cartRef = useRef<CartView | null>(null)
  const phaseRef = useRef<Phase>("shopping")
  const checkoutRef = useRef<{ id: string; total: number } | null>(null)
  const liveRef = useRef(false)
  const confirmRef = useRef<() => Promise<void>>(async () => undefined)
  const endedRef = useRef<(() => void) | undefined>(undefined)
  // Tanglish text for each Tamil-script reply, from the worker's `display` events.
  const displayRef = useRef(new Map<string, string>())
  const waitingRef = useRef(false)
  const voiceRef = useRef(true)
  // Stage 2: the worker speaks (Bulbul), so the browser voice stays silent.
  const workerVoiceRef = useRef(false)
  const sentAt = useRef(0)
  const busy = useRef(false)
  const demoRun = useRef(0)
  const flown = useRef(new Set<string>())
  const t0 = useRef(0)
  const restockRef = useRef<RestockCard | null>(null)

  const setBill = (b: Bill) => {
    billRef.current = b
    setBillState(b)
  }
  const setCart = (c: CartView | null) => {
    cartRef.current = c
    setCartState(c)
  }
  const setPhase = (p: Phase) => {
    phaseRef.current = p
    setPhaseState(p)
  }
  const setWait = (w: boolean) => {
    waitingRef.current = w
    setWaiting(w)
  }
  const setRestockCard = (c: RestockCard | null) => {
    restockRef.current = c
    setRestock(c)
  }
  const setCheckoutBoth = (c: { id: string; total: number } | null) => {
    checkoutRef.current = c
    setCheckout(c)
  }

  const push = useCallback(
    (item: ThreadItem) => setThread((t) => [...t, item]),
    []
  )
  const event = useCallback(
    (text: string, ok?: boolean) =>
      push({ id: uid(), kind: "event", text, ok }),
    [push]
  )
  const speak = useCallback((text: string) => {
    if (
      workerVoiceRef.current ||
      !voiceRef.current ||
      typeof speechSynthesis === "undefined"
    )
      return
    speechSynthesis.cancel()
    const u = new SpeechSynthesisUtterance(text)
    u.lang = "en-IN"
    u.rate = 1.02
    const v = speechSynthesis.getVoices().find((x) => /en-IN/i.test(x.lang))
    if (v) u.voice = v
    u.onstart = () => setSpeaking(true)
    u.onend = () => setSpeaking(false)
    u.onerror = () => setSpeaking(false)
    speechSynthesis.speak(u)
    // Some browsers never fire onend (no voices); don't leave the strip on Speaking.
    window.setTimeout(() => setSpeaking(false), 1500 + text.length * 90)
  }, [])

  const agentSay = useCallback(
    (text: string) => {
      push({
        id: uid(),
        kind: "msg",
        role: "agent",
        label: "SOUNDBOX AGENT",
        text,
      })
      speak(text)
    },
    [push, speak]
  )

  const sendUi = useCallback(
    (action: string, extra: Record<string, unknown> = {}) => {
      void room.localParticipant
        .publishData(
          new TextEncoder().encode(
            JSON.stringify({ type: "ui", action, ...extra })
          ),
          {
            topic: TOPIC_UI,
            reliable: true,
          }
        )
        .catch(() => undefined)
    },
    [room]
  )

  /** Typed (or scripted) shopper line: shows the bubble and sends the text to the agent. */
  const send = useCallback(
    (text: string, label = "CUSTOMER") => {
      if (!liveRef.current) {
        event("Press Start conversation first", false)
        return
      }
      push({
        id: uid(),
        kind: "msg",
        role: "customer",
        label,
        text,
        gloss: GLOSS[text],
      })
      sentAt.current = performance.now()
      setWait(true)
      void room.localParticipant
        .sendText(text, { topic: "lk.chat" })
        .catch(() => event("Could not reach the agent", false))
    },
    [room, push, event]
  )

  // The restock card follows the run: from the worker's kc.events and from the page's own polling.
  const applyRun = useRef((run: RestockRun) => {
    const card = restockRef.current
    if (card) setRestockCard({ ...card, state: "running", run, message: undefined })
  })

  // Room data and transcripts.
  useEffect(() => {
    const onData = (
      payload: Uint8Array,
      _p: unknown,
      _k: unknown,
      topic?: string
    ) => {
      if (topic !== TOPIC_EVENTS) return
      let ev:
        | ToolEvent
        | { type: "restock"; run: RestockRun }
        | { type: "display"; original: string; text: string }
        | { type: "checkout"; total: number }
        | { type: "ended" }
      try {
        ev = JSON.parse(new TextDecoder().decode(payload)) as typeof ev
      } catch {
        return
      }
      if ((ev as { type: string }).type === "stage") {
        workerVoiceRef.current = true
        setSarvam((ev as { stage?: string }).stage === "sarvam")
        if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
        return
      }
      if (ev.type === "restock") {
        applyRun.current(ev.run)
        return
      }
      if (ev.type === "display") {
        // The reply in Tanglish replaces the Tamil-script bubble (or the bubble that lands next).
        const { original, text } = ev
        displayRef.current.set(original, text)
        setThread((t) =>
          t.map((x) =>
            x.kind === "msg" && x.role === "agent" && x.text === original
              ? { ...x, text }
              : x
          )
        )
        return
      }
      if (ev.type === "checkout") {
        // The shopper asked for the bill by voice: close it into a checkout and show the QR.
        void confirmRef.current()
        return
      }
      if (ev.type === "ended") {
        endedRef.current?.()
        return
      }
      if (ev.type !== "tool") return
      setBill(applyEvent(billRef.current, ev))
      if (ev.cart) setCart(ev.cart)
      if (ev.name === "log_lost_sale") {
        const count = (ev.result as { weekCount?: number } | undefined)
          ?.weekCount
        if (typeof count === "number") setLost(count)
      }
      const result = (ev.result ?? {}) as {
        resolution?: string
        error?: string
      }
      push({
        id: uid(),
        kind: "tool",
        name: ev.name,
        args: JSON.stringify(ev.args),
        result:
          result.error ??
          (result.resolution
            ? `${result.resolution}`
            : ev.cart
            ? `total ${rupees(ev.cart.total / 100)}`
            : "ok"),
      })
    }
    room.on(RoomEvent.DataReceived, onData)
    // The agent's "kc.stage" attribute lasts while it is in the room; read it on join and on change.
    const readStage = () => {
      for (const p of Array.from(room.remoteParticipants.values())) {
        const stage = p.attributes?.["kc.stage"]
        if (!stage) continue
        setSarvam(stage === "sarvam")
        if (stage === "sarvam") {
          workerVoiceRef.current = true
          if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
        }
      }
    }
    readStage()
    room.on(RoomEvent.ParticipantAttributesChanged, readStage)
    room.on(RoomEvent.ParticipantConnected, readStage)
    const onTrack = (track: { kind: string; attach: () => HTMLElement }) => {
      if (track.kind === "audio") document.body.appendChild(track.attach())
    }
    room.on(RoomEvent.TrackSubscribed, onTrack)

    room.registerTextStreamHandler("lk.transcription", async (reader) => {
      const attrs = reader.info.attributes ?? {}
      const original = (await reader.readAll()).trim()
      if (!original) return
      const text = displayRef.current.get(original) ?? original
      const id = `seg-${attrs["lk.segment_id"] ?? uid()}`
      // A customer line transcribes this page's own mic track; with TTS on, the agent's speech carries its own track id.
      const trackId = attrs["lk.transcribed_track_id"]
      const isUser = Boolean(trackId) && room.localParticipant.trackPublications.has(trackId)
      setThread((t) => {
        // The same segment id grows while streaming; a different text is a new reply and gets its own bubble.
        const at = t.findIndex(
          (x) =>
            x.id === id &&
            x.kind === "msg" &&
            (text.startsWith(x.text) || x.text.startsWith(text))
        )
        const item: ThreadItem = {
          id: at < 0 && t.some((x) => x.id === id) ? `${id}-${uid()}` : id,
          kind: "msg",
          role: isUser ? "customer" : "agent",
          label: isUser ? "CUSTOMER · VOICE" : "SOUNDBOX AGENT",
          text,
        }
        if (at < 0) return [...t, item]
        const next = [...t]
        next[at] = item
        return next
      })
      if (isUser) {
        // A spoken turn has ended: the agent is working on it.
        sentAt.current = performance.now()
        setWait(true)
      } else {
        if (sentAt.current) {
          setLatency(`${Math.round(performance.now() - sentAt.current)} ms`)
          sentAt.current = 0
        }
        setWait(false)
        speak(original)
      }
    })
    return () => {
      room.off(RoomEvent.DataReceived, onData)
      room.off(RoomEvent.ParticipantAttributesChanged, readStage)
      room.off(RoomEvent.ParticipantConnected, readStage)
      room.off(RoomEvent.TrackSubscribed, onTrack)
      room.unregisterTextStreamHandler("lk.transcription")
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- handlers use refs and stable setters
  }, [room])

  // Greeting, clock, and the lost-sales count from the forecast.
  const greeted = useRef(false)
  useEffect(() => {
    // Once per page load (strict mode runs effects twice in dev); the agent greets by voice when Start is pressed.
    if (!greeted.current) {
      greeted.current = true
      event("Customer at the counter")
    }
    void loadForecast().then((items) => setLost(aashirvaadLost(items)))
    t0.current = Date.now()
    const clock = setInterval(() => {
      const s = Math.floor((Date.now() - t0.current) / 1000)
      setTimer(
        `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(
          s % 60
        ).padStart(2, "0")}`
      )
    }, 1000)
    return () => clearInterval(clock)
  }, [event])

  // Fly-in for each new bill line.
  useEffect(() => {
    for (const l of bill.lines) {
      if (!l.isNew || flown.current.has(l.key)) continue
      flown.current.add(l.key)
      void fly(l.state === "ok" ? `+ ${l.name}` : l.name, `kcline-${l.key}`)
    }
  }, [bill])

  // Browser voice off cancels speech.
  useEffect(() => {
    voiceRef.current = voiceOn
    if (!voiceOn && typeof speechSynthesis !== "undefined")
      speechSynthesis.cancel()
  }, [voiceOn])

  const totalMinor = cart?.total ?? 0

  // --- key actions --------------------------------------------------------------------------------------------

  const confirm = useCallback(async () => {
    const lines = cartRef.current?.lines ?? []
    if (busy.current || phaseRef.current !== "shopping") return
    if (!lines.length || hasOpenChoice(billRef.current)) return
    busy.current = true
    try {
      const res = await post({
        action: "checkout",
        lines: lines.map((l) => ({
          variant_id: l.variant_id,
          quantity: l.quantity,
        })),
      })
      if (!res.ok) {
        event(`Checkout failed: ${String(res.data.error ?? res.status)}`, false)
        return
      }
      const co = { id: String(res.data.id), total: Number(res.data.total) }
      const total = co.total / 100
      const pay = `upi://pay?pa=${upiVpa}&pn=${encodeURIComponent(
        storeName
      )}&am=${total.toFixed(2)}&cu=INR&tr=${co.id}`
      setQrImage(await QRCode.toDataURL(pay, { margin: 1, width: 360 }))
      setCheckoutBoth(co)
      setPhase("qr")
      tick()
      event("Bill closed, QR ready")
      sendUi("bill_closed", {
        total,
        text: `The shopper asked for the bill; the QR for ${rupees(total)} is on the screen.`,
      })
    } finally {
      busy.current = false
    }
  }, [event, sendUi, storeName, upiVpa])

  const pay = useCallback(async () => {
    const co = checkoutRef.current
    if (busy.current || phaseRef.current !== "qr" || !co) return
    busy.current = true
    setPaying(true)
    try {
      const res = await post({ action: "pay", checkout_id: co.id })
      if (!res.ok) {
        event(`Payment failed: ${String(res.data.error ?? res.status)}`, false)
        return
      }
      const total = co.total / 100
      setPaidMinor(co.total)
      setPhase("paid")
      chime()
      event(`${rupees(total)} received via UPI`, true)
      sendUi("paid", {
        total,
        text: `Customer paid ${rupees(
          total
        )}. The bill is closed; the next item starts a new bill.`,
      })
      agentSay(`${total} rupees vandhuduchu. Nandri!`)
      const items = await loadForecast()
      const count = aashirvaadLost(items)
      setLost(count)
      push({
        id: uid(),
        kind: "tool",
        name: "get_forecast",
        args: '"Aashirvaad atta 5 kg"',
        result: `${count} asked this week`,
      })
      setRestockCard({ count, state: "idle" })
    } finally {
      setPaying(false)
      busy.current = false
    }
  }, [event, push, sendUi, agentSay])

  const runRestock = useCallback(async () => {
    const card = restockRef.current
    if (!card || card.state === "running") return
    setRestockCard({ ...card, state: "running", message: undefined })
    const res = await post({ action: "restock" })
    const runId = String(res.data.run_id ?? "")
    if (!res.ok || !runId) {
      setRestockCard({
        ...card,
        state: "failed",
        message: `Restock check failed: ${String(res.data.error ?? res.status)}`,
      })
      return
    }
    sendUi("restock_started", { run_id: runId })
    // The worker speaks the summary; this poll keeps the card right when voice is off or the worker is down.
    for (let i = 0; i < 120; i++) {
      await wait(1500)
      const cur = restockRef.current
      if (!cur || (cur.run && cur.run.run_id !== runId)) return
      const r = await fetch(`/api/counter?action=restock&run_id=${runId}`)
      if (!r.ok) continue
      const run = (await r.json()) as RestockRun
      applyRun.current(run)
      if (["awaiting_approval", "placed", "cancelled"].includes(run.status))
        return
    }
  }, [sendUi])

  const approve = useCallback(async () => {
    const run = restockRef.current?.run
    if (!run) return
    const res = await post({ action: "approve", run_id: run.run_id })
    if (!res.ok) {
      event(`Approve failed: ${String(res.data.error ?? res.status)}`, false)
      return
    }
    applyRun.current(res.data as unknown as RestockRun)
    sendUi("restock_placed")
    event("Restock approved: purchase orders placed", true)
  }, [event, sendUi])

  const newBill = useCallback(() => {
    const co = checkoutRef.current
    if (co && phaseRef.current === "qr")
      void post({ action: "cancel", checkout_id: co.id })
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
    setBill(emptyBill)
    setCart(null)
    setCheckoutBoth(null)
    setPhase("shopping")
    setQrImage("")
    setRestockCard(null)
    setPaidMinor(0)
    setWait(false)
    setLatency("–")
    setThread([])
    flown.current.clear()
    sendUi("new_bill", { text: "New bill started for the next customer." })
    event("Customer at the counter")
    t0.current = Date.now()
  }, [sendUi, event])

  /** Reset data: backend demo reset, then a fresh bill. */
  const resetData = useCallback(async () => {
    demoRun.current += 1
    setDemo(false)
    const res = await post({ action: "reset" })
    newBill()
    setLost(aashirvaadLost(await loadForecast()))
    event(res.ok ? "Demo data reset" : "Reset failed", res.ok)
  }, [newBill, event])

  const pick = useCallback(
    (n: number) => {
      if (phaseRef.current !== "shopping" || !hasOpenChoice(billRef.current))
        return
      send(String(n), "CUSTOMER · TAP")
    },
    [send]
  )

  // --- conversation -------------------------------------------------------------------------------------------

  /** Start: connect to the room (the agent joins and greets), then open the mic once and keep it live. */
  const startTalk = useCallback(async () => {
    if (liveRef.current || starting) return
    setStarting(true)
    try {
      await connect()
      for (let i = 0; i < 100 && room.state !== ConnectionState.Connected; i++)
        await wait(100)
      if (room.state !== ConnectionState.Connected) throw new Error("no room")
      liveRef.current = true
      setLive(true)
      try {
        await room.localParticipant.setMicrophoneEnabled(true, {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        })
        setMicReady(true)
      } catch {
        setMicReady(false)
        event("Microphone not available; type instead", false)
      }
    } catch {
      disconnect()
      event("Voice room is not available (is `act run voice` running?)", false)
    } finally {
      setStarting(false)
    }
  }, [connect, disconnect, room, event, starting])

  /** End: the agent says goodbye, then the mic goes off and the room disconnects. */
  const endTalk = useCallback(async () => {
    if (!liveRef.current) return
    liveRef.current = false
    setLive(false)
    sendUi("end")
    // "ended" comes once the goodbye has played; the timeout covers a worker that is gone.
    await new Promise<void>((resolve) => {
      endedRef.current = resolve
      window.setTimeout(resolve, 12000)
    })
    endedRef.current = undefined
    await wait(500)
    await room.localParticipant.setMicrophoneEnabled(false).catch(() => undefined)
    disconnect()
    setWait(false)
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel()
  }, [room, sendUi, disconnect])

  useEffect(() => {
    confirmRef.current = confirm
  }, [confirm])

  // --- play demo ----------------------------------------------------------------------------------------------

  const settle = async (run: number, minMs: number) => {
    const start = Date.now()
    await wait(minMs)
    while (
      demoRun.current === run &&
      waitingRef.current &&
      Date.now() - start < 60000
    )
      await wait(300)
  }

  const playDemo = async () => {
    if (demo) {
      demoRun.current += 1
      setDemo(false)
      return
    }
    if (!liveRef.current) await startTalk()
    if (phaseRef.current === "paid") newBill()
    const run = ++demoRun.current
    setDemo(true)
    for (const line of DEMO_LINES) {
      if (demoRun.current !== run) return
      send(line)
      await settle(run, 4000)
    }
    if (demoRun.current !== run) return
    await confirm()
    await wait(3000)
    if (demoRun.current === run) await pay()
    // Run restock check, wait for the summary, then the owner says "Aamaa" (the card's Approve is the fallback).
    if (demoRun.current !== run || phaseRef.current !== "paid") return setDemo(false)
    await wait(1500)
    void runRestock()
    const start = Date.now()
    while (
      demoRun.current === run &&
      restockRef.current?.run?.status !== "awaiting_approval" &&
      Date.now() - start < 120000
    )
      await wait(500)
    if (demoRun.current === run && restockRef.current?.run?.status === "awaiting_approval") {
      await wait(8000) // let the summary be read out
      send("Aamaa", "OWNER · VOICE")
      await wait(6000)
      if (restockRef.current?.run?.status === "awaiting_approval") await approve()
    }
    if (demoRun.current === run) setDemo(false)
  }

  // --- render -------------------------------------------------------------------------------------------------

  const status: { mode: StatusMode; text: string } = waiting
    ? { mode: "thinking", text: "Thinking…" }
    : speaking
    ? { mode: "speaking", text: "Speaking" }
    : phase === "qr"
    ? { mode: "thinking", text: "Waiting for payment" }
    : phase === "paid"
    ? { mode: "", text: "Paid · stock updated" }
    : live
    ? { mode: "listening", text: "Listening…" }
    : { mode: "", text: "Ready · press Start" }

  const qrItems = okLines(bill)
    .map((l) => `${l.name} ${rupees((l.unit * l.quantity) / 100)}`)
    .join(" · ")

  return (
    <div className={`kc${debug ? " debug" : ""}`}>
      <header>
        <div className="brand">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">
            <rect width="26" height="26" rx="7" fill="#002e6e" />
            <path
              d="M7 11v4M10 8.5v9M13 11v4M16 7v12M19 10.5v5"
              stroke="#00baf2"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
          Kirana Commerce
        </div>
        <div className="hctl">
          <Switch on={dark} label="Dark screen" set={setDark} />
          <Switch on={voiceOn} label="Voice" set={setVoiceOn} />
          <Switch on={debug} label="Debug" set={setDebug} />
          <button className="rst" onClick={() => void resetData()}>
            Reset data
          </button>
          <button
            className="play"
            aria-pressed={demo}
            onClick={() => void playDemo()}
          >
            <svg viewBox="0 0 12 12" aria-hidden="true">
              <path d="M2 1.2v9.6L10.5 6z" fill="currentColor" />
            </svg>
            <span>{demo ? "Playing…" : "Play demo"}</span>
          </button>
        </div>
      </header>
      <div className="layout">
        <section className="left" aria-label="Kirana Commerce view">
          <p className="crumb">
            DEMOS / <b>SOUNDBOX COUNTER</b> · {storeName.toUpperCase()}
          </p>
          <h1>
            Your AI agent for the <span>kirana counter</span>
          </h1>
          <div className="stage">
            <Device
              dark={dark}
              bill={bill}
              totalMinor={totalMinor}
              phase={phase}
              status={status}
              qrImage={qrImage}
              qrItems={qrItems}
              amountMinor={
                phase === "paid" ? paidMinor : checkout?.total ?? totalMinor
              }
              payerName={storeName}
              paying={paying}
              onPick={pick}
              onPay={() => void pay()}
            />
          </div>
        </section>
        <ChatPanel
          thread={thread}
          restock={restock}
          adminRestockUrl={adminRestockUrl}
          timer={timer}
          latency={latency}
          lost={lost}
          sarvam={sarvam}
          live={live}
          starting={starting}
          micReady={micReady}
          onStart={() => void startTalk()}
          onEnd={() => void endTalk()}
          onSend={(t) => send(t)}
          onRestart={newBill}
          onRestock={() => void runRestock()}
          onApprove={() => void approve()}
        />
      </div>
    </div>
  )
}

/** The counter inside a LiveKit room that connects on Start (token from /api/livekit/token) and drops on End. */
export const CounterClient = (props: CounterProps) => {
  const [conn, setConn] = useState<Token | null>(null)

  const connect = useCallback(async () => {
    const res = await fetch("/api/livekit/token")
    if (!res.ok) throw new Error("token")
    setConn((await res.json()) as Token)
  }, [])
  const disconnect = useCallback(() => setConn(null), [])

  return (
    <LiveKitRoom
      serverUrl={conn?.url}
      token={conn?.token}
      connect={conn !== null}
      audio={false}
      video={false}
    >
      <Counter {...props} connect={connect} disconnect={disconnect} />
    </LiveKitRoom>
  )
}
