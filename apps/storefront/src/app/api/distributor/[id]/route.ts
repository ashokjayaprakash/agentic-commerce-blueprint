import { NextRequest, NextResponse } from "next/server"

/**
 * Proxy to one distributor agent's console API (TRD 16.2/16.4), so the agent key stays on the server.
 * GET -> the agent's `/console`; POST {task_id, offers?} -> `/console/tasks/:id/approve`.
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
  const body = (await req.json().catch(() => ({}))) as { task_id?: string; offers?: unknown }
  return call((await params).id, `/console/tasks/${encodeURIComponent(body.task_id ?? "")}/approve`, {
    method: "POST",
    body: JSON.stringify({ offers: body.offers }),
  })
}
