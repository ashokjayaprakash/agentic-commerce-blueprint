import { Metadata } from "next"
import { AssistantChat, CartRail, SignedInAs } from "@modules/assistant/components/chat"

export const metadata: Metadata = {
  title: "Shopping Assistant",
  description: "Chat with your shopping agent to discover and purchase products.",
}

export const dynamic = "force-dynamic"

export default function AssistantPage() {
  return (
      <div className="mx-auto max-w-5xl px-4 py-8">
        <div className="mb-6 flex items-center gap-3">
          <h2 className="text-lg font-bold text-brand-ink">Shopping Assistant</h2>
          <span className="rounded-full bg-brand-accentSoft px-2.5 py-0.5 text-xs font-semibold text-brand-accent">
            Sandbox · Stripe test mode
          </span>
          <SignedInAs />
        </div>
        <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_300px]">
          <AssistantChat />
          <div>
            <CartRail />
          </div>
        </div>
      </div>
  )
}
