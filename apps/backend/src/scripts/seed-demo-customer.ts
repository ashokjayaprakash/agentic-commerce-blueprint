import { ExecArgs } from "@medusajs/framework/types"
import { MedusaError, Modules } from "@medusajs/framework/utils"
import {
  createCustomersWorkflow,
  updateCustomersWorkflow,
  createCustomerAddressesWorkflow,
} from "@medusajs/medusa/core-flows"

// Test shopper (local app only); matches .claude/skills/boot-and-test/SKILL.md.
const EMAIL = "e2e-shopper@blueprint.test"
const PASSWORD = "e2e-5d3183cdd847"

const ADDRESS = {
  first_name: "Maya",
  last_name: "Weber",
  address_1: "Torstraße 12",
  city: "Berlin",
  postal_code: "10119",
  country_code: "de",
  is_default_shipping: true,
  is_default_billing: true,
}

export default async function seedDemoCustomer({ container }: ExecArgs) {
  const customerService = container.resolve(Modules.CUSTOMER)
  const authService = container.resolve(Modules.AUTH)

  // 1. Customer (reuse one PDA's sign-in may already have created)
  const [existing] = await customerService.listCustomers({ email: EMAIL })
  let customerId: string
  if (existing) {
    customerId = existing.id
    await updateCustomersWorkflow(container).run({
      input: {
        selector: { id: customerId },
        update: { first_name: "Maya", last_name: "Weber", has_account: true },
      },
    })
  } else {
    const { result } = await createCustomersWorkflow(container).run({
      input: {
        customersData: [
          { email: EMAIL, first_name: "Maya", last_name: "Weber", has_account: true },
        ],
      },
    })
    customerId = result[0].id
  }
  console.log(`[seed-demo-customer] customer ${customerId}`)

  // 2. Default shipping + billing address
  const addresses = await customerService.listCustomerAddresses({ customer_id: customerId })
  const hasAddress = addresses.some(
    (a) => a.address_1 === ADDRESS.address_1 && a.postal_code === ADDRESS.postal_code
  )
  if (!hasAddress) {
    await createCustomerAddressesWorkflow(container).run({
      input: { addresses: [{ ...ADDRESS, customer_id: customerId }] },
    })
    console.log("[seed-demo-customer] address created")
  } else {
    console.log("[seed-demo-customer] address exists")
  }

  // 3. emailpass auth identity linked to the customer actor
  const identities = await authService.listProviderIdentities({
    provider: "emailpass",
    entity_id: EMAIL,
  })
  if (identities.length) {
    console.log("[seed-demo-customer] auth identity exists")
    return
  }
  const { success, authIdentity, error } = await authService.register("emailpass", {
    body: { email: EMAIL, password: PASSWORD },
  } as never)
  if (!success || !authIdentity) {
    throw new MedusaError(
      MedusaError.Types.UNEXPECTED_STATE,
      `emailpass register failed: ${error}`
    )
  }
  await authService.updateAuthIdentities({
    id: authIdentity.id,
    app_metadata: { customer_id: customerId },
  })
  console.log("[seed-demo-customer] auth identity created")
}
