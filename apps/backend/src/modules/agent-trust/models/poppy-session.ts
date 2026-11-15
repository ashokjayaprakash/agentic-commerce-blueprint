import { model } from "@medusajs/framework/utils"

// A Poppy Session: one client and one Poppy User ID; signed in to at most one account.
const PoppySession = model.define("poppy_session", {
  id: model.id({ prefix: "psess" }).primaryKey(),
  client_id: model.text(),
  user_id: model.text(),
  account_email: model.text().nullable(),
  customer_id: model.text().nullable(),
  scope: model.text().default(""),
  refresh_hash: model.text().nullable(),
  ended: model.boolean().default(false),
})

export default PoppySession
