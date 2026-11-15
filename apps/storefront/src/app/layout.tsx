import { getBaseURL } from "@lib/util/env"
import { Metadata } from "next"
import { Instrument_Sans } from "next/font/google"
import "styles/globals.css"

const instrumentSans = Instrument_Sans({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-instrument-sans",
})

export const metadata: Metadata = {
  metadataBase: new URL(getBaseURL()),
}

export default function RootLayout(props: { children: React.ReactNode }) {
  return (
    <html lang="en" data-mode="light" className={instrumentSans.variable}>
      <head>
        <link rel="ucp" href="/.well-known/ucp" />
      </head>
      <body className="font-sans">
        <main className="relative">{props.children}</main>
      </body>
    </html>
  )
}
