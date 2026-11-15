#!/usr/bin/env bash
# format-on-edit: PostToolUse hook, prettier --write and eslint --fix on the edited file; never blocks
root="${CLAUDE_PROJECT_DIR:-$(git rev-parse --show-toplevel 2>/dev/null)}"
f=$(jq -r '.tool_input.file_path // empty' 2>/dev/null)
{
  [ -n "$f" ] && [ -f "$f" ] && [ -n "$root" ] || exit 0
  case "$f" in "$root"/*) ;; *) exit 0 ;; esac
  case "$f" in */node_modules/*|*/.next/*|*/dist/*) exit 0 ;; esac
  rel=${f#"$root"/}
  app=$(echo "$rel" | sed -n 's#^\(apps/[^/]*\)/.*#\1#p')
  dir="$root/${app}"; [ -n "$app" ] || dir="$root"
  cd "$dir" || exit 0
  case "$f" in
    *.ts|*.tsx|*.js|*.mjs) pnpm exec prettier --write "$f"; pnpm exec eslint --fix "$f" ;;
    *.json|*.md) pnpm exec prettier --write "$f" ;;
  esac
} >/dev/null 2>&1
exit 0
