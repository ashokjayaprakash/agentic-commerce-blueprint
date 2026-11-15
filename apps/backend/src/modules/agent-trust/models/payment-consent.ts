import { model } from "@medusajs/framework/utils"

const PaymentConsent = model.define("payment_consent", {
  id: model.id({ prefix: "pcon" }).primaryKey(),
  principal_type: model.text(),
  agent_client_id: model.text().nullable(),
  customer_email: model.text(),
  payment_method_ref: model.text(),
  spt_id: model.text().nullable(),
  amount_minor: model.number(),
  currency: model.text(),
  checkout_ref: model.text(),
  order_id: model.text().nullable(),
  status: model.enum(["granted", "used", "cleared"]).default("granted"),
})

export default PaymentConsent
