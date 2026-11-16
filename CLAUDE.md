# CLAUDE.md

## Testing scope (hard rule)

Fast prototype. Testing means a basic sanity check that the end-to-end flow works on the happy path, and nothing
more. Don't write edge-case, negative or coverage tests, or new test suites, even where `docs/TRD.md` or a task in
`TASKS.md` asks for them. Use the `boot-and-test` skill. No over-engineering.

## Working rules

- **Push:** after the task's checks pass, commit, push the task branch and open a PR into `main`. Before committing, list every changed and untracked
  file you will include (docs too).
- **Decisions:** when asking me to decide, explain each item in plain words, not bare codes (D5, V12, B3...).
- **Ledger:** never stage `docs/LEDGER.md`; only the orchestrator commits it, at gates and E1.
- **Commands:** use `scripts/act` (`act help`). Git hooks already run lint/format on commit; don't re-run what a hook ran.
- **Services:** after starting any, end the message with one line per service:
  `<service> → http://localhost:<port> · storyline=<id> · slot=<n> · branch=<name>`.
- **Plan:** follow `TASKS.md` section 0.2 (conventions) and 0.3 (stop rules). Branch per task: `task/<ID>-<slug>`.
- **Sessions:** start Claude Code in this repo's folder (or a `.worktrees/<ID>` folder), not another repo, so the
  ledger attributes cost to this repo.

Read [AGENTS.md](./AGENTS.md) — it holds this project's directory structure, commands, conventions, and off-limits paths. Follow it for all work in this repository.
