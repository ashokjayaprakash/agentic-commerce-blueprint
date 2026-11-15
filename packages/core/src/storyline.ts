import fs from "node:fs"
import path from "node:path"
import { z } from "zod"

export const storylineSchema = z.object({
  id: z.string().min(1),
  brand: z.object({
    storeName: z.string().min(1),
    agentName: z.string().min(1),
    persona: z.string().min(1),
    logoPath: z.string().optional(),
    colors: z
      .object({ primary: z.string(), accent: z.string() })
      .partial()
      .optional(),
  }),
  region: z.object({
    name: z.string().min(1),
    currencyCode: z.string().min(3),
    countries: z.array(z.string().length(2)).min(1),
    locale: z.string().min(2),
  }),
  payment: z.enum(["stripe", "manual"]),
  // Sales channels the storyline serves. The first one is what the shopper agent uses. "pos" is a counter
  // sale: Counter pickup, no address, walk-in buyer (see docs/decisions.md).
  channels: z.array(z.enum(["web", "pos"])).min(1).default(["web"]),
  // The store's own address; fills the address a counter sale does not ask for.
  store: z
    .object({
      address: z.object({
        street: z.string().min(1),
        city: z.string().min(1),
        postalCode: z.string().min(1),
      }),
      upiVpa: z.string().min(1).optional(),
    })
    .optional(),
  // Voice agent settings (kirana counter): language, STT prompt and the words that mean yes / bill / remove.
  voice: z
    .object({
      language: z.string().min(2),
      sttPrompt: z.string().min(1),
      greeting: z.string().optional(),
      goodbye: z.string().optional(),
      yesWords: z.array(z.string()),
      billWords: z.array(z.string()),
      removeWords: z.array(z.string()),
      llmTemperature: z.number().min(0).max(2).optional(),
      turn: z.object({ endpointingMs: z.number(), interruptMinMs: z.number(), interruptMinWords: z.number() }).optional(),
      tts: z
        .object({ model: z.string(), speaker: z.string(), pace: z.number(), temperature: z.number() })
        .optional(),
      replies: z.record(z.string(), z.string()).optional(),
    })
    .optional(),
  // Restock agent settings: reorder horizon and the purchase mandate.
  restock: z
    .object({
      reorderDays: z.number().positive(),
      /** Price change (in %) inside which the purchase-price trend counts as stable. */
      trendBandPct: z.number().nonnegative(),
      /** Limits for the merchant agent's bargaining (the language model works inside these). */
      negotiation: z.object({
        maxRounds: z.number().int().positive(),
        openingDiscountPct: z.number().nonnegative(),
      }),
      mandate: z.object({
        /** Spending limit for the rolling window of `periodDays` days. */
        weeklyLimit: z.number().positive(),
        periodDays: z.number().int().positive(),
        approvalAbove: z.number().nonnegative(),
        distributors: z.array(z.string()),
      }),
    })
    .optional(),
  fixtures: z.string().min(1),
  smoke: z.object({ productQuery: z.string().min(1) }),
})

export type Storyline = z.infer<typeof storylineSchema>

const DEFAULT_STORYLINE = "fashion-eur"
let cached: Storyline | undefined

function findRepoRoot(start: string): string {
  let dir = path.resolve(start)
  for (;;) {
    if (fs.existsSync(path.join(dir, "pnpm-workspace.yaml"))) {
      return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) {
      throw new Error(
        `@act/core: no pnpm-workspace.yaml found above ${start}; cannot locate storylines/`
      )
    }
    dir = parent
  }
}

export function loadStoryline(): Storyline {
  if (cached) {
    return cached
  }
  const id = process.env.STORYLINE || DEFAULT_STORYLINE
  const dir = path.join(findRepoRoot(process.cwd()), "storylines")
  const file = path.join(dir, id, "storyline.json")
  if (!fs.existsSync(file)) {
    const available = fs.existsSync(dir)
      ? fs
          .readdirSync(dir, { withFileTypes: true })
          .filter(
            (e) =>
              e.isDirectory() &&
              fs.existsSync(path.join(dir, e.name, "storyline.json"))
          )
          .map((e) => e.name)
      : []
    throw new Error(
      `Storyline "${id}" not found (expected ${file}). Available: ${available.join(", ") || "none"}`
    )
  }
  const parsed = storylineSchema.safeParse(
    JSON.parse(fs.readFileSync(file, "utf8"))
  )
  if (!parsed.success) {
    throw new Error(
      `Storyline "${id}" is invalid: ${parsed.error.issues
        .map((i) => `${i.path.join(".")}: ${i.message}`)
        .join("; ")}`
    )
  }
  if (parsed.data.id !== id) {
    throw new Error(
      `Storyline "${id}" declares id "${parsed.data.id}" in ${file}`
    )
  }
  cached = parsed.data
  return cached
}
