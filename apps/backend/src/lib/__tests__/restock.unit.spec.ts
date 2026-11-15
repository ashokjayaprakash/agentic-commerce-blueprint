import { decide, decideUpsell } from "../restock/decide"
import { negotiate, bOffer, type BItem } from "../restock/negotiate"
import type { Offer, RestockItem } from "../restock/types"

const item = (sku: string, qty: number, daysLeft: number, trend: RestockItem["trend"]): RestockItem => ({
  variant_id: `v_${sku}`,
  sku,
  title: sku,
  qty,
  unit: "unit",
  available: 0,
  avgDailySales: 1,
  daysLeft,
  trend,
  lostSalesWeek: 0,
})

const A = { distributor_id: "a", distributor_name: "A", credit_days: 15, terms: "15 days credit" }
const B = { distributor_id: "b", distributor_name: "B", credit_days: 0, terms: "UPI" }
const offer = (o: Partial<Offer> & Pick<Offer, "sku" | "unit_price" | "delivery_days">): Offer => ({
  ...(o.distributor_id === "b" ? B : A),
  kind: "quote",
  ...o,
})

const sugar: BItem = { listPrice: 2650, listDays: 2, truckPrice: 2550, truckDays: 6, floorPrice: 2520 }

describe("negotiation with B (PRD numbers)", () => {
  it("offers the truck when the buyer can wait, else the list price", () => {
    expect(bOffer(sugar, 8)).toMatchObject({ unit_price: 2550, delivery_days: 6, kind: "truck" })
    expect(bOffer(sugar, null)).toMatchObject({ unit_price: 2650, delivery_days: 2, kind: "list" })
  })

  it("sugar goes 2,550 -> 2,450 -> 2,550 -> 2,500 -> 2,520 and is accepted at the floor", () => {
    const n = negotiate(sugar, bOffer(sugar, 8))
    expect(n.rounds.map((r) => [r.agent, r.b])).toEqual([
      [2450, 2550],
      [2500, 2520],
      [2520, 2520],
    ])
    expect(n.final).toBe(2520)
    expect(n.upsell).toBe(true)
  })
})

describe("decide (PRD numbers)", () => {
  const items = [item("atta", 10, 0, "stable"), item("oil", 30, 4, "rising"), item("sugar", 2, 8, "falling"), item("tea", 48, 20, "stable")]
  const offers = [
    offer({ sku: "atta", unit_price: 255, delivery_days: 1, scheme: "1 free per 10" }),
    offer({ sku: "atta", distributor_id: "b", unit_price: 250, delivery_days: 3 }),
    offer({ sku: "oil", unit_price: 176, delivery_days: 1 }),
    offer({ sku: "oil", distributor_id: "b", unit_price: 174, delivery_days: 2 }),
    offer({ sku: "sugar", unit_price: 2700, delivery_days: 1 }),
    offer({ sku: "sugar", distributor_id: "b", unit_price: 2520, delivery_days: 6 }),
  ]
  const { decisions, skipped } = decide(items, offers, 15)

  it("picks A for atta, B for oil and sugar; total 12,810; sugar saves 360; tea skipped", () => {
    expect(decisions.map((d) => [d.sku, d.distributor_id, d.line_total])).toEqual([
      ["atta", "a", 2550],
      ["oil", "b", 5220],
      ["sugar", "b", 5040],
    ])
    expect(decisions[0].free_qty).toBe(1)
    expect(decisions.reduce((n, d) => n + d.line_total, 0)).toBe(12810)
    expect(decisions[2].saving).toBe(360)
    expect(skipped.map((s) => s.sku)).toEqual(["tea"])
  })

  it("declines the tea upsell: 20 days of stock and over the weekly limit", () => {
    const u = decideUpsell({ sku: "tea", title: "Tea", qty: 48, unit_price: 124.2, daysLeft: 20 }, 15, 12810, 0, 15000)
    expect(u.accepted).toBe(false)
    expect(12810 + u.total).toBeGreaterThan(18700)
  })
})
