import { Geist, Geist_Mono } from "next/font/google"

import { DistributorConsole } from "./console"

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" })
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

export const metadata = { title: "Distributor chat" }

/** Distributor console (TRD 17): a chat with the distributor's own agent and Murugan Stores, current run only. No login (prototype). */
export default async function DistributorPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className={`${geist.variable} ${geistMono.variable}`}>
      <DistributorConsole id={(await params).id} />
    </div>
  )
}
