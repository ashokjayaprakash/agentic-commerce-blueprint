import { NextRequest, NextResponse } from "next/server"

/**
 * Proxy to one distributor agent's console API (TRD 16.2/16.4), so the agent key stays on the server.
 * GET -> the agent's `/console` (current run only). POST {action:"chat", text, to:"agent"|"merchant"} -> `/console/chat`;
 * POST {action:"order", task_id, approve, reason?} -> `/console/orders/:id/decision`.
 */
const urlOf = (id: string) =>
  Object.fromEntries(
    (process.env.SUPPLIER_AGENT_URLS ?? "").split(",").map((p) => p.split("=") as [string, string])
  )[id]

const call = async (id: string, path: string, init?: RequestInit) => {
  const base = urlOf(id)
  if (!base) return NextResponse.json({ error: "unknown distributor" }, { status: 404 })
  try {
    const res = await fetch(`${base}${path}`, {
      ...init,
      headers: { "content-type": "application/json", "x-agent-key": process.env.AGENT_FIRST_PARTY_KEY ?? "" },
      cache: "no-store",
    })
    return NextResponse.json(await res.json(), { status: res.status })
  } catch {
    return NextResponse.json({ error: "the distributor agent is not reachable" }, { status: 502 })
  }
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return call((await params).id, "/console")
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const body = (await req.json().catch(() => ({}))) as { action?: string; text?: string; to?: string; task_id?: string; approve?: boolean; reason?: string }
  const { id } = await params
  if (body.action === "chat") return call(id, "/console/chat", { method: "POST", body: JSON.stringify({ text: body.text, to: body.to }) })
  if (body.action === "order")
    return call(id, `/console/orders/${encodeURIComponent(body.task_id ?? "")}/decision`, { method: "POST", body: JSON.stringify({ approve: body.approve === true, reason: body.reason }) })
  return NextResponse.json({ error: "unknown action" }, { status: 400 })
}
