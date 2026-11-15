#!/usr/bin/env bash
# no-push: PreToolUse Bash hook, blocks git push (exit 2); fails closed if the command can't be parsed
in=$(cat)
if command -v jq >/dev/null; then
  cmd=$(echo "$in" | jq -r '.tool_input.command // empty' 2>/dev/null)
elif command -v node >/dev/null; then
  cmd=$(echo "$in" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{process.stdout.write(JSON.parse(s).tool_input?.command??"")}catch{process.exit(1)}})')
else
  echo "Blocked: no jq or node to parse the command (fail closed)." >&2; exit 2
fi
# strip quoted strings so "git push" inside a commit message does not match
stripped=$(printf '%s' "$cmd" | sed -E "s/\"[^\"]*\"//g; s/'[^']*'//g")
if echo "$stripped" | grep -Eq '(^|[;&|[:space:]])git([[:space:]]+-[^[:space:]]+([[:space:]]+[^-[:space:]][^[:space:]]*)?)*[[:space:]]+push([[:space:]]|$)'; then
  echo "Blocked: this repo never pushes; commit locally and stop." >&2
  exit 2
fi
exit 0
