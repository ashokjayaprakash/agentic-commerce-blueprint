# Procurement agent (internal, merchant role)

Purpose: an internal agent that watches stock and drafts reorders for the merchant to approve.

Template extension point: registry entry `agents/procurement.json` (internal, merchant, placeholder), tools through the
MCP registry in `apps/mcp`, policy caps for any spend.

Storyline implements: reorder rules, preferred suppliers, approval step, and the persona/language of its messages.

Open questions:
- Autonomy: draft only, or place orders under a cap without approval?
- Talks to the supplier through the A2A channel or a plain API (see supplier-agent-3p.md)?
- Uses forecasts from forecasting-mcp.md or simple reorder points?
- Who is the principal (first-party key) and where the approval UI lives (admin vs chat).
