import { STORE_NAME } from "@lib/util/site"
import LocalizedClientLink from "@modules/common/components/localized-client-link"

const AGENT_LINKS = [
  "/.well-known/ucp",
  "/.well-known/poppy.json",
  "/.well-known/ai-catalog.json",
  "/llms.txt",
]

const POLICY_LINKS = [
  { href: "/shipping", label: "Shipping" },
  { href: "/returns", label: "Returns" },
  { href: "/terms", label: "Terms" },
  { href: "/privacy", label: "Privacy" },
  { href: "/contact", label: "Contact" },
]

export default function Footer() {
  return (
    <footer className="w-full bg-brand-ink text-sm text-white">
      <div className="content-container flex flex-col gap-y-6 py-12">
        <div className="flex flex-col gap-y-6 small:flex-row small:items-start small:justify-between">
          <p>
            <strong className="font-bold">{STORE_NAME}</strong> · Demo store for
            agentic commerce. Nothing ships.
          </p>
          <p className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <strong className="font-bold">For agents:</strong>
            {AGENT_LINKS.map((href) => (
              <a
                key={href}
                href={href}
                className="text-white/70 hover:text-white"
                data-testid="footer-agent-link"
              >
                {href}
              </a>
            ))}
          </p>
        </div>
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-white/60">
          {POLICY_LINKS.map(({ href, label }) => (
            <li key={href}>
              <LocalizedClientLink href={href} className="hover:text-white">
                {label}
              </LocalizedClientLink>
            </li>
          ))}
        </ul>
      </div>
    </footer>
  )
}
