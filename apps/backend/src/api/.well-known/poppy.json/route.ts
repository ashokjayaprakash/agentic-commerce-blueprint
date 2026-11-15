import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { PUBLIC_ORIGIN } from "../../../lib/better-auth"
import { storyline } from "../../../lib/storyline"

// Poppy 0.2 discovery document (PAP-1). organization.domain carries the port
// in local mode so it equals the serving host.
export async function GET(_req: MedusaRequest, res: MedusaResponse) {
  res.setHeader("Cache-Control", "max-age=300")
  res.json({
    protocol_version: "0.2",
    organization: { name: storyline.brand.storeName, domain: new URL(PUBLIC_ORIGIN).host },
    auth: {
      issuer: `${PUBLIC_ORIGIN}/oauth`,
      direct: { scopes: ["cart.write", "checkout.complete", "profile.read"] },
      custom_scopes: {
        "cart.write": "Create and update your shopping carts",
        "checkout.complete": "Place orders you approve",
        "profile.read": "Read your name, email and default address",
      },
    },
    apis: [
      {
        type: "openapi",
        url: `${PUBLIC_ORIGIN}/poppy/openapi.json`,
        description:
          "Search products, propose and place orders. Orders are proposed for the user to approve.",
      },
    ],
    extensions: {
      operations: { version: "1", endpoint: `${PUBLIC_ORIGIN}/poppy/operations` },
    },
  })
}
