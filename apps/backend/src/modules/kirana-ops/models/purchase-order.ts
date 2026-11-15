import { model } from "@medusajs/framework/utils"

// One order to one distributor (TRD 6.3). Money in rupees.
const PurchaseOrder = model.define("purchase_order", {
  id: model.id({ prefix: "po" }).primaryKey(),
  run_id: model.text(),
  distributor_id: model.text(),
  lines: model.json(),
  total: model.float(),
  delivery_date: model.dateTime(),
  payment_terms: model.text(),
  status: model.enum(["proposed", "awaiting_distributor", "placed", "rejected", "declined"]).default("proposed"),
})

export default PurchaseOrder
