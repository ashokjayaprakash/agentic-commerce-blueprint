import { model } from "@medusajs/framework/utils"

// One row per customer request the shop could not serve (TRD 6.3).
const LostSale = model.define("lost_sale", {
  id: model.id({ prefix: "lost" }).primaryKey(),
  variant_id: model.text(),
  requested_text: model.text(),
  qty: model.number().default(1),
  substitute_variant_id: model.text().nullable(),
  cart_id: model.text().nullable(),
  ts: model.dateTime(),
})

export default LostSale
