# Agent-to-agent (A2A)

Purpose: let the store's agents exchange tasks with other agents (e.g. a supplier agent) over the A2A protocol.

Template extension point: the `a2a` channel and `external` agents in the registry; trust follows the same principal
model as UCP/ACP (web-bot-auth).

Storyline implements: an agent card for its agents and handlers for the tasks it cares about (quotes, restock offers).

Open questions:
- Which A2A spec version to target; the spec is still moving.
- Agent card path (`/.well-known/agent-card.json` vs older `agent.json`) and what the card advertises.
- Authentication between agents: web-bot-auth vs OAuth; key rotation.
- Sync request/response vs long-running tasks and streaming; where task state lives.
- Whether tools are also exposed via MCP (apps/mcp) or only via A2A.
