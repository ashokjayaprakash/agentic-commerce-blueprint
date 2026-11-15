import { NextRequest, NextResponse } from "next/server"

import { UcpError, ucpGet, ucpPost } from "@lib/ai/ucp-client"

/**
 * Backend calls of the merchant console (TRD 16.4). Same pattern as /api/counter: the agent key and POS key stay in
 * this process. GET ?action=summary | run&run_id= | latest | audit&since= ; POST {action: "restock" | "approve" | "chat"}.
 */
const fail = (error: unknown) =>
  NextResponse.json(
    { error: error instanceof Error ? error.message : String(error) },
    { status: error instanceof UcpError ? error.status : 500 }
  )

/** The run view without the distributor A token (the console never needs it). */
const clean = (run: Record<string, unknown>) => {
  const { a_token: _token, ...rest } = run
  return rest
}

export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  try {
    switch (q.get("action")) {
      case "summary":
        return NextResponse.json((await ucpGet("/merchant/summary")).data)
      case "run":
        return NextResponse.json(
          clean((await ucpGet(`/merchant/restock/${encodeURIComponent(q.get("run_id") ?? "")}`)).data)
        )
      case "latest": {
        const { runs } = (await ucpGet("/merchant/restock")).data as { runs: { run_id: string }[] }
        if (!runs[0]) return NextResponse.json({ run: null })
        return NextResponse.json({ run: clean((await ucpGet(`/merchant/restock/${runs[0].run_id}`)).data) })
      }
      case "audit": {
        const since = q.get("since")
        return NextResponse.json((await ucpGet(`/merchant/audit${since ? `?since=${encodeURIComponent(since)}` : "?limit=1"}`)).data)
      }
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 })
    }
  } catch (error) {
    return fail(error)
  }
}

export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { action?: string; run_id?: string; messages?: unknown[] }
  try {
    switch (body.action) {
      case "restock":
        return NextResponse.json((await ucpPost("/merchant/restock", {})).data)
      case "chat":
        return NextResponse.json((await ucpPost("/merchant/chat", { messages: body.messages, run_id: body.run_id })).data)
      case "approve":
        return NextResponse.json(
          clean((await ucpPost(`/merchant/restock/${encodeURIComponent(body.run_id ?? "")}/approve`, {})).data)
        )
      default:
        return NextResponse.json({ error: "unknown action" }, { status: 400 })
    }
  } catch (error) {
    return fail(error)
  }
}
