"use client"

import { useEffect, useRef, useState } from "react"

export type ThreadItem =
  | {
      id: string
      kind: "msg"
      role: "agent" | "customer" | "owner"
      label: string
      text: string
      gloss?: string
    }
  | { id: string; kind: "event"; text: string; ok?: boolean }
  | { id: string; kind: "tool"; name: string; args: string; result: string }

export type RestockCard = {
  count: number
  state: "idle" | "running" | "started" | "unavailable"
  message?: string
}

type Props = {
  thread: ThreadItem[]
  restock: RestockCard | null
  adminRestockUrl: string
  timer: string
  latency: string
  lost: number
  held: boolean
  micReady: boolean
  onMicDown: () => void
  onMicUp: () => void
  onSend: (text: string) => void
  onRestart: () => void
  onRestock: () => void
}

const micIcon = (
  <svg
    width="20"
    height="20"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden="true"
  >
    <rect x="9" y="3" width="6" height="11" rx="3" />
    <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
  </svg>
)

export const ChatPanel = ({
  thread,
  restock,
  adminRestockUrl,
  timer,
  latency,
  lost,
  held,
  micReady,
  onMicDown,
  onMicUp,
  onSend,
  onRestart,
  onRestock,
}: Props) => {
  const [draft, setDraft] = useState("")
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" })
  }, [thread, restock])

  return (
    <section className="chat" aria-label="Conversation">
      <div className="chead">
        <div className="avatar" aria-hidden="true">
          <svg
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="#0067b8"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            <path d="M3 12h1M6 9.5v5M9 6.5v11M12 9.5v5M15 4.5v15M18 8.5v7M21 12h0" />
          </svg>
        </div>
        <div className="who">
          <div className="name">
            Counter agent <span className="live">LIVE</span>
          </div>
          <small>Murugan Stores · Tamil + English</small>
        </div>
        <span className="timer">{timer}</span>
        <button
          className="iconbtn"
          onClick={onRestart}
          aria-label="Restart demo"
          title="Restart"
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
            <path d="M3 3v5h5" />
          </svg>
        </button>
      </div>
      <div className="infos" aria-label="Agent details">
        <div className="info">
          <span>Speech in</span>
          <b>Gemma</b>
          <small>Ollama · local</small>
        </div>
        <div className="info">
          <span>Voice out</span>
          <b>Browser</b>
          <small>en-IN</small>
        </div>
        <div className="info">
          <span>Latency</span>
          <b>{latency}</b>
          <small>agent turn</small>
        </div>
        <div className="info">
          <span>Lost sales</span>
          <b>{lost}</b>
          <small>Aashirvaad · wk</small>
        </div>
      </div>
      <div className="thread" aria-live="polite">
        {thread.map((t) =>
          t.kind === "msg" ? (
            <div
              key={t.id}
              id={
                t.role === "customer" ? "kc-last-customer-" + t.id : undefined
              }
              className={`msg ${t.role}`}
            >
              <span className="lbl">{t.label}</span>
              <span className="tx">{t.text}</span>
              {t.gloss ? <span className="gl">{t.gloss}</span> : null}
            </div>
          ) : t.kind === "event" ? (
            <div key={t.id} className={`event${t.ok ? " ok" : ""}`}>
              {t.text}
            </div>
          ) : (
            <div key={t.id} className="tool">
              <b>{t.name}</b>({t.args}) → <em>{t.result}</em>
            </div>
          )
        )}
        {restock ? (
          <div className="restock">
            <span>
              {restock.count} customers asked for Aashirvaad this week.
              {restock.message ? (
                <>
                  <br />
                  <small>{restock.message}</small>
                </>
              ) : null}
            </span>
            {restock.state === "started" || restock.state === "unavailable" ? (
              <a href={adminRestockUrl} target="_blank" rel="noreferrer">
                Open Restock page
              </a>
            ) : (
              <a
                href={adminRestockUrl}
                onClick={(e) => {
                  e.preventDefault()
                  onRestock()
                }}
              >
                {restock.state === "running" ? "Running…" : "Run restock check"}
              </a>
            )}
          </div>
        ) : null}
        <div ref={end} />
      </div>
      <div className="cfoot">
        <form
          className="crow"
          onSubmit={(e) => {
            e.preventDefault()
            const v = draft.trim()
            if (v) {
              onSend(v)
              setDraft("")
              ;(document.activeElement as HTMLElement | null)?.blur() // so the D, P, 1-3 keys work next
            }
          }}
        >
          <button
            className={`mic${held ? " on" : ""}`}
            type="button"
            aria-label="Hold to talk"
            title={
              micReady
                ? "Hold to talk"
                : "Hold to talk (needs microphone access)"
            }
            onPointerDown={onMicDown}
            onPointerUp={onMicUp}
            onPointerLeave={onMicUp}
          >
            {micIcon}
          </button>
          <label htmlFor="kcSay" className="sr">
            What the shopper says
          </label>
          <input
            id="kcSay"
            placeholder="Type what the shopper says…"
            autoComplete="off"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
          />
          <button className="send" type="submit" aria-label="Send">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </form>
        <p className="hint">
          <span>
            <span className="kbd">SPACE</span> hold to talk
          </span>
          <span>
            <span className="kbd">1</span>
            <span className="kbd">2</span>
            <span className="kbd">3</span> pick
          </span>
          <span>
            <span className="kbd">#</span> remove last
          </span>
          <span>
            <span className="kbd">C</span> clear
          </span>
          <span>
            <span className="kbd">D</span> owner ok
          </span>
          <span>
            <span className="kbd">P</span> pay
          </span>
          <span>
            <span className="kbd">R</span> new bill
          </span>
        </p>
      </div>
    </section>
  )
}
