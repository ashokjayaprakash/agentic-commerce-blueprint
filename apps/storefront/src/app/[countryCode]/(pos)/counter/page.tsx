import { Geist, Geist_Mono } from "next/font/google"

import { storyline } from "@lib/storyline"

import { CounterClient } from "./counter-client"

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" })
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

export const metadata = { title: "Kirana Commerce · Soundbox counter" }

/** Soundbox counter (TRD 7): the owner's device screen and the conversation with the counter agent. */
export default function CounterPage() {
  const backend = process.env.NEXT_PUBLIC_MEDUSA_BACKEND_URL ?? "http://localhost:9000"
  return (
    <div className={`${geist.variable} ${geistMono.variable}`}>
      <CounterClient
        storeName={storyline.brand.storeName}
        upiVpa={storyline.store?.upiVpa ?? ""}
        adminRestockUrl={`${backend.replace(/\/+$/, "")}/app/restock`}
      />
    </div>
  )
}
