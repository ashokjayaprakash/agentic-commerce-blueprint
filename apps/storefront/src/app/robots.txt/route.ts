import { getRequestOrigin } from "@lib/util/site"

/**
 * Hand-written robots.txt: Next's MetadataRoute.Robots cannot emit the Agentmap
 * or Content-Signal lines, so this replaces app/robots.ts.
 */
export const GET = async (request: Request) => {
  const origin = getRequestOrigin(request)

  const body = [
    "User-agent: *",
    "Allow: /",
    "Disallow: /*/cart",
    "Disallow: /*/checkout",
    "Disallow: /*/account",
    "Disallow: /*/order/",
    "Disallow: /buy/",
    "# Content signals: https://contentsignals.org",
    "Content-Signal: search=yes, ai-input=yes, ai-train=no",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    `Agentmap: ${origin}/.well-known/ai-catalog.json`,
    "",
  ].join("\n")

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=300" },
  })
}
