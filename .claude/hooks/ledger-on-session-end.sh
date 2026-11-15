#!/usr/bin/env bash
# SessionEnd hook: refresh the factory ledger; never fails, output discarded
"${CLAUDE_PROJECT_DIR:-.}/scripts/act-ledger" --quiet >/dev/null 2>&1 || true
exit 0
