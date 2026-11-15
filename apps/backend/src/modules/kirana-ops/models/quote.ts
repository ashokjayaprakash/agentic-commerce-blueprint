import { model } from "@medusajs/framework/utils"

// One price from a distributor or a counter from the agent (TRD 6.3). `sent_by` is the TRD's `from`, renamed
// because `from` is an SQL keyword.
const Quote = model.define("quote", {
  id: model.id({ prefix: "quote" }).primaryKey(),
  run_id: model.text(),
  distributor_id: model.text(),
  variant_id: model.text(),
  round: model.number().default(0),
  unit_price: model.float(),
  delivery_date: model.dateTime(),
  scheme: model.text().nullable(),
  credit_days: model.number().default(0),
  kind: model.enum(["offer", "counter", "upsell"]),
  sent_by: model.enum(["distributor", "agent"]),
})

export default Quote
