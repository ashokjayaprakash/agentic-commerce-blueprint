import { NextResponse } from "next/server"

import { retrieveCustomer } from "@lib/data/customer"

export const dynamic = "force-dynamic"

/** Who is signed in to the store, for the "Signed in as" label. */
export async function GET() {
  const customer = await retrieveCustomer().catch(() => null)
  return NextResponse.json(customer ? { firstName: customer.first_name || customer.email } : null)
}
