import type { MedusaContainer } from "@medusajs/framework/types"
import type KiranaOpsModuleService from "../../modules/kirana-ops/service"
import { storyline } from "../storyline"
import { json } from "./types"

const kirana = (c: MedusaContainer) => c.resolve<KiranaOpsModuleService>("kiranaOps")

export type ThreadLine = { distributor_id: string; from: "merchant" | "distributor"; text: string; at: string }
export type DistributorStatus = "asked" | "waiting_approval" | "quoted" | "negotiating" | "ordered" | "failed"
export type DistributorView = { id: string; name: string; kind: string; console_url: string; status: DistributorStatus }

const consoleUrl = (id: string) =>
  `${process.env.STOREFRONT_URL ?? "http://localhost:8000"}/${storyline.region.countries[0]}/distributor/${id}`

/** The negotiation thread and the distributors' states of one run, saved in the run's `decisions` JSON as they change. */
export class RunLog {
  thread: ThreadLine[] = []
  distributors: DistributorView[] = []
  result: Record<string, unknown> = {}
  private queue: Promise<void> = Promise.resolve()

  constructor(
    private c: MedusaContainer,
    private runId: string
  ) {}

  static async load(c: MedusaContainer, runId: string) {
    const log = new RunLog(c, runId)
    const d = ((await kirana(c).retrieveRestockRun(runId)).decisions ?? {}) as Record<string, unknown>
    const { thread, distributors, ...result } = d
    log.thread = (thread as ThreadLine[] | undefined) ?? []
    log.distributors = (distributors as DistributorView[] | undefined) ?? []
    log.result = result
    return log
  }

  add(v: Omit<DistributorView, "console_url" | "status">) {
    this.distributors.push({ ...v, console_url: consoleUrl(v.id), status: "asked" })
    this.flush()
  }
  status(id: string, status: DistributorStatus) {
    const d = this.distributors.find((x) => x.id === id)
    if (d) d.status = status
    this.flush()
  }
  say(distributor_id: string, from: ThreadLine["from"], text: string) {
    this.thread.push({ distributor_id, from, text, at: new Date().toISOString() })
    this.flush()
  }
  flush() {
    this.queue = this.queue
      .then(() => kirana(this.c).updateRestockRuns({ id: this.runId, decisions: json({ ...this.result, thread: this.thread, distributors: this.distributors }) }))
      .then(() => undefined)
      .catch((e) => console.error("[restock] could not save the run log", e))
  }
  idle() {
    return this.queue
  }
}
