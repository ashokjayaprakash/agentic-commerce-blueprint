import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { storyline } from "../storyline"
import { audit } from "./audit"
import { checkMandate } from "./decide"
import { loadDistributors } from "./fixtures"
import { type Mandate, type MandateCheck, json } from "./types"

const WEEK_MS = 7 * 24 * 3600 * 1000

export type PoLine = {
  variant_id: string
  sku?: string
  title?: string
  qty: number
  unit_price: number
  free_qty?: number
  unit?: string
}

export const mandate = (): Mandate => {
  if (!storyline.restock) throw new Error(`Storyline ${storyline.id} has no restock settings`)
  return storyline.restock.mandate
}

const kirana = (c: MedusaContainer) => c.resolve<KiranaOpsModuleService>("kiranaOps")

export const lineTotal = (lines: PoLine[]) => lines.reduce((n, l) => n + l.qty * l.unit_price, 0)

/** Sum of the purchase orders placed in the last 7 days. */
export async function weekPlaced(c: MedusaContainer): Promise<number> {
  const pos = await kirana(c).listPurchaseOrders({ status: "placed", created_at: { $gte: new Date(Date.now() - WEEK_MS) } })
  return pos.reduce((n, p) => n + Number(p.total), 0)
}

export type NewPo = { run_id: string; distributor_id: string; lines: PoLine[]; delivery_date: Date }

export class MandateError extends Error {
  constructor(public check: MandateCheck) {
    super(check.problems.join("; "))
  }
}

/**
 * create_purchase_order: mandate check, then `placed` when the run total needs no approval (or the run is approved)
 * and `proposed` otherwise. Throws a MandateError when the mandate is violated.
 */
export async function createPurchaseOrder(c: MedusaContainer, input: NewPo) {
  const k = kirana(c)
  const dist = loadDistributors().find((d) => d.id === input.distributor_id)
  const total = lineTotal(input.lines)
  const run = await k.retrieveRestockRun(input.run_id)
  const open = await k.listPurchaseOrders({ run_id: run.id, status: ["proposed", "placed"] })
  const placedNow = await weekPlaced(c)
  const openTotal = open.reduce((n, p) => n + Number(p.total), 0)
  // Approved distributor and the weekly limit apply to this order; the approval threshold applies to the whole run.
  const check = checkMandate(mandate(), [input.distributor_id], total, placedNow)
  const needsApproval = openTotal + total > check.approvalAbove
  await audit(c, "procurement", "mandate.checked", input.run_id, {
    distributor: input.distributor_id,
    total,
    weekPlaced: placedNow,
    weeklyLimit: check.weeklyLimit,
    needsApproval,
    reason: check.problems.length ? check.problems.join("; ") : "within mandate",
  })
  if (!check.ok) throw new MandateError(check)
  const status = needsApproval && !run.approved_at ? "proposed" : "placed"
  const po = await k.createPurchaseOrders({
    run_id: run.id,
    distributor_id: input.distributor_id,
    lines: json(input.lines),
    total,
    delivery_date: input.delivery_date,
    payment_terms: dist?.terms ?? "",
    status,
  })
  if (status === "placed") {
    await audit(c, "procurement", "po.created", po.id, {
      run_id: run.id,
      distributor: input.distributor_id,
      total,
      reason: `PO placed with ${dist?.name ?? input.distributor_id}`,
    })
  }
  return { po, approval_required: status === "proposed" }
}
