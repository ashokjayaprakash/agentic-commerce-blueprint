import { Geist, Geist_Mono } from "next/font/google"

import { storyline } from "@lib/storyline"

import { MerchantClient } from "./merchant-client"

const geist = Geist({ subsets: ["latin"], variable: "--font-geist" })
const geistMono = Geist_Mono({ subsets: ["latin"], variable: "--font-geist-mono" })

export const metadata = { title: "Kirana Commerce · Merchant Agent" }

/** Merchant console (TRD 16.4): the owner's brief, restock negotiation panel, approval card and live counter events. */
export default function MerchantPage() {
  return (
    <div className={`${geist.variable} ${geistMono.variable}`}>
      <MerchantClient
        storeName={storyline.brand.storeName}
        locale={storyline.region.locale}
        currency={storyline.region.currencyCode}
      />
    </div>
  )
}
