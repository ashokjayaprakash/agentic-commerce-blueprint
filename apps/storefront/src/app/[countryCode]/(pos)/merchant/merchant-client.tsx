"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import "./merchant.css"

type Summary = {
  sales_today: number
  bills_today: number
  missed_asks: number
  restock_items: { sku: string; title: string; days_left: number | null }[]
  open_approvals: number
  period_days: number
  period_spend: number
  spending_limit: number
  approval_above: number
  reorder_days: number
}
type Decision = {
  sku: string
  title: string
  qty: number
  free_qty: number
  unit: string
  distributor_id: string
  distributor_name: string
  unit_price: number
  delivery_days: number
  line_total: number
  saving: number
  reason: string
}
type Quote = { distributor_id: string; sku: string; round: number; kind: string; sent_by: string; unit_price: number; delivery_date: string; scheme: string | null }
type Run = {
  run_id: string
  status: string
  created_at: string
  summary_text: string | null
  result: {
    decisions: Decision[]
    upsell: { title: string; total: number; accepted: boolean; reason: string } | null
    totals: { total: number; saving: number }
  } | null
  quotes: Quote[]
  purchase_orders: { id: string; distributor_id: string; total: number; delivery_date: string; status: string; reject_reason?: string | null }[]
  alternatives?: { for_po_id: string; distributor_id: string; distributor_name: string; lines: { sku?: string; title?: string; qty: number; unit_price?: number }[]; total: number }[]
  distributors?: { id: string; name: string; kind: string; console_url?: string; status: string }[]
  thread?: { distributor_id: string; from: "merchant" | "distributor"; text: string; at: string }[]
}
type AuditEvent = { id: string; ts: string; action: string; resource: string; agent_client_id: string | null; detail: Record<string, unknown> | null }
type Chat = { id: number; kind: "ag" | "me" | "ev" | "run"; text?: string; ok?: boolean }

