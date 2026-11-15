# Shared helpers for act-* scripts (sourced). Never prints env values.
ROOT=$(git rev-parse --show-toplevel)
COMMON=$(git rev-parse --path-format=absolute --git-common-dir)
MAIN=$(dirname "$COMMON")
BRANCH=$(git -C "$ROOT" branch --show-current)
PG=dtc-postgres
LOGS="$ROOT/.factory/logs"

# Slot: main checkout = 0; a worktree claims the next free slot in $COMMON/act-slots/N (cap 3).
claim_slot() {
  [ "$ROOT" = "$MAIN" ] && { echo 0; return; }
  local d="$COMMON/act-slots" n p
  mkdir -p "$d"
  for n in 1 2 3; do [ "$(cat "$d/$n" 2>/dev/null)" = "$ROOT" ] && { echo "$n"; return; }; done
  for n in 1 2 3; do
    p=$(cat "$d/$n" 2>/dev/null || true)
    if [ -z "$p" ] || [ ! -d "$p" ]; then echo "$ROOT" > "$d/$n"; echo "$n"; return; fi
  done
  echo "act: all 3 worktree slots are claimed (see 'act slots')" >&2; exit 1
}
SLOT=$(claim_slot)
BP=$((9000 + SLOT)); SP=$((8000 + SLOT)); MP=$((7000 + SLOT))
LP=$((7880 + SLOT)); VP=$((8090 + SLOT)) # LiveKit dev server (rtc tcp 7890+N, udp 7895+N) and the voice worker's health port
STORYLINE_ID=${STORYLINE:-fashion-eur}
if [ "$SLOT" = 0 ]; then DB=act_template; else DB=act_template_$SLOT; fi
[ "$STORYLINE_ID" = fashion-eur ] || DB=${DB}_${STORYLINE_ID//-/_}

# Distributor agents: one per distributor in the storyline's restock mandate list, port 7100 + 10*slot + index.
supplier_ids() { node -p "(require('$ROOT/storylines/$STORYLINE_ID/storyline.json').restock?.mandate.distributors ?? []).join(' ')"; }
supplier_port() { echo $((7100 + 10 * SLOT + $1)); }
supplier_urls() { local i=0 out="" id; for id in $(supplier_ids); do out="$out${out:+,}$id=http://localhost:$(supplier_port $i)"; i=$((i+1)); done; echo "$out"; }

# env_for <backend|storefront|voice|livekit>: run in a subshell; exports the main checkout's env file plus slot overrides.
# The voice worker and LiveKit use the storefront env (agent key, model names) plus apps/voice/.env when present.
env_for() {
  local app=$1
  case "$1" in voice|livekit) app=storefront;; supplier-*) app=backend;; esac
  set -a
  # shellcheck disable=SC1090
  . "$MAIN/apps/$app/.env"
  # shellcheck disable=SC1090
  if [ "$app" = storefront ] && [ "$1" != storefront ] && [ -f "$MAIN/apps/voice/.env" ]; then . "$MAIN/apps/voice/.env"; fi
  # Language model settings (Sarvam, OpenAI-compatible) are shared with the voice worker; only those names are read.
  if [ "$app" = backend ] && [ -f "$MAIN/apps/voice/.env" ]; then
    local sarvam; sarvam=$(grep -E '^SARVAM_(API_KEY|BASE_URL|LLM_MODEL)=' "$MAIN/apps/voice/.env" || true)
    [ -n "$sarvam" ] && eval "$sarvam"
  fi
  set +a
  export SUPPLIER_AGENT_URLS; SUPPLIER_AGENT_URLS=$(supplier_urls)
  export DATABASE_URL="${DATABASE_URL%/*}/$DB"
  export PUBLIC_ORIGIN="http://localhost:$SP" STOREFRONT_URL="http://localhost:$SP"
  export STORE_CORS="http://localhost:$SP" ADMIN_CORS="http://localhost:$BP"
  export AUTH_CORS="http://localhost:$SP,http://localhost:$BP"
  export NEXT_PUBLIC_MEDUSA_BACKEND_URL="http://localhost:$BP" NEXT_PUBLIC_BASE_URL="http://localhost:$SP"
  export BACKEND_URL="http://localhost:$BP" STORYLINE="$STORYLINE_ID"
  export AGENTIC_UCP_BASE_URL="http://localhost:$BP" UCP_AGENT_HEADER="profile=\"http://localhost:$SP/.well-known/ucp\""
  export NEXT_PUBLIC_DEFAULT_REGION=$(node -p "require('$ROOT/storylines/$STORYLINE_ID/storyline.json').region.countries[0]")
  if [ "$1" = backend ]; then export PORT=$BP; else export PORT=$SP; fi
  export LIVEKIT_URL="ws://localhost:$LP" LIVEKIT_API_KEY="${LIVEKIT_API_KEY:-devkey}" LIVEKIT_API_SECRET="${LIVEKIT_API_SECRET:-secret}"
  export LIVEKIT_KEYS="$LIVEKIT_API_KEY: $LIVEKIT_API_SECRET"
  export VOICE_WORKER_PORT=$VP VOICE_STAGE="${VOICE_STAGE:-local}"
  if [ "$SLOT" != 0 ] || [ "$STORYLINE_ID" != fashion-eur ]; then
    local k; k=$(pub_key); [ -n "$k" ] && export NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY="$k"
  fi
  # POS channel key (storylines with "pos" channels; the shopper agent sends it on its UCP calls). Empty when absent.
  local pk; pk=$(pos_key); [ -n "$pk" ] && export POS_PUBLISHABLE_KEY="$pk"
  return 0
}

db_user() { local u; u=$(grep '^DATABASE_URL=' "$MAIN/apps/backend/.env" | sed -E 's#^[^/]*//([^:@/]*).*#\1#'); echo "$u"; }
psql_db() { docker exec "$PG" psql -U "$(db_user)" -d "$1" -tAc "$2"; }
# Publishable key of this slot's DB (never printed by callers).
pub_key() {
  if [ "$SLOT" = 0 ] && [ "$STORYLINE_ID" = fashion-eur ]; then grep '^NEXT_PUBLIC_MEDUSA_PUBLISHABLE_KEY=' "$MAIN/apps/storefront/.env" | cut -d= -f2-
  else psql_db "$DB" "select token from api_key where type='publishable' and revoked_at is null and title<>'POS' order by created_at limit 1" 2>/dev/null || true; fi
}

# Publishable key of the POS sales channel in this slot's DB, empty if none (never printed by callers).
pos_key() { psql_db "$DB" "select token from api_key where type='publishable' and revoked_at is null and title='POS' limit 1" 2>/dev/null || true; }

code() { curl -s -o /dev/null -w '%{http_code}' "$@" || true; }
# listening pid(s) on a port
listeners() { lsof -tiTCP:"$1" -sTCP:LISTEN 2>/dev/null || true; }
pid_cwd() { lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; }
# owned <pid>: cwd is under this checkout (the main checkout does not own its .worktrees/*)
owned() { case "$(pid_cwd "$1")" in "$ROOT"/.worktrees/*) return 1;; "$ROOT"|"$ROOT"/*) return 0;; esac; return 1; }
