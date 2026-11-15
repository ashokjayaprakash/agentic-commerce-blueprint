"use client"

import { createContext, useContext } from "react"

type Brand = { storeName: string; agentName: string }

const BrandContext = createContext<Brand>({ storeName: "", agentName: "" })

/** Gives client components the storyline names (the manifest is only readable on the server). */
export function BrandProvider({
  storeName,
  agentName,
  children,
}: Brand & { children: React.ReactNode }) {
  return (
    <BrandContext.Provider value={{ storeName, agentName }}>
      {children}
    </BrandContext.Provider>
  )
}

export const useBrand = () => useContext(BrandContext)
