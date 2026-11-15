import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { createCustomersWorkflow } from "@medusajs/medusa/core-flows"

/** AS-5: the Medusa customer for a Better Auth user, matched by email; created on first sign-in. */
export async function findOrCreateCustomer(
  container: MedusaContainer,
  email: string,
  name: string
): Promise<string> {
  const customers = container.resolve(Modules.CUSTOMER)
  const [existing] = await customers.listCustomers({ email })
  if (existing) return existing.id
  const { result } = await createCustomersWorkflow(container).run({
    input: { customersData: [{ email, first_name: name || undefined }] },
  })
  return result[0].id
}

export type ShippingAddress = {
  first_name: string
  last_name: string
  street_address: string
  address_locality: string
  postal_code: string
  address_country: string
}

/** The signed-in customer's default shipping address, else the first saved one; null if none. */
export async function resolveShippingAddress(
  container: MedusaContainer,
  email: string
): Promise<ShippingAddress | null> {
  const customers = container.resolve(Modules.CUSTOMER)
  const [customer] = await customers.listCustomers({ email }, { relations: ["addresses"] })
  const addresses = customer?.addresses ?? []
  const a = addresses.find((x) => x.is_default_shipping) ?? addresses[0]
  if (!a || !a.address_1 || !a.city || !a.postal_code || !a.country_code) return null
  return {
    first_name: a.first_name || customer.first_name || "",
    last_name: a.last_name || customer.last_name || "",
    street_address: a.address_1,
    address_locality: a.city,
    postal_code: a.postal_code,
    address_country: a.country_code.toUpperCase(),
  }
}
