"use client"

import { useCallback, useEffect, useRef, useState } from "react"

import "../../merchant/merchant.css"

type Line = { context_id: string; from: "merchant" | "distributor" | "you" | "agent"; text: string; at: string }
type OrderTask = { id: string; state: string; po?: { po_id: string; total: number; delivery_date: string; lines: { sku: string; qty: number; unit_price: number; free_qty?: number }[] } }
type Console = {
  distributor: { id: string; name: string; kind: string; terms: string; poNeedsApproval: boolean }
  context_id: string | null
  tasks: OrderTask[]
  thread: Line[]
  orders: { order_ref: string; total: number }[]
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`

const post = (id: string, body: Record<string, unknown>) =>
  fetch(`/api/distributor/${id}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })

const PoCard = ({ id, task, onDone }: { id: string; task: OrderTask; onDone: () => void }) => {
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const po = task.po
  const decide = async (approve: boolean) => {
    setBusy(true)
    await post(id, { action: "order", task_id: task.id, approve, reason })
    setBusy(false)
    onDone()
  }
  return (
    <div className="card wait">
      <span className="lbl">Purchase order to approve</span>
      <div className="items">
        {po?.lines.map((l) => (
          <div className="it" key={l.sku}>
            <div>
              <b>{l.sku}</b>
              <small>
                {l.qty}
                {l.free_qty ? ` (+${l.free_qty} free)` : ""} at {inr(l.unit_price)}
              </small>
            </div>
            <span className="amt">{inr(l.qty * l.unit_price)}</span>
          </div>
        ))}
      </div>
      <div className="tot">
        <span>TOTAL</span>
        <span className="big">{inr(po?.total ?? 0)}</span>
      </div>
      <input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Reason, needed to reject"
        aria-label="Reason for rejecting"
        style={{ height: 38, border: "1px solid var(--line2)", borderRadius: 9, padding: "0 10px", font: "inherit" }}
      />
      <div className="btns">
        <button className="btn go" disabled={busy} onClick={() => void decide(true)}>
          Approve
        </button>
        <button className="btn" disabled={busy || !reason.trim()} onClick={() => void decide(false)}>
          Reject
        </button>
      </div>
    </div>
  )
}

export const DistributorConsole = ({ id }: { id: string }) => {
  const [data, setData] = useState<Console | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState("")
  const [to, setTo] = useState<"agent" | "merchant">("agent")
  const [sending, setSending] = useState(false)
  const end = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    const res = await fetch(`/api/distributor/${id}`, { cache: "no-store" }).catch(() => null)
    if (res?.ok) {
      setData((await res.json()) as Console)
      setError(null)
    } else setError("This distributor agent is not reachable.")
  }, [id])

  useEffect(() => {
    void load()
    const t = setInterval(() => void load(), 2000)
    return () => clearInterval(t)
  }, [load])

  const lines = data?.thread.length ?? 0
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [lines])

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim() || sending) return
    setSending(true)
    const res = await post(id, { action: "chat", text, to })
    setSending(false)
    if (res.ok) setText("")
    else setError(((await res.json().catch(() => ({}))) as { message?: string }).message ?? "Could not send.")
    void load()
  }

  if (!data) return <p className="mt-10 text-center text-gray-600">{error ?? "Loading…"}</p>
  const d = data.distributor
  const waiting = data.tasks.filter((t) => t.state === "waiting_approval")
  const label = (l: Line) => (l.from === "merchant" ? "Murugan Stores" : l.from === "you" ? "You" : l.from === "agent" ? "Your agent" : `${d.name} agent`)
  return (
    <div className="mc mobile">
      <div className="mhead">
        <div className="cav" aria-hidden="true">
          {d.name[0]}
        </div>
        <div>
          <b>{d.name}</b>
          <small>
            {d.kind === "local" ? "Local distributor" : "Wholesaler"} · {d.terms}
            {data.context_id ? ` · run ${data.context_id.slice(-6)}` : ""}
          </small>
        </div>
      </div>
      <div className="app">
        <main className="chatpane">
          <div className="ct" aria-live="polite">
            {!data.context_id && <div className="pm ag">No restock run yet. Murugan Stores will message you when it starts one.</div>}
            {data.thread.map((l, i) => (
              <div key={i} className={`pm ${l.from === "merchant" || l.from === "agent" ? "ag" : "me"}`}>
                <div className="lbl" style={{ color: "inherit", opacity: 0.7 }}>
                  {label(l)}
                </div>
                {l.text}
              </div>
            ))}
            {waiting.map((t) => (
              <PoCard key={t.id} id={id} task={t} onDone={() => void load()} />
            ))}
            {data.orders.map((o) => (
              <div className="ev ok" key={o.order_ref}>
                Order {o.order_ref} confirmed · {inr(o.total)}
              </div>
            ))}
            <div ref={end} />
          </div>
          {error && <p className="sub" style={{ color: "var(--bad)", padding: "0 20px" }}>{error}</p>}
          <div className="composer">
            <form onSubmit={(e) => void send(e)}>
              <label htmlFor="dinp" className="sr">
                Message
              </label>
              <input id="dinp" value={text} onChange={(e) => setText(e.target.value)} placeholder={to === "agent" ? "Ask your agent, or change a price or delivery day" : "Message to Murugan Stores"} autoComplete="off" />
              <select value={to} onChange={(e) => setTo(e.target.value as "agent" | "merchant")} aria-label="Send to" style={{ border: "none", background: "transparent", font: "inherit", color: "var(--accent)" }}>
                <option value="agent">My agent</option>
                <option value="merchant">Send to Murugan Stores</option>
              </select>
              <button type="submit" disabled={sending || !data.context_id} aria-label="Send">
                ➤
              </button>
            </form>
          </div>
        </main>
      </div>
    </div>
  )
}
