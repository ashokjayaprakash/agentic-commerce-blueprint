/**
 * One-off bootstrap for existing stores — enables the Stripe payment provider
 * on every region. New environments already get it via the initial data seed.
 *
 *   npx medusa exec ./src/scripts/enable-stripe-region-providers.ts
 *
 * Idempotent: merges the Stripe provider with whatever each region already
 * enables, and reports regions that needed no change. Card flow only; add
 * local-method variants (pp_stripe-ideal_stripe etc.) to STRIPE_PROVIDER_IDS
 * if they become relevant.
 */
import { updateRegionsWorkflow } from "@medusajs/medusa/core-flows"
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils"
import type { ExecArgs } from "@medusajs/framework/types"

const STRIPE_PROVIDER_IDS = ["pp_stripe_stripe"]

type RegionRow = {
  id: string
  name: string
  payment_providers?: { id: string }[]
}

export default async function enableStripeRegionProviders({ container }: ExecArgs) {
  const logger = container.resolve(ContainerRegistrationKeys.LOGGER)
  const query = container.resolve(ContainerRegistrationKeys.QUERY)

  const { data: regions } = await query.graph({
    entity: "region",
    fields: ["id", "name", "payment_providers.id"],
  })

  if (!regions.length) {
    throw new MedusaError(
      MedusaError.Types.NOT_FOUND,
      "No regions found. Run the initial data seed first."
    )
  }

  let updated = 0
  let alreadyEnabled = 0

  for (const region of regions as RegionRow[]) {
    const existing = (region.payment_providers ?? []).map((p) => p.id)
    const merged = [...new Set([...existing, ...STRIPE_PROVIDER_IDS])]

    if (merged.length === existing.length) {
      alreadyEnabled++
      continue
    }

    await updateRegionsWorkflow(container).run({
      input: {
        selector: { id: region.id },
        update: { payment_providers: merged },
      },
    })

    updated++
    logger.info(
      `Region "${region.name}" now enables: ${merged.join(", ")}`
    )
  }

  if (!updated) {
    logger.info(
      `All ${alreadyEnabled} region(s) already enable the Stripe providers.`
    )
    return
  }

  logger.info(
    `Enabled Stripe on ${updated} of ${regions.length} region(s); ${alreadyEnabled} already had it.`
  )
}
