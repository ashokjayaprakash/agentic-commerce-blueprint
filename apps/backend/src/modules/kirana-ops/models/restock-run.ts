import { model } from "@medusajs/framework/utils"

// One restock check (TRD 6.3). `items`, `decisions` hold the engine output; `a_token` opens Distributor A's page.
const RestockRun = model.define("restock_run", {
  id: model.id({ prefix: "run" }).primaryKey(),
  status: model
    .enum(["collecting", "negotiating", "deciding", "awaiting_approval", "placed", "cancelled"])
    .default("collecting"),
  a_token: model.text().nullable(),
  auto_reply_a: model.boolean().default(true),
  approved_at: model.dateTime().nullable(),
  items: model.json().nullable(),
  decisions: model.json().nullable(),
  summary_text: model.text().nullable(),
  summary_speech: model.text().nullable(),
})

export default RestockRun
