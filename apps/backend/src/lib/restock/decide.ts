import type { DecideResult, Decision, Mandate, MandateCheck, Offer, RestockItem, UpsellDecision } from "./types"

/** Pure decision rules and the mandate check (TRD 9.5). No I/O, no clock. */

export const rupees = (n: number): string => `₹${Math.round(n).toLocaleString("en-IN")}`

/** "1 free per 10" -> free units for `qty` bought. */
export function freeQty(scheme: string | undefined, qty: number): number {
  const m = scheme?.match(/(\d+)\s+free\s+per\s+(\d+)/i)
  return m ? Math.floor(qty / Number(m[2])) * Number(m[1]) : 0
}

/** Price per unit actually received: a scheme lowers it. */
export const effectivePrice = (o: Offer, qty: number): number => (o.unit_price * qty) / (qty + freeQty(o.scheme, qty))

const dayWord = (d: number) => (d <= 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`)

const lostText = (n: number) => (n > 0 ? ` ${n} customers asked this week.` : "")

/** Pick the best offer for one item (rules 2 to 4). Offers must be for this item only. */
function choose(item: RestockItem, offers: Offer[]): { best: Offer; reason: string; fastest: Offer } {
  const byFast = [...offers].sort(
    (a, b) =>
      a.delivery_days - b.delivery_days ||
      effectivePrice(a, item.qty) - effectivePrice(b, item.qty) ||
      b.credit_days - a.credit_days
  )
  const fastest = byFast[0]
  const inTime = offers.filter((o) => o.delivery_days <= item.daysLeft)
  const cheapest = (list: Offer[]) =>
    [...list].sort(
      (a, b) => effectivePrice(a, item.qty) - effectivePrice(b, item.qty) || b.credit_days - a.credit_days
    )
  const pool = item.daysLeft === 0 || !inTime.length ? undefined : cheapest(inTime)
  if (!pool) {
    // Nothing is in time (or stock is out): the fastest wins; equal speed, the cheaper, then credit.
    const tie = byFast.filter((o) => o.delivery_days === fastest.delivery_days)
    const best = cheapest(tie)[0]
    const stock = item.daysLeft === 0 ? "Out of stock" : `${item.daysLeft} days of stock and no offer in time`
    return {
      best,
      fastest,
      reason: `${stock}: ${best.distributor_name} delivers soonest (${dayWord(best.delivery_days)}, ${rupees(best.unit_price)}${best.scheme ? `, ${best.scheme}` : ""}).${lostText(item.lostSalesWeek)}`,
    }
  }
  const best = pool[0]
  const runnerUp = pool[1]
  const same = runnerUp && effectivePrice(runnerUp, item.qty) === effectivePrice(best, item.qty)
  const trend =
    item.trend === "falling"
      ? "Prices are falling, so the later, cheaper delivery is fine"
      : item.trend === "rising"
        ? "Prices are rising, so buy now at the cheapest in-time price"
        : "Cheapest in-time price"
  const other = runnerUp
    ? `, ${rupees(effectivePrice(runnerUp, item.qty) - effectivePrice(best, item.qty))} under ${runnerUp.distributor_name}`
    : ""
  const credit = same ? ` Same price, so ${best.terms} decides.` : ""
  return {
    best,
    fastest,
    reason: `${trend}: ${best.distributor_name} ${rupees(best.unit_price)} ${dayWord(best.delivery_days)} with ${item.daysLeft} days of stock${other}.${credit}`,
  }
}

/**
 * Rule 1: skip items that last longer than `reorderDays`. Otherwise choose per item from its offers (grouped by sku).
 */
export function decide(items: RestockItem[], offers: Offer[], reorderDays: number): DecideResult {
  const decisions: Decision[] = []
  const skipped: DecideResult["skipped"] = []
  for (const item of items) {
    if (item.daysLeft > reorderDays) {
      skipped.push({
        sku: item.sku,
        title: item.title,
        reason: `${item.daysLeft} days of stock left, more than the ${reorderDays}-day reorder limit`,
      })
      continue
    }
    const mine = offers.filter((o) => o.sku === item.sku)
    if (!mine.length) {
      skipped.push({ sku: item.sku, title: item.title, reason: "No distributor quoted this item" })
      continue
    }
    const { best, reason, fastest } = choose(item, mine)
    const free = freeQty(best.scheme, item.qty)
    const saving =
      item.trend === "falling" && fastest !== best
        ? Math.max(0, Math.round((effectivePrice(fastest, item.qty) - effectivePrice(best, item.qty)) * (item.qty + free)))
        : 0
    decisions.push({
      sku: item.sku,
      variant_id: item.variant_id,
      title: item.title,
      qty: item.qty,
      free_qty: free,
      unit: item.unit,
      distributor_id: best.distributor_id,
      distributor_name: best.distributor_name,
      unit_price: best.unit_price,
      delivery_days: best.delivery_days,
      scheme: best.scheme,
      credit_days: best.credit_days,
      terms: best.terms,
      line_total: best.unit_price * item.qty,
      saving,
      reason: saving ? `${reason} Saves ${rupees(saving)} against ${fastest.distributor_name}.` : reason,
    })
  }
  return { decisions, skipped }
}

/** The extra item a distributor offers. Rule 1 and the spending limit decide; the discount does not. */
export function decideUpsell(
  up: { sku: string; title: string; qty: number; unit_price: number; daysLeft: number },
  reorderDays: number,
  runTotal: number,
  weekPlaced: number,
  weeklyLimit: number
): UpsellDecision {
  const total = Math.round(up.unit_price * up.qty)
  const reasons: string[] = []
  if (up.daysLeft > reorderDays) reasons.push(`${up.daysLeft} days of stock left (reorder at ${reorderDays} or less)`)
  if (weekPlaced + runTotal + total > weeklyLimit) {
    reasons.push(`it would take spending to ${rupees(weekPlaced + runTotal + total)}, over the ${rupees(weeklyLimit)} limit`)
  }
  return {
    sku: up.sku,
    title: up.title,
    qty: up.qty,
    unit_price: up.unit_price,
    total,
    days_left: up.daysLeft,
    accepted: reasons.length === 0,
    reason: reasons.length ? `Declined: ${reasons.join(" and ")}` : "Within reorder days and the spending limit",
  }
}

/** Mandate: approved distributors, spending within the limit for the period, approval above the threshold. */
export function checkMandate(
  mandate: Mandate,
  distributors: string[],
  total: number,
  weekPlaced: number
): MandateCheck {
  const problems: string[] = []
  for (const d of new Set(distributors)) {
    if (!mandate.distributors.includes(d)) problems.push(`${d} is not an approved distributor`)
  }
  if (weekPlaced + total > mandate.weeklyLimit) {
    problems.push(`${mandate.periodDays}-day total ${rupees(weekPlaced + total)} is over the ${rupees(mandate.weeklyLimit)} limit`)
  }
  return {
    ok: problems.length === 0,
    needsApproval: total > mandate.approvalAbove,
    total,
    weekPlaced,
    weeklyLimit: mandate.weeklyLimit,
    approvalAbove: mandate.approvalAbove,
    problems,
  }
}

const ONES = ["zero", "one", "two", "three", "four", "five"]

/** "Gold Winner sunflower oil 1 L" -> "Gold Winner"; "Sugar" -> "sugar"; "Aashirvaad atta 5 kg" -> "Aashirvaad atta". */
const spoken = (title: string): string => {
  const name = title.replace(/\s+\d+(\.\d+)?\s?(kg|g|l|ml)$/i, "").replace(/\s+sunflower oil$/i, "")
  return name.includes(" ") ? name : name.toLowerCase()
}

const plural = (n: number, unit: string) => (n === 1 ? unit : /(ch|sh|s|x)$/.test(unit) ? `${unit}es` : `${unit}s`)

/** Summary text (screen) and speech (Soundbox) for a finished run, built from the numbers and the storyline's phrases. */
export function summarize(
  decisions: Decision[],
  upsell: UpsellDecision | undefined,
  total: number,
  phrases: { total: string; skippedUpsell: string; ask: string },
  periodDays: number
): { text: string; speech: string } {
  const unit = (d: Decision) => (d.unit === "unit" ? "" : ` ${d.unit}`)
  const lines = decisions.map((d) => {
    const free = d.free_qty ? ` (+${d.free_qty} free)` : ""
    return `${d.title} ${d.qty}${unit(d)}${free} from ${d.distributor_name}: ${rupees(d.line_total)}, ${dayWord(d.delivery_days)}`
  })
  const saving = decisions.reduce((n, d) => n + d.saving, 0)
  const text = [
    ...lines,
    `Total ${rupees(total)}${saving ? `, saving ${rupees(saving)}` : ""}.`,
    upsell && !upsell.accepted ? `${upsell.title} offer declined: ${upsell.reason.replace(/^Declined: /, "")}.` : "",
  ]
    .filter(Boolean)
    .join("\n")

  const groups = new Map<string, Decision[]>()
  for (const d of decisions) groups.set(d.distributor_id, [...(groups.get(d.distributor_id) ?? []), d])
  const parts = [...groups.values()].map((ds) => {
    const items = ds.map((d) => `${spoken(d.title)} ${d.qty}${d.unit === "unit" ? "" : ` ${plural(d.qty, d.unit)}`}`).join(" and ")
    const name = ds[0].distributor_name.replace(/\s+(Traders|Agent)$/i, "")
    const sum = ds.reduce((n, d) => n + d.line_total, 0)
    const when = ds.length === 1 && !ds[0].saving ? ` ${dayWord(ds[0].delivery_days)}` : ""
    const credit = ds.every((d) => d.credit_days > 0) ? " on credit" : ""
    const free = ds.filter((d) => d.free_qty).map((d) => `with ${ONES[d.free_qty] ?? d.free_qty} free`)
    const trucks = ds
      .filter((d) => d.saving > 0)
      .map((d) => `${spoken(d.title)} comes on the ${d.delivery_days}-day truck and saves ${rupees(d.saving)}`)
    return `${items} from ${name}${when}, ${rupees(sum)}${credit}${free.length ? `, ${free.join(", ")}` : ""}${trucks.length ? `; ${trucks.join("; ")}` : ""}.`
  })
  const teaWord = upsell?.title.replace(/\s+\d+(\.\d+)?\s?(kg|g|l|ml)$/i, "").split(/\s+/).at(-1)
  const fill = (t: string, v: Record<string, string | number>) => t.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? ""))
  const skipped = upsell && !upsell.accepted ? ` ${fill(phrases.skippedUpsell, { item: teaWord ?? upsell.title, days: upsell.days_left })}` : ""
  const speech = `${parts.join(" ")} ${fill(phrases.total, { total: rupees(total), days: periodDays })}${skipped} ${phrases.ask}`
  return { text, speech }
}
