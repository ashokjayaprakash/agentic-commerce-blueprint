import { NextResponse } from "next/server"

import { PolicyRefusal } from "@lib/ai/policy"
import { confirmPurchase } from "@lib/ai/tools"
import { UcpError } from "@lib/ai/ucp-client"
import { sessionFromRequest } from "@lib/ai/wallet"

/** Host-side completion after the Pay click. The model has no route to this. */
export async function POST() {
  const { session } = await sessionFromRequest()
  try {
    return NextResponse.json(await confirmPurchase({ session, countryCode: "" }))
  } catch (error) {
    if (error instanceof PolicyRefusal) return NextResponse.json(error.toResult(), { status: 402 })
    if (error instanceof UcpError) return NextResponse.json({ error: error.code, message: error.message }, { status: 422 })
    console.error("[assistant] purchase failed:", error instanceof Error ? error.name : "unknown")
    return NextResponse.json({ error: "purchase_failed" }, { status: 500 })
  }
}
