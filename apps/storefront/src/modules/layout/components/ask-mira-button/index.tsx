"use client"

import { openAssistant } from "@modules/assistant/open"

const AskMiraButton = () => (
  <button
    type="button"
    onClick={() => openAssistant()}
    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-mira-ink px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
    data-testid="nav-ask-mira"
  >
    <span className="text-[#9db4dc]">✦</span> Ask Mira
  </button>
)

export default AskMiraButton
