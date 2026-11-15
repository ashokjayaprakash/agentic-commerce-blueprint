import { AccessToken } from "livekit-server-sdk"
import { NextRequest, NextResponse } from "next/server"

/**
 * Join token for the counter's voice room (TRD 8.1). The room is one per counter session; the voice worker joins it
 * automatically. Server-side env only: LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET (dev server: devkey/secret).
 */
export async function GET(req: NextRequest) {
  const url = process.env.LIVEKIT_URL ?? "ws://localhost:7880"
  const apiKey = process.env.LIVEKIT_API_KEY ?? "devkey"
  const apiSecret = process.env.LIVEKIT_API_SECRET ?? "secret"

  const room =
    req.nextUrl.searchParams.get("room") ??
    `counter-${crypto.randomUUID().slice(0, 8)}`
  const identity = `counter-${crypto.randomUUID().slice(0, 8)}`

  const token = new AccessToken(apiKey, apiSecret, { identity, ttl: "2h" })
  token.addGrant({
    roomJoin: true,
    room,
    canPublish: true,
    canPublishData: true,
    canSubscribe: true,
  })

  return NextResponse.json({ token: await token.toJwt(), url, room, identity })
}
