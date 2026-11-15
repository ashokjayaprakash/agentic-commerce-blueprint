import { DistributorConsole } from "./console"

export const metadata = { title: "Distributor console" }

/** Distributor console (TRD 16.4): the agent's thread, the approve/edit card and the orders received. No login (prototype). */
export default async function DistributorPage({ params }: { params: Promise<{ id: string }> }) {
  return <DistributorConsole id={(await params).id} />
}
