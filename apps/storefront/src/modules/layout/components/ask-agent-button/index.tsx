"use client"

import { useBrand } from "@modules/assistant/brand"
import { openAssistant } from "@modules/assistant/open"

const AskAgentButton = () => {
  const { agentName } = useBrand()
  return (
  <button
    type="button"
    onClick={() => openAssistant()}
    className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-brand-ink px-4 py-2 text-sm font-semibold text-white hover:opacity-90"
    data-testid="nav-ask-agent"
  >
    <span className="text-[#9db4dc]">✦</span> Ask {agentName}
  </button>
  )
}

export default AskAgentButton