const TERMINAL = ["awaiting_approval", "placed", "cancelled"]
const SALE = /checkout-sessions\/[^/]+\/complete/

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { cache: "no-store", ...init })
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) throw Object.assign(new Error(data.error ?? `${path}: ${res.status}`), { status: res.status })
  return data
}
const post = <T,>(body: object) => api<T>("/api/merchant", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
const get = <T,>(query: string) => api<T>(`/api/merchant?${query}`)

export function MerchantClient({ storeName, locale, currency }: { storeName: string; locale: string; currency: string }) {
  const money = useMemo(() => new Intl.NumberFormat(locale, { style: "currency", currency, maximumFractionDigits: 0 }), [locale, currency])
  const rs = (n: number) => money.format(n)

  const [mobile, setMobile] = useState(false)
  const [debug, setDebug] = useState(false)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [run, setRun] = useState<Run | null>(null)
  const [chat, setChat] = useState<Chat[]>([])
  const [working, setWorking] = useState<string | null>(null)
  const [panel, setPanel] = useState(false)
  const [modal, setModal] = useState(false)
  const [audit, setAudit] = useState<AuditEvent[]>([])
  const [input, setInput] = useState("")
  const [flash, setFlash] = useState<string | null>(null)
  const nextId = useRef(1)
  const since = useRef<string | null>(null)
  const spoken = useRef<string | null>(null)
  const told = useRef(new Set<string>())
  const ct = useRef<HTMLDivElement>(null)

  const add = useCallback((kind: Chat["kind"], text?: string, ok?: boolean) => {
    setChat((c) => [...c, { id: nextId.current++, kind, text, ok }])
  }, [])
  const ag = useCallback((t: string) => add("ag", t), [add])
  useEffect(() => {
    ct.current?.scrollTo({ top: 1e6 })
  }, [chat, working, run])

  const loadSummary = useCallback(async () => {
    const s = await get<Summary>("action=summary")
    setSummary(s)
    return s
  }, [])
  const poke = (id: string) => {
    setFlash(id)
    setTimeout(() => setFlash(null), 1300)
  }

  // First load: the brief, the latest run if it still needs the owner, and the audit baseline.
  useEffect(() => {
    const m = new URLSearchParams(window.location.search).get("mobile") === "1"
    setMobile(m)
    void (async () => {
      try {
        const s = await loadSummary()
        const latest = (await get<{ run: Run | null }>("action=latest")).run
        const last = (await get<{ events: AuditEvent[] }>("action=audit")).events.at(-1)
        since.current = last?.ts ?? new Date().toISOString()
        const skus = s.restock_items.map((i) => `${i.title} (${i.days_left} days)`).join(", ")
        ag(
          `${rs(s.sales_today)} from ${s.bills_today} bills today. ${s.missed_asks} missed asks in the last ${s.period_days} days. ` +
            (s.restock_items.length ? `Running low (${s.reorder_days} days or less): ${skus}.` : "Nothing is running low.")
        )
        if (latest && latest.status !== "placed" && latest.status !== "cancelled") {
          setRun(latest)
          add("run")
          setPanel(true)
        }
      } catch (e) {
        ag(`Could not load the brief: ${String(e)}`)
      }
    })()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Poll the run while it works. One chat line per outage, not one per poll; stop if the run is gone (demo reset).
  const pollDown = useRef(false)
  useEffect(() => {
    const pending = run?.purchase_orders.some((p) => p.status === "awaiting_distributor")
    if (!run || run.status === "cancelled" || (run.status === "placed" && !pending)) return
    const t = setInterval(() => {
      get<Run>(`action=run&run_id=${run.run_id}`)
        .then((r) => {
          if (pollDown.current) ag("Backend is back.")
          pollDown.current = false
          setRun(r)
        })
        .catch((e: Error & { status?: number }) => {
          if (e.status === 404) {
            clearInterval(t)
            setRun(null)
            setPanel(false)
            setWorking(null)
            ag("That restock run no longer exists (the demo was reset). Run a new restock check.")
          } else if (!pollDown.current) {
            pollDown.current = true
            ag(`Can't reach the backend (${e.message}). Retrying…`)
          }
        })
    }, 1000)
    return () => clearInterval(t)
  }, [run, ag])

  // React when the run reaches a stopping point.
  useEffect(() => {
    if (!run) return
    const key = `${run.run_id}:${run.status}`
    if (!TERMINAL.includes(run.status) || spoken.current === key) return
    spoken.current = key
    setWorking(null)
    if (run.status === "awaiting_approval") {
      if (run.summary_text) ag(run.summary_text)
    } else if (run.status === "placed") {
      ag(`Done. ${run.purchase_orders.length} orders placed.`)
      void loadSummary()
      poke("cApprove")
    }
  }, [run, ag, loadSummary])

  // Tell the owner once when a distributor rejects an order.
  useEffect(() => {
    for (const p of run?.purchase_orders ?? []) {
      if (p.status !== "rejected" || told.current.has(p.id)) continue
      told.current.add(p.id)
      ag(`${run?.distributors?.find((d) => d.id === p.distributor_id)?.name ?? p.distributor_id} rejected the order${p.reject_reason ? `: ${p.reject_reason}` : "."}`)
    }
  }, [run, ag])

  // Live counter events and the brief numbers.
  useEffect(() => {
    const t = setInterval(() => {
      if (!since.current) return
      get<{ events: AuditEvent[] }>(`action=audit&since=${encodeURIComponent(since.current)}`)
        .then(({ events }) => {
          if (!events.length) return
          since.current = events.at(-1)!.ts
          setAudit((a) => [...a, ...events].slice(-40))
          for (const e of events) {
            if (e.action === "lost_sale.logged") {
              add("ev", `Missed ask · ${String(e.detail?.text ?? e.resource)}${e.detail?.reason ? ` · ${String(e.detail.reason)}` : ""}`)
              poke("cMissed")
            } else if (e.action === "POST" && SALE.test(e.resource)) {
              add("ev", "Sale completed at the counter", true)
              poke("cSales")
            }
          }
          if (events.some((e) => e.action === "lost_sale.logged" || (e.action === "POST" && SALE.test(e.resource)))) void loadSummary()
        })
        .catch(() => undefined)
    }, 3000)
    return () => clearInterval(t)
  }, [add, loadSummary])

  const start = async () => {
    if (working || (run && !TERMINAL.includes(run.status))) return
    add("me", "Run restock check")
    setWorking("Asking distributors")
    setPanel(true)
    try {
      const { run_id } = await post<{ run_id: string }>({ action: "restock" })
      setRun(await get<Run>(`action=run&run_id=${run_id}`))
      add("run")
    } catch (e) {
      setWorking(null)
      ag(`Could not start the restock check: ${String(e)}`)
    }
  }

  const approve = async () => {
    if (!run) return
    setModal(false)
    setWorking("Placing orders")
    try {
      const done = await post<Run>({ action: "approve", run_id: run.run_id })
      setRun(done)
    } catch (e) {
      setWorking(null)
      ag(`Approval failed: ${String(e)}`)
    }
  }

  const send = async (e: React.FormEvent) => {
    e.preventDefault()
    const t = input.trim()
    if (!t || working) return
    setInput("")
    add("me", t)
    const history = [...chat.filter((c) => c.kind === "ag" || c.kind === "me"), { kind: "me" as const, text: t }]
      .map((c) => ({ role: c.kind === "me" ? "user" : "assistant", content: c.text ?? "" }))
    setWorking("Thinking")
    try {
      const out = await post<{ reply: string; run_id?: string }>({ action: "chat", messages: history, run_id: run?.run_id })
      if (out.reply) ag(out.reply)
      if (out.run_id) {
        setRun(await get<Run>(`action=run&run_id=${out.run_id}`))
        add("run")
        setPanel(true)
      }
    } catch (err) {
      ag(`The assistant could not answer: ${err instanceof Error ? err.message : String(err)}`)
    } finally {
      setWorking(null)
    }
  }

  // Negotiation panel data.
  const decisions = run?.result?.decisions ?? []
  const names = useMemo(() => {
    const m = new Map<string, string>()
    run?.distributors?.forEach((d) => m.set(d.id, d.name))
    decisions.forEach((d) => m.set(d.distributor_id, m.get(d.distributor_id) ?? d.distributor_name))
    return m
  }, [run, decisions])
  const dists = useMemo(() => {
    if (run?.distributors?.length) return run.distributors
    const ids = Array.from(new Set(run?.quotes.map((q) => q.distributor_id) ?? []))
    return ids.map((id) => ({
      id,
      name: names.get(id) ?? id,
      kind: "",
      status: run?.quotes.some((q) => q.distributor_id === id) ? "quoted" : "waiting",
    }))
  }, [run, names])
  const titleOf = (sku: string) => decisions.find((d) => d.sku === sku)?.title ?? summary?.restock_items.find((i) => i.sku === sku)?.title ?? sku
  const lines = (id: string): { us: boolean; text: string }[] => {
    if (run?.thread) return run.thread.filter((t) => t.distributor_id === id).map((t) => ({ us: t.from === "merchant", text: t.text }))
    return (run?.quotes ?? [])
      .filter((q) => q.distributor_id === id)
      .map((q) => ({
        us: q.sent_by !== "distributor",
        text: `${titleOf(q.sku)} · round ${q.round} · ${rs(q.unit_price)} · ${new Date(q.delivery_date).toLocaleDateString(locale)}${q.scheme ? ` · ${q.scheme}` : ""}`,
      }))
  }
  const latestOffer = (id: string, sku: string) =>
    (run?.quotes ?? []).filter((q) => q.distributor_id === id && q.sku === sku && q.sent_by === "distributor").sort((a, b) => b.round - a.round)[0]

  const total = run?.result?.totals.total ?? 0
  const limit = summary?.spending_limit ?? 0
  const orders = new Set(decisions.map((d) => d.distributor_id)).size
  const pct = limit ? Math.min(100, ((summary?.period_spend ?? 0) + total) / limit * 100) : 0
  const stripFlash = (id: string) => `chip${id === "cMissed" ? " attn" : ""}${flash === id ? " flash" : ""}`

  return (
    <div className={`mc${mobile ? " mobile" : ""}${debug ? " debug" : ""}`}>
      <header>
        <div className="brand">
          <svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect width="26" height="26" rx="7" fill="#002e6e" /><path d="M7 11v4M10 8.5v9M13 11v4M16 7v12M19 10.5v5" stroke="#00baf2" strokeWidth="2" strokeLinecap="round" /></svg>
          Kirana Commerce<small>Merchant Agent</small>
        </div>
        <div className="hctl">
          <a className="nav" href="counter">Counter</a>
          <a className="nav" href="?mobile=1">Mobile</a>
          <button className="switch" role="switch" aria-checked={debug} onClick={() => setDebug(!debug)}><span className="track" aria-hidden="true" />Debug</button>
        </div>
      </header>

      <div className="app">
        <main className="chatpane">
          <div className="mhead"><div className="cav" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#00baf2" strokeWidth="2.2" strokeLinecap="round"><path d="M4 10v4M8 7v10M12 10v4M16 5v14M20 9v6" /></svg></div><div><b>Merchant Agent</b><small>{storeName}</small></div></div>
          <div className="strip" aria-label="Today">
            <span className={stripFlash("cSales")}><b>{summary ? rs(summary.sales_today) : "-"}</b> today</span>
            <span className="chip" id="cBills"><b>{summary?.bills_today ?? "-"}</b> bills</span>
            <span className={stripFlash("cMissed")}><b>{summary?.missed_asks ?? "-"}</b> missed asks</span>
            <span className={stripFlash("cApprove")}><b>{summary?.open_approvals ?? "-"}</b> to approve</span>
          </div>
          <div className="ct" ref={ct} aria-live="polite">
            {summary && summary.restock_items.length > 0 && !run && (
              <div className="card">
                <span className="lbl">Needs restock</span>
                <div className="items">
                  {summary.restock_items.map((i) => (
                    <div className="it" key={i.sku}><div><b>{i.title}</b><small>{i.days_left} days left</small></div><span className={`pill ${(i.days_left ?? 99) <= 1 ? "p-bad" : "p-warn"}`}>{i.days_left} d</span></div>
                  ))}
                </div>
                <div className="btns"><button className="btn go" onClick={start}>Run restock check</button></div>
              </div>
            )}
            {chat.map((c) =>
              c.kind === "run" ? (
                run && (
                  <div key={c.id} className={`card${run.status === "awaiting_approval" ? " wait" : ""}`}>
                    <h3>{run.status === "placed" ? "Orders placed" : run.status === "awaiting_approval" ? "Waiting for your approval" : run.status === "cancelled" ? "Cancelled" : "Restock check running"}</h3>
                    {decisions.length > 0 && (
                      <div>
                        {decisions.map((d) => (
                          <div className="row" key={d.sku}>
                            <div><b>{d.title} × {d.qty}{d.free_qty ? ` +${d.free_qty} free` : ""}</b><small>{d.distributor_name} · {rs(d.unit_price)} each · {d.delivery_days} d · {d.reason}</small></div>
                            <span className="amt">{rs(d.line_total)}</span>
                          </div>
                        ))}
                        <div className="tot"><span>TOTAL</span><span className="big">{rs(total)}</span></div>
                      </div>
                    )}
                    {run.result?.totals.saving ? <span className="sub">Saving {rs(run.result.totals.saving)}</span> : null}
                    {run.result?.upsell && !run.result.upsell.accepted && <span className="sub">Declined upsell: {run.result.upsell.title} ({rs(run.result.upsell.total)}). {run.result.upsell.reason}</span>}
                    {run.result && summary && (
                      <div className="limit">
                        <div className="meter"><i style={{ width: `${pct}%` }} /></div>
                        <small><span>{rs(summary.period_spend)} spent + {rs(total)} · {summary.period_days}-day limit {rs(limit)}</span><span>approval above {rs(summary.approval_above)}</span></small>
                      </div>
                    )}
                    {run.purchase_orders.map((p) => (
                      <div className="row" key={p.id}><div><b>{names.get(p.distributor_id) ?? p.distributor_id}</b><small>{p.status === "rejected" && p.reject_reason ? `rejected: ${p.reject_reason}` : `delivery ${new Date(p.delivery_date).toLocaleDateString(locale)}`}</small></div><span className={`pill ${p.status === "placed" ? "p-ok" : p.status === "rejected" ? "p-bad" : "p-idle"}`}>{p.status === "awaiting_distributor" ? "awaiting distributor" : p.status}</span><span className="amt">{rs(p.total)}</span></div>
                    ))}
                    {(run.alternatives ?? []).map((a) => (
                      <div className="row" key={a.for_po_id}><div><b>Instead: {a.distributor_name}</b><small>{a.lines.map((l) => `${l.title ?? l.sku} × ${l.qty}`).join(", ")}</small></div><span className="amt">{rs(a.total)}</span></div>
                    ))}
                    <div className="btns">
                      {run.status === "awaiting_approval" && <button className="btn go" onClick={() => setModal(true)}>{run.alternatives?.length ? "Approve alternatives" : "Approve"}</button>}
                      <button className="btn" onClick={() => setPanel(!panel)}>Negotiation</button>
                    </div>
                  </div>
                )
              ) : c.kind === "ev" ? (
                <div key={c.id} className={`ev${c.ok ? " ok" : ""}`}>{c.text}</div>
              ) : (
                <div key={c.id} className={`pm ${c.kind === "ag" ? "ag" : "me"}`}>{c.text}</div>
              )
            )}
            {working && <div className="work"><span className="bars"><i /><i /><i /><i /></span>{working}</div>}
          </div>
          <div className="composer">
            <form onSubmit={send}>
              <label htmlFor="cinp" className="sr">Message the Merchant Agent</label>
              <input id="cinp" value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask your Merchant Agent…" autoComplete="off" />
              <button aria-label="Send"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
            </form>
          </div>
        </main>

        <aside className={`panel${panel ? " show" : ""}`} aria-label="Negotiation" aria-hidden={!panel}>
          <div className="phd"><b>Negotiation</b><button className="iconbtn" onClick={() => setPanel(false)} aria-label="Close"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg></button></div>
          <div className="pbody">
            {dists.map((d, i) => {
              const ms = lines(d.id)
              return (
                <section className="thread" key={d.id}>
                  <div className="thead">
                    <div className="av" style={{ background: i % 2 ? "var(--b)" : "var(--a)" }}>{d.name[0]}</div>
                    <div className="who"><b>{d.name}</b><small>{d.kind}</small></div>
                    <span className={`pill ${/place|confirm|accept/.test(d.status) ? "p-ok" : /wait|input|pending/.test(d.status) ? "p-warn" : "p-neg"}`}>{d.status}</span>
                  </div>
                  <div className="msgs">
                    {ms.length ? ms.map((m, k) => <div key={k} className={`m ${m.us ? "us" : i % 2 ? "b" : "a"}`}>{m.text}</div>) : <p className="empty">No messages yet.</p>}
                  </div>
                </section>
              )
            })}
            {!dists.length && <p className="empty">Run a restock check to start the negotiation.</p>}
            {decisions.length > 0 && (
              <section className="cmp show">
                <h4>Best offer per item</h4>
                <table className="tbl">
                  <thead><tr><th>Item</th>{dists.map((d) => <th key={d.id}>{d.name}</th>)}<th>Why</th></tr></thead>
                  <tbody>
                    {decisions.map((d) => (
                      <tr key={d.sku}>
                        <td>{d.title}</td>
                        {dists.map((x) => {
                          if (x.id === d.distributor_id) {
                            // Picked cell: the final (bargained) price, with the offer it came from struck through.
                            const day = new Date(new Date(run!.created_at).setHours(0, 0, 0, 0) + d.delivery_days * 864e5).toDateString()
                            const o = (run?.quotes ?? []).find((q) => q.distributor_id === x.id && q.sku === d.sku && q.round === 0 && new Date(q.delivery_date).toDateString() === day)
                            return <td key={x.id} className="pick">{o && o.unit_price > d.unit_price && <s>{rs(o.unit_price)}</s>} {rs(d.unit_price)}<small>{new Date(day).toLocaleDateString(locale)}{o?.scheme ? ` · ${o.scheme}` : ""}</small></td>
                          }
                          const o = latestOffer(x.id, d.sku)
                          return <td key={x.id}>{o ? rs(o.unit_price) : "-"}{o && <small>{new Date(o.delivery_date).toLocaleDateString(locale)}{o.scheme ? ` · ${o.scheme}` : ""}</small>}</td>
                        })}
                        <td><small>{d.reason}</small></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            )}
            <section className="audit"><span className="lbl">Audit log</span>
              <div className="log">{audit.map((e) => <div key={e.id}><time>{new Date(e.ts).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })}</time><span><b>{e.agent_client_id ?? "-"}</b> {e.action} {e.resource}</span></div>)}</div>
            </section>
          </div>
        </aside>
      </div>

      <div className={`modal${modal ? " show" : ""}`} role="dialog" aria-modal="true">
        <div className="mbox">
          <h3>{run?.alternatives?.length ? `Place ${run.alternatives.length} alternative orders for ${rs(run.alternatives.reduce((n, a) => n + a.total, 0))}?` : `Place ${orders} orders for ${rs(total)}?`}</h3>
          {mobile ? (
            <>
              <button className="fp" aria-label="Fingerprint" onClick={approve}>
                <svg width="38" height="38" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true"><path d="M12 11v4M8.5 9.5a4 4 0 0 1 7 2.5v2M7 14.5v-2a5 5 0 0 1 .4-2M17 17.5c.3-1 .5-2.2.5-3.5M9.5 19.5c1-1.4 1.5-3 1.5-4.5M14.5 20c.4-.8.7-1.6.9-2.5M5 12a7 7 0 0 1 12.5-4.3" /></svg>
              </button>
              <p className="sub" style={{ margin: 0 }}>Touch the fingerprint sensor</p>
              <div className="btns"><button className="btn" onClick={() => setModal(false)}>Cancel</button></div>
            </>
          ) : (
            <div className="btns"><button className="btn" onClick={() => setModal(false)}>Cancel</button><button className="btn go" onClick={approve}>Approve</button></div>
          )}
        </div>
      </div>
    </div>
  )
}
