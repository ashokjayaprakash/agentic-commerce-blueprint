#!/usr/bin/env bash
# format-on-edit: PostToolUse hook, prettier --write and eslint --fix on the edited file; never blocks
f=$(jq -r '.tool_input.file_path // empty' 2>/dev/null)
{
  [ -n "$f" ] && [ -f "$f" ] || exit 0
  root=$(git -C "$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null) || exit 0
  case "$f" in "$root"/*) ;; *) exit 0 ;; esac
  case "$f" in */node_modules/*|*/.next/*|*/dist/*) exit 0 ;; esac
  rel=${f#"$root"/}
  app=$(echo "$rel" | sed -n 's#^\(apps/[^/]*\)/.*#\1#p')
  dir="$root/${app}"; [ -n "$app" ] || dir="$root"
  cd "$dir" || exit 0
  pret=0; ls .prettierrc* >/dev/null 2>&1 && pret=1
  [ "$app" = apps/backend ] && pret=0 # backend was never prettier-formatted: avoid whole-file rewrites
  lint=0; ls eslint.config.* .eslintrc* >/dev/null 2>&1 && lint=1
  case "$f" in
    *.ts|*.tsx|*.js|*.mjs)
      [ $pret = 1 ] && pnpm exec prettier --write "$f"
      [ $lint = 1 ] && pnpm exec eslint --fix "$f" ;;
    *.json|*.md) [ $pret = 1 ] && [ "$app" != apps/backend ] && pnpm exec prettier --write "$f" ;;
  esac
} >/dev/null 2>&1
exit 0
