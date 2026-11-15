import { model } from "@medusajs/framework/utils"

const AuditEvent = model.define("audit_event", {
  id: model.id({ prefix: "aud" }).primaryKey(),
  ts: model.dateTime(),
  request_id: model.text().nullable(),
  principal_type: model.text(),
  agent_client_id: model.text().nullable(),
  customer_id: model.text().nullable(),
  action: model.text(),
  resource: model.text(),
  outcome: model.text(),
  detail: model.json().nullable(),
})

export default AuditEvent
