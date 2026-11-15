/** Distributor B's deterministic pricing rules and the agent's counters (TRD 9.4). Pure functions. */

export type BItem = {
  listPrice: number
  listDays: number
  truckPrice?: number
  truckDays?: number
  floorPrice?: number
}

export type BOffer = {
  unit_price: number
  delivery_days: number
  kind: "list" | "truck"
  /** True when B will negotiate this price (a floor exists). */
  counterable: boolean
}

export const MAX_ROUNDS = 3
/** What B gives up per round after the first. */
export const STEP = 30

/** Offer: the truck price when the buyer can wait for the truck, else the list price. */
export function bOffer(item: BItem, waitDays?: number | null): BOffer {
  const counterable = item.floorPrice !== undefined
  if (
    item.truckPrice !== undefined &&
    item.truckDays !== undefined &&
    waitDays !== undefined &&
    waitDays !== null &&
    item.truckDays <= waitDays
  ) {
    return { unit_price: item.truckPrice, delivery_days: item.truckDays, kind: "truck", counterable }
  }
  return { unit_price: item.listPrice, delivery_days: item.listDays, kind: "list", counterable }
}

export type BCounter = {
  status: "accepted" | "countered"
  unit_price: number
  /** Only on the floor price: B adds its upsell. */
  upsell: boolean
}

/**
 * Counter at `price` in `round` (1-based) against B's `previous` price. At or above the floor: accept. Otherwise
 * B holds in round 1 and then gives up STEP per round, never below the floor; reaching the floor adds the upsell.
 */
export function bCounter(floor: number, previous: number, price: number, round: number): BCounter {
  if (price >= floor) return { status: "accepted", unit_price: price, upsell: false }
  const next = Math.max(floor, previous - (round - 1) * STEP)
  return { status: "countered", unit_price: next, upsell: next === floor }
}

/** The agent's counter: round 1 is 4% under the offer (to the nearest 10), round 2 halfway to B's last price, then accept. */
export function agentCounter(round: number, offerPrice: number, lastCounter: number | undefined, bLast: number): number {
  if (round <= 1) return Math.round((offerPrice * 0.96) / 10) * 10
  if (round === 2) return Math.round(((lastCounter ?? offerPrice) + bLast) / 2)
  return bLast
}

export type Round = { round: number; agent: number; b: number; status: BCounter["status"] }

/** The whole negotiation for one item: at most MAX_ROUNDS rounds, ending in an accepted price. */
export function negotiate(item: BItem, offer: BOffer): { final: number; upsell: boolean; rounds: Round[] } {
  const rounds: Round[] = []
  if (!offer.counterable || item.floorPrice === undefined) return { final: offer.unit_price, upsell: false, rounds }
  let bLast = offer.unit_price
  let lastAgent: number | undefined
  let upsell = false
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const agent = agentCounter(round, offer.unit_price, lastAgent, bLast)
    const reply = bCounter(item.floorPrice, bLast, agent, round)
    rounds.push({ round, agent, b: reply.unit_price, status: reply.status })
    upsell = upsell || reply.upsell
    if (reply.status === "accepted") return { final: reply.unit_price, upsell, rounds }
    bLast = reply.unit_price
    lastAgent = agent
  }
  return { final: bLast, upsell, rounds }
}
