import { storyline } from "./config.js"
import type { KcState, Match } from "./counter.js"

/** What a fixed phrase means at the counter (K7: matched in code before the LLM so the demo repeats). */
export type PhraseAction =
  | { kind: "bill" }
  | { kind: "remove" }
  | { kind: "decline" }
  | { kind: "accept"; match: Match }
  | { kind: "pick"; match: Match }
  | { kind: "approve" }

const normalise = (text: string) =>
  ` ${text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim()} `
const hasAny = (padded: string, words: string[]) =>
  words.some((w) => padded.includes(` ${w.toLowerCase()} `))

/** Brand words of an option: its short name, else the first word of its title (3+ letters). */
const brandWords = (m: Match) =>
  (m.short ?? m.title)
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length >= 3)
    .slice(0, 1)

/**
 * Code shortcuts only for short, unambiguous replies ("sari", "2", "bill pannu"). A longer sentence can carry more
 * than one request ("okay, then Chakra Gold tea"), so it goes to the model, which has `accept_offer` for the open
 * offer and `check_stock` for new items, and can do both in one turn.
 */
const SHORTCUT_MAX_WORDS = 3

export const matchPhrase = (
  text: string,
  state: KcState,
): PhraseAction | null => {
  const { yesWords, billWords, removeWords } = storyline.voice
  const padded = normalise(text)
  if (padded.trim().split(" ").length > SHORTCUT_MAX_WORDS) return null

  // A yes while the restock summary waits for approval places the orders.
  if (state.restock?.awaiting && hasAny(padded, yesWords)) return { kind: "approve" }

  // "Venaam" while an offer is open turns the offer down; it never removes a bill line.
  if ((state.choice?.length || state.substitute) && hasAny(padded, removeWords)) return { kind: "decline" }

  // A digit or brand while a choice is open picks that option.
  if (state.choice?.length) {
    const digit = /\b([1-9])\b/.exec(padded)
    const byDigit = digit ? state.choice[Number(digit[1]) - 1] : undefined
    const byBrand = state.choice.find((m) =>
      brandWords(m).some((w) => padded.includes(` ${w} `)),
    )
    const match = byDigit ?? byBrand
    if (match) return { kind: "pick", match }
  }
  if (state.substitute) {
    if (hasAny(padded, yesWords))
      return { kind: "accept", match: state.substitute }
    if (hasAny(padded, removeWords)) return { kind: "decline" }
  }
  if (hasAny(padded, billWords)) return { kind: "bill" }
  if (state.cartView?.lines.length && hasAny(padded, removeWords))
    return { kind: "remove" }
  return null
}
