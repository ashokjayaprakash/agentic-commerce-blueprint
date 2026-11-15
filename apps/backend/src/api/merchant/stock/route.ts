import type { MedusaRequest, MedusaResponse } from "@medusajs/framework/http"
import { loadShop } from "../../../lib/kirana/catalog"
import { resolveItem } from "../../../lib/kirana/resolve"
import { fillerWords } from "../../../lib/restock/fixtures"

/** GET /merchant/stock?q=<text>&qty=<n> -> { resolution: ok | choice | out | none, matches[], substitute?, confirm? } */
export async function GET(req: MedusaRequest, res: MedusaResponse) {
  const q = typeof req.query.q === "string" ? req.query.q.trim() : ""
  if (!q) {
    res.status(400).json({ type: "invalid_request", message: "q is required" })
    return
  }
  const qty = Number(req.query.qty)
  const shop = await loadShop(req.scope)
  res.json(resolveItem(q, shop, Number.isFinite(qty) && qty > 0 ? qty : undefined, fillerWords()))
}
