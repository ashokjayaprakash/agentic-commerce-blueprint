import { model } from "@medusajs/framework/utils"

// A DPoP-bound Session Token. Only the SHA-256 of the token is stored.
const PoppyToken = model.define("poppy_token", {
  id: model.id({ prefix: "ptok" }).primaryKey(),
  token_hash: model.text().index(),
  session_id: model.text(),
  jkt: model.text(),
  scope: model.text().default(""),
  expires_at: model.dateTime(),
})

export default PoppyToken
