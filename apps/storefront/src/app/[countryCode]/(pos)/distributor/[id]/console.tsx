"use client"

import { useCallback, useEffect, useState } from "react"

type Offer = { sku: string; unit_price: number; delivery_days: number; scheme?: string; kind: string }
type Task = { id: string; context_id: string; state: string; draft: Offer[]; deadline_at?: string }
type Console = {
  distributor: { id: string; name: string; kind: string; terms: string; approval: { requiresApproval: boolean; approvalTimeoutSec: number } }
  tasks: Task[]
  thread: Array<{ context_id: string; from: "merchant" | "distributor"; text: string; at: string }>
  orders: Array<{ order_ref: string; po_id: string; total: number; delivery_date: string; lines: Array<{ sku: string; qty: number; unit_price: number; free_qty?: number }> }>
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`

const ApproveCard = ({ id, task, onDone }: { id: string; task: Task; onDone: () => void }) => {
  const [offers, setOffers] = useState(task.draft)
  const [busy, setBusy] = useState(false)
  const set = (i: number, patch: Partial<Offer>) => setOffers((o) => o.map((x, j) => (j === i ? { ...x, ...patch } : x)))
  const approve = async () => {
    setBusy(true)
    await fetch(`/api/distributor/${id}`, { method: "POST", body: JSON.stringify({ task_id: task.id, offers }) })
    onDone()
  }
  return (
    <section className="rounded-lg border-2 border-amber-400 bg-amber-50 p-4">
      <h2 className="font-semibold">Drafted quote waiting for you</h2>
      {task.deadline_at ? (
        <p className="mb-2 text-xs text-gray-600">
          If you do not answer by {new Date(task.deadline_at).toLocaleTimeString()}, the agent sends its own quote.
        </p>
      ) : null}
      {offers.map((o, i) => (
        <div key={`${o.sku}-${i}`} className="mb-2 rounded bg-white p-2 text-sm">
          <div className="mb-1 font-medium">{o.sku}</div>
          <div className="flex gap-2">
            <label className="flex-1 text-xs">
              Price
              <input type="number" className="w-full rounded border p-1" value={o.unit_price} onChange={(e) => set(i, { unit_price: Number(e.target.value) })} />
            </label>
            <label className="flex-1 text-xs">
              Days
              <input type="number" className="w-full rounded border p-1" value={o.delivery_days} onChange={(e) => set(i, { delivery_days: Number(e.target.value) })} />
            </label>
            <label className="flex-1 text-xs">
              Scheme
              <input className="w-full rounded border p-1" value={o.scheme ?? ""} onChange={(e) => set(i, { scheme: e.target.value })} />
            </label>
          </div>
        </div>
      ))}
      <button disabled={busy} onClick={approve} className="mt-2 w-full rounded bg-green-700 py-2 font-semibold text-white disabled:opacity-50">
        Approve and send
      </button>
    </section>
  )
}

export const DistributorConsole = ({ id }: { id: string }) => {
  const [data, setData] = useState<Console | null>(null)
  const [error, setError] = useState<string | null>(null)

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

  if (!data) return <p className="mt-10 text-center text-gray-600">{error ?? "Loading…"}</p>
  const waiting = data.tasks.filter((t) => t.state === "waiting_approval")
  return (
    <div className="mx-auto min-h-screen max-w-md space-y-4 bg-white p-4">
      <header>
        <h1 className="text-xl font-semibold">{data.distributor.name}</h1>
        <p className="text-sm text-gray-600">
          {data.distributor.kind === "local" ? "Local distributor" : "Wholesaler"} · {data.distributor.terms}
        </p>
      </header>
      {waiting.map((t) => (
        <ApproveCard key={t.id} id={id} task={t} onDone={() => void load()} />
      ))}
      <section>
        <h2 className="mb-1 font-semibold">Thread</h2>
        {data.thread.length ? (
          <ul className="space-y-1 text-sm">
            {data.thread.map((l, i) => (
              <li key={i} className={`rounded p-2 ${l.from === "merchant" ? "bg-gray-100" : "bg-blue-50"}`}>
                <span className="text-xs text-gray-500">
                  {l.from === "merchant" ? "Murugan Stores" : data.distributor.name} · {new Date(l.at).toLocaleTimeString()}
                </span>
                <div>{l.text}</div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No messages yet.</p>
        )}
      </section>
      <section>
        <h2 className="mb-1 font-semibold">Orders received</h2>
        {data.orders.length ? (
          <ul className="space-y-1 text-sm">
            {data.orders.map((o) => (
              <li key={o.order_ref} className="rounded border p-2">
                <div className="font-medium">
                  {o.order_ref} · {inr(o.total)}
                </div>
                <div className="text-xs text-gray-600">
                  {o.lines.map((l) => `${l.sku} x${l.qty}${l.free_qty ? ` (+${l.free_qty} free)` : ""} @ ${inr(l.unit_price)}`).join("; ")}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-500">No orders yet.</p>
        )}
      </section>
    </div>
  )
}
