#!/usr/bin/env bash
# no-push: PreToolUse Bash hook, blocks git push (exit 2)
cmd=$(jq -r '.tool_input.command // empty' 2>/dev/null)
if echo "$cmd" | grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+push([[:space:]]|$)'; then
  echo "Blocked: this repo never pushes; commit locally and stop." >&2
  exit 2
fi
exit 0
