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

/** A restock run as the page shows it (from /api/counter and the worker's `kc.events` restock message). */
export type RestockRun = {
  run_id: string
  status: string
  summary_text: string | null
  summary_speech: string | null
  distributor_a_url: string | null
  result: { totals?: { total: number } } | null
  purchase_orders: Array<{ distributor_id: string; total: number; status: string }>
}

export type RestockCard = {
  count: number
  /** idle: not started; running: asked for a run or the run is working; otherwise the run's status */
  state: "idle" | "running" | "failed"
  run?: RestockRun
  message?: string
}

const STATUS: Record<string, string> = {
  collecting: "Collecting quotes",
  negotiating: "Negotiating with the distributors",
  deciding: "Deciding",
  awaiting_approval: "Waiting for your approval",
  placed: "Orders placed",
  cancelled: "Cancelled",
}
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`

type Props = {
  thread: ThreadItem[]
  restock: RestockCard | null
  adminRestockUrl: string
  timer: string
  latency: string
  lost: number
  sarvam: boolean
  held: boolean
  micReady: boolean
  onMicDown: () => void
  onMicUp: () => void
  onSend: (text: string) => void
  onRestart: () => void
  onRestock: () => void
  onApprove: () => void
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
  sarvam,
  held,
  micReady,
  onMicDown,
  onMicUp,
  onSend,
  onRestart,
  onRestock,
  onApprove,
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
          <b>{sarvam ? "Saaras" : "Gemma"}</b>
          <small>{sarvam ? "Sarvam · ta-IN" : "Ollama · local"}</small>
        </div>
        <div className="info">
          <span>Voice out</span>
          <b>{sarvam ? "Bulbul" : "Browser"}</b>
          <small>{sarvam ? "Sarvam · kavitha" : "en-IN"}</small>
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
              {restock.run ? (
                <>
                  <br />
                  <b id="kc-restock-status">
                    {STATUS[restock.run.status] ?? restock.run.status}
                  </b>
                  {restock.run.status === "awaiting_approval" &&
                  restock.run.summary_text ? (
                    <pre className="rsum">{restock.run.summary_text}</pre>
                  ) : null}
                  {restock.run.status === "placed" ? (
                    <small>
                      {restock.run.purchase_orders.map((p) => (
                        <span key={p.distributor_id}>
                          <br />
                          PO {p.distributor_id}: {inr(p.total)} {p.status}
                        </span>
                      ))}
                      <br />
                      Total {inr(restock.run.result?.totals?.total ?? 0)}
                    </small>
                  ) : null}
                </>
              ) : null}
            </span>
            <span className="rlinks">
              {!restock.run && restock.state !== "running" ? (
                <a
                  href={adminRestockUrl}
                  onClick={(e) => {
                    e.preventDefault()
                    onRestock()
                  }}
                >
                  Run restock check
                </a>
              ) : null}
              {restock.state === "running" && !restock.run ? "Starting…" : null}
              {restock.run?.status === "awaiting_approval" ? (
                <button id="kc-approve" className="appr" onClick={onApprove}>
                  Approve
                </button>
              ) : null}
              {restock.run || restock.state === "failed" ? (
                <a href={adminRestockUrl} target="_blank" rel="noreferrer">
                  Admin Restock page
                </a>
              ) : null}
              {restock.run?.distributor_a_url ? (
                <a
                  href={restock.run.distributor_a_url}
                  target="_blank"
                  rel="noreferrer"
                >
                  Distributor A page
                </a>
              ) : null}
            </span>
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
