import { defineRouteConfig } from "@medusajs/admin-sdk"
import { Badge, Button, Checkbox, Container, Heading, Input, Label, Switch, Table, Text } from "@medusajs/ui"
import { useCallback, useEffect, useState } from "react"

type Forecast = { sku: string; title: string; available: number; avgDailySales: number; daysLeft: number | null; trend: string; lostSalesWeek: number }
type Decision = {
  sku: string
  title: string
  qty: number
  free_qty: number
  unit: string
  distributor_name: string
  unit_price: number
  delivery_days: number
  line_total: number
  saving: number
  reason: string
}
type Quote = { distributor_id: string; sku: string; round: number; kind: string; sent_by: string; unit_price: number; delivery_date: string; scheme: string | null }
type Po = { id: string; distributor_id: string; total: number; delivery_date: string; payment_terms: string; status: string }
type Run = {
  run_id: string
  status: string
  distributor_a_url: string | null
  summary_text: string | null
  result: {
    decisions: Decision[]
    upsell: { title: string; total: number; accepted: boolean; reason: string } | null
    totals: { total: number; saving: number; byDistributor: Record<string, number> }
    mandate: { weeklyLimit: number; approvalAbove: number; weekPlaced: number; needsApproval: boolean; problems: string[] }
  } | null
  quotes: Quote[]
  purchase_orders: Po[]
}

const DONE = ["awaiting_approval", "placed", "cancelled"]
const inr = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, { credentials: "include", headers: { "Content-Type": "application/json" }, ...init })
  if (!res.ok) throw new Error(`${path}: ${res.status}`)
  return (await res.json()) as T
}

type Settings = {
  reorderDays: number
  trendBandPct: number
  negotiation: { maxRounds: number; openingDiscountPct: number }
  mandate: { weeklyLimit: number; periodDays: number; approvalAbove: number; distributors: string[] }
}
type SettingsResponse = { settings: Settings; distributors: { id: string; name: string }[] }

