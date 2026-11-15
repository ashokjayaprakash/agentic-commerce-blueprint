"use client"

import { useParams } from "next/navigation"
import { useEffect, useState } from "react"

import { getStorePolicies } from "@lib/data/store-policies"
import { returnsLine, shippingLine } from "@modules/layout/policy-lines"

export const DEMO_NOTICE = "Demo store, test payments only"

const DemoBanner = () => {
  const { countryCode } = useParams<{ countryCode: string }>()
  const [lines, setLines] = useState<string[]>([])

  useEffect(() => {
    if (!countryCode) {
      return
    }
    let cancelled = false
    getStorePolicies(countryCode)
      .then(({ current, currencyCode }) => {
        if (!cancelled) {
          setLines(
            [shippingLine(current, currencyCode), returnsLine(current)].filter(
              (line): line is string => Boolean(line)
            )
          )
        }
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [countryCode])

  return (
    <div
      className="bg-brand-ink px-4 py-2 text-center text-xs text-white"
      data-testid="demo-banner"
    >
      {[...lines, DEMO_NOTICE].join(" · ")}
    </div>
  )
}

export default DemoBanner
