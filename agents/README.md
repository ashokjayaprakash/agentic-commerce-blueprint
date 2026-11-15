# Agent registry

One JSON file per agent the store talks to or runs, validated by `agentSchema` in `packages/core/src/agent-registry.ts`.
Fields: id, name, kind (internal/external), role, channels, principal (how it authenticates), status, optional extension doc.
`placeholder` entries have no implementation; their `extension` points at the design note in `docs/extensions/`.
`pda-local` (Poppy personal agent) is active but out of scope for now.
Seeding still uses `seed-agent-clients`; wiring the registry into seeding is deferred.
