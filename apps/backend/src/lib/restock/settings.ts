import type { MedusaContainer } from "@medusajs/framework/types"
import { Modules } from "@medusajs/framework/utils"
import { storyline } from "../storyline"

/**
 * Restock settings: spending limit, approval threshold, approved distributors, reorder days and bargaining limits.
 * The storyline holds the defaults; the owner's edits in Medusa Admin (Restock page) are saved on the store's
 * `metadata.restock` and win over the defaults. Every reader goes through `getRestockSettings`.
 */
export type RestockSettings = {
  reorderDays: number
  trendBandPct: number
  negotiation: { maxRounds: number; openingDiscountPct: number }
  mandate: { weeklyLimit: number; periodDays: number; approvalAbove: number; distributors: string[] }
}

export type RestockSettingsPatch = Partial<Omit<RestockSettings, "negotiation" | "mandate">> & {
  negotiation?: Partial<RestockSettings["negotiation"]>
  mandate?: Partial<RestockSettings["mandate"]>
}

const META_KEY = "restock"

export function storylineRestock(): RestockSettings {
  if (!storyline.restock) throw new Error(`Storyline ${storyline.id} has no restock settings`)
  return storyline.restock
}

const merge = (base: RestockSettings, p: RestockSettingsPatch | undefined): RestockSettings => ({
  ...base,
  ...(p?.reorderDays !== undefined ? { reorderDays: p.reorderDays } : {}),
  ...(p?.trendBandPct !== undefined ? { trendBandPct: p.trendBandPct } : {}),
  negotiation: { ...base.negotiation, ...(p?.negotiation ?? {}) },
  mandate: { ...base.mandate, ...(p?.mandate ?? {}) },
})

async function firstStore(c: MedusaContainer) {
  const stores = await c.resolve(Modules.STORE).listStores({}, { take: 1 })
  if (!stores[0]) throw new Error("No Medusa store found")
  return stores[0]
}

/** Storyline defaults with the owner's saved edits on top. */
export async function getRestockSettings(c: MedusaContainer): Promise<RestockSettings> {
  const store = await firstStore(c)
  return merge(storylineRestock(), store.metadata?.[META_KEY] as RestockSettingsPatch | undefined)
}

/** Save the owner's edits (merged with earlier edits) and return the effective settings. */
export async function saveRestockSettings(c: MedusaContainer, patch: RestockSettingsPatch): Promise<RestockSettings> {
  const store = await firstStore(c)
  const saved = (store.metadata?.[META_KEY] as RestockSettingsPatch | undefined) ?? {}
  const next: RestockSettingsPatch = {
    ...saved,
    ...patch,
    negotiation: { ...saved.negotiation, ...patch.negotiation },
    mandate: { ...saved.mandate, ...patch.mandate },
  }
  await c.resolve(Modules.STORE).updateStores(store.id, { metadata: { ...store.metadata, [META_KEY]: next } })
  return merge(storylineRestock(), next)
}
