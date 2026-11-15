"use client"

import { useBrand } from "@modules/assistant/brand"
import { openAssistant } from "@modules/assistant/open"

const HeroAskButton = () => {
  const { agentName } = useBrand()
  return (
  <button
    type="button"
    onClick={() => openAssistant({ prompt: "What fits me? I'm usually an M." })}
    className="inline-flex items-center gap-1.5 rounded-full border border-brand-ink px-6 py-3 text-sm font-semibold text-brand-ink hover:bg-white"
    data-testid="hero-ask-agent"
  >
    <span className="text-brand-accent">✦</span> Ask {agentName} what fits
  </button>
  )
}

export default HeroAskButton
