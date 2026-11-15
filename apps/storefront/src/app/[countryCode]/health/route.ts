/**
 * Lightweight health endpoint for uptime probes under the country-code
 * prefix (e.g. /dk/health). Intentionally makes no backend call so it
 * stays green while Medusa restarts.
 */
export async function GET() {
  return new Response(JSON.stringify({ status: "ok" }), {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    },
  })
}
