import { AGENT_NAME, STORE_NAME } from "@lib/util/site"
import { BrandProvider } from "@modules/assistant/brand"

export default function OauthUiLayout({ children }: { children: React.ReactNode }) {
  return (
    <BrandProvider storeName={STORE_NAME} agentName={AGENT_NAME}>
      {children}
    </BrandProvider>
  )
}