const SettingsSection = () => {
  const [form, setForm] = useState<Settings | null>(null)
  const [known, setKnown] = useState<{ id: string; name: string }[]>([])
  const [msg, setMsg] = useState<string | null>(null)

  useEffect(() => {
    api<SettingsResponse>("/admin/restock/settings")
      .then((r) => {
        setForm(r.settings)
        setKnown(r.distributors)
      })
      .catch((e) => setMsg(String(e)))
  }, [])

  if (!form) return msg ? <Text className="text-ui-fg-error">{msg}</Text> : null
  const num = (v: string) => Number(v)
  const setM = (k: keyof Settings["mandate"], v: number) => setForm({ ...form, mandate: { ...form.mandate, [k]: v } })
  const setN = (k: keyof Settings["negotiation"], v: number) => setForm({ ...form, negotiation: { ...form.negotiation, [k]: v } })
  const toggle = (id: string, on: boolean) =>
    setForm({
      ...form,
      mandate: { ...form.mandate, distributors: on ? [...form.mandate.distributors, id] : form.mandate.distributors.filter((d) => d !== id) },
    })
  const save = async () => {
    try {
      const r = await api<{ settings: Settings }>("/admin/restock/settings", { method: "POST", body: JSON.stringify(form) })
      setForm(r.settings)
      setMsg("Saved")
    } catch (e) {
      setMsg(String(e))
    }
  }
  const field = (label: string, value: number, onChange: (v: number) => void) => (
    <div className="flex flex-col gap-y-1">
      <Label size="small">{label}</Label>
      <Input type="number" value={value} onChange={(e) => onChange(num(e.target.value))} />
    </div>
  )

  return (
    <Container>
      <Heading level="h2" className="mb-2">Settings</Heading>
      <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
        {field("Spending limit", form.mandate.weeklyLimit, (v) => setM("weeklyLimit", v))}
        {field("Period (days)", form.mandate.periodDays, (v) => setM("periodDays", v))}
        {field("Approval needed above", form.mandate.approvalAbove, (v) => setM("approvalAbove", v))}
        {field("Reorder days", form.reorderDays, (v) => setForm({ ...form, reorderDays: v }))}
        {field("Max negotiation rounds", form.negotiation.maxRounds, (v) => setN("maxRounds", v))}
        {field("Opening discount (%)", form.negotiation.openingDiscountPct, (v) => setN("openingDiscountPct", v))}
        {field("Trend band (%)", form.trendBandPct, (v) => setForm({ ...form, trendBandPct: v }))}
      </div>
      <div className="mt-4 flex flex-col gap-y-2">
        <Label size="small">Approved distributors</Label>
        {known.map((d) => (
          <label key={d.id} className="flex items-center gap-x-2">
            <Checkbox checked={form.mandate.distributors.includes(d.id)} onCheckedChange={(c) => toggle(d.id, c === true)} />
            <Text size="small">{d.name}</Text>
          </label>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-x-3">
        <Button onClick={save}>Save settings</Button>
        {msg && <Text size="small" className="text-ui-fg-subtle">{msg}</Text>}
      </div>
    </Container>
  )
}

const RestockPage = () => {
  const [forecast, setForecast] = useState<Forecast[]>([])
  const [run, setRun] = useState<Run | null>(null)
  const [autoReply, setAutoReply] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async (id: string) => setRun(await api<Run>(`/merchant/restock/${id}`)), [])
  const refreshForecast = useCallback(async () => {
    setForecast((await api<{ items: Forecast[] }>("/merchant/forecast")).items)
  }, [])

  useEffect(() => {
    const init = async () => {
      try {
        await refreshForecast()
        const { runs } = await api<{ runs: { run_id: string }[] }>("/merchant/restock")
        if (runs[0]) await load(runs[0].run_id)
      } catch (e) {
        setError(String(e))
      }
    }
    void init()
  }, [load, refreshForecast])

  useEffect(() => {
    if (!run || DONE.includes(run.status)) return
    const t = setInterval(() => void load(run.run_id).catch((e) => setError(String(e))), 1000)
    return () => clearInterval(t)
  }, [run, load])

  const start = async () => {
    setError(null)
    try {
      const { run_id } = await api<{ run_id: string }>("/merchant/restock", { method: "POST", body: JSON.stringify({ autoReplyA: autoReply }) })
      await load(run_id)
    } catch (e) {
      setError(String(e))
    }
  }
  const approve = async () => {
    if (!run) return
    try {
      setRun(await api<Run>(`/merchant/restock/${run.run_id}/approve`, { method: "POST", body: JSON.stringify({}) }))
      await refreshForecast()
    } catch (e) {
      setError(String(e))
    }
  }

  const result = run?.result
  const titleOf = (sku: string) => forecast.find((f) => f.sku === sku)?.title ?? sku

  return (
    <div className="flex flex-col gap-y-4">
      <Container className="flex items-center justify-between">
        <div>
          <Heading level="h1">Restock</Heading>
          <Text size="small" className="text-ui-fg-subtle">Run a restock check, review the quotes and approve the orders.</Text>
        </div>
        <div className="flex items-center gap-x-4">
          <label className="flex items-center gap-x-2">
            <Switch checked={autoReply} onCheckedChange={setAutoReply} />
            <Text size="small">Distributor A auto-reply after 20 s</Text>
          </label>
          <Button onClick={start} disabled={!!run && !DONE.includes(run.status)}>Run restock check</Button>
        </div>
      </Container>
      {error && <Text className="text-ui-fg-error">{error}</Text>}

      <SettingsSection />

      <Container>
        <Heading level="h2" className="mb-2">Items</Heading>
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Item</Table.HeaderCell>
              <Table.HeaderCell>Available</Table.HeaderCell>
              <Table.HeaderCell>Avg/day</Table.HeaderCell>
              <Table.HeaderCell>Days left</Table.HeaderCell>
              <Table.HeaderCell>Trend</Table.HeaderCell>
              <Table.HeaderCell>Lost sales (week)</Table.HeaderCell>
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {forecast.map((f) => (
              <Table.Row key={f.sku}>
                <Table.Cell>{f.title}</Table.Cell>
                <Table.Cell>{f.available}</Table.Cell>
                <Table.Cell>{f.avgDailySales}</Table.Cell>
                <Table.Cell>{f.daysLeft ?? "-"}</Table.Cell>
                <Table.Cell>{f.trend}</Table.Cell>
                <Table.Cell>{f.lostSalesWeek}</Table.Cell>
              </Table.Row>
            ))}
          </Table.Body>
        </Table>
      </Container>

      {run && (
        <>
          <Container className="flex items-center justify-between">
            <div className="flex items-center gap-x-3">
              <Heading level="h2">Run</Heading>
              <Badge color={run.status === "placed" ? "green" : run.status === "cancelled" ? "red" : "blue"} data-testid="run-status">{run.status}</Badge>
              <Text size="small" className="text-ui-fg-subtle">{run.run_id}</Text>
            </div>
            {run.distributor_a_url && (
              <a href={run.distributor_a_url} target="_blank" rel="noreferrer" className="text-ui-fg-interactive">Open Distributor A page</a>
            )}
          </Container>

          <Container>
            <Heading level="h2" className="mb-2">Offers and negotiation rounds</Heading>
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Item</Table.HeaderCell>
                  <Table.HeaderCell>Distributor</Table.HeaderCell>
                  <Table.HeaderCell>Round</Table.HeaderCell>
                  <Table.HeaderCell>From</Table.HeaderCell>
                  <Table.HeaderCell>Kind</Table.HeaderCell>
                  <Table.HeaderCell>Price</Table.HeaderCell>
                  <Table.HeaderCell>Delivery</Table.HeaderCell>
                  <Table.HeaderCell>Scheme</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {run.quotes.map((q, i) => (
                  <Table.Row key={i}>
                    <Table.Cell>{titleOf(q.sku)}</Table.Cell>
                    <Table.Cell>{q.distributor_id}</Table.Cell>
                    <Table.Cell>{q.round}</Table.Cell>
                    <Table.Cell>{q.sent_by}</Table.Cell>
                    <Table.Cell>{q.kind}</Table.Cell>
                    <Table.Cell>{inr(q.unit_price)}</Table.Cell>
                    <Table.Cell>{new Date(q.delivery_date).toLocaleDateString("en-IN")}</Table.Cell>
                    <Table.Cell>{q.scheme ?? ""}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </Container>

          {result && (
            <Container>
              <Heading level="h2" className="mb-2">Decisions</Heading>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Item</Table.HeaderCell>
                    <Table.HeaderCell>Qty</Table.HeaderCell>
                    <Table.HeaderCell>Distributor</Table.HeaderCell>
                    <Table.HeaderCell>Price</Table.HeaderCell>
                    <Table.HeaderCell>Days</Table.HeaderCell>
                    <Table.HeaderCell>Total</Table.HeaderCell>
                    <Table.HeaderCell>Reason</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {result.decisions.map((d) => (
                    <Table.Row key={d.sku}>
                      <Table.Cell>{d.title}</Table.Cell>
                      <Table.Cell>{d.qty}{d.free_qty ? ` +${d.free_qty} free` : ""}</Table.Cell>
                      <Table.Cell>{d.distributor_name}</Table.Cell>
                      <Table.Cell>{inr(d.unit_price)}</Table.Cell>
                      <Table.Cell>{d.delivery_days}</Table.Cell>
                      <Table.Cell>{inr(d.line_total)}</Table.Cell>
                      <Table.Cell>{d.reason}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
              <div className="mt-4 flex flex-col gap-y-1">
                <Text weight="plus" data-testid="run-total">
                  Total {inr(result.totals.total)} of the {inr(result.mandate.weeklyLimit)} weekly limit
                  {result.totals.saving ? `, saving ${inr(result.totals.saving)}` : ""}
                </Text>
                <Text size="small" className="text-ui-fg-subtle">
                  Approval needed above {inr(result.mandate.approvalAbove)}; placed this week {inr(result.mandate.weekPlaced)}.
                </Text>
                {result.upsell && !result.upsell.accepted && (
                  <Text size="small">Upsell declined: {result.upsell.title} ({inr(result.upsell.total)}). {result.upsell.reason}.</Text>
                )}
                {run.status === "awaiting_approval" && (
                  <div className="mt-2">
                    <Button onClick={approve}>Approve</Button>
                  </div>
                )}
              </div>
            </Container>
          )}

          {run.purchase_orders.length > 0 && (
            <Container>
              <Heading level="h2" className="mb-2">Purchase orders</Heading>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Distributor</Table.HeaderCell>
                    <Table.HeaderCell>Total</Table.HeaderCell>
                    <Table.HeaderCell>Delivery</Table.HeaderCell>
                    <Table.HeaderCell>Terms</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {run.purchase_orders.map((p) => (
                    <Table.Row key={p.id}>
                      <Table.Cell>{p.distributor_id}</Table.Cell>
                      <Table.Cell>{inr(p.total)}</Table.Cell>
                      <Table.Cell>{new Date(p.delivery_date).toLocaleDateString("en-IN")}</Table.Cell>
                      <Table.Cell>{p.payment_terms}</Table.Cell>
                      <Table.Cell><Badge color={p.status === "placed" ? "green" : "grey"}>{p.status}</Badge></Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </Container>
          )}
        </>
      )}
    </div>
  )
}

export const config = defineRouteConfig({ label: "Restock" })

export default RestockPage
