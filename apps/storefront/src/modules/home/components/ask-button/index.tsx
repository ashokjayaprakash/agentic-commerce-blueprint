"use client"

import { openAssistant } from "@modules/assistant/open"

const HeroAskButton = () => (
  <button
    type="button"
    onClick={() => openAssistant({ prompt: "What fits me? I'm usually an M." })}
    className="inline-flex items-center gap-1.5 rounded-full border border-mira-ink px-6 py-3 text-sm font-semibold text-mira-ink hover:bg-white"
    data-testid="hero-ask-mira"
  >
    <span className="text-mira-accent">✦</span> Ask Mira what fits
  </button>
)

export default HeroAskButton
