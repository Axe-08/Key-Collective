#!/usr/bin/env bash
# Key Collective v4.5 (Runtime 0.3.0) — Automated Dev/Staging QA Smoke Script
# Usage: bash scripts/qa/v4_5_smoke.sh [api_host] [console_host] [admin_host]
# Optional: KC_PROJECT_KEY=kc_proj_... enables authenticated v4.5 endpoint probes.
set -uo pipefail

API="${1:-https://api-dev.key-col.axe08.tech}"
CONSOLE="${2:-https://console-dev.key-col.axe08.tech}"
ADMIN="${3:-https://admin-dev.key-col.axe08.tech}"

pass=0
fail=0
skip=0

ok()   { echo "PASS  $1"; pass=$((pass + 1)); }
bad()  { echo "FAIL  $1  ($2)"; fail=$((fail + 1)); }
skp()  { echo "SKIP  $1"; skip=$((skip + 1)); }
code() { curl -s -o /dev/null -w '%{http_code}' -m 20 "$@"; }

# 1. Version, Health & OpenAPI v4.5
health_console=$(curl -s -m 20 "$CONSOLE/health")
printf '%s' "$health_console" | grep -q '"version":"0.3.0"' \
  && ok "console /health reports version 0.3.0" \
  || bad "console /health version 0.3.0" "$health_console"

spec=$(curl -s -m 20 "$API/v1/openapi.json")
for p in '"/embeddings"' '"/decisions"' '"/interactions"' '"/audio/transcriptions"' '"/audio/speech"' '"/live"'; do
  printf '%s' "$spec" | grep -q "$p" \
    && ok "openapi includes $p" \
    || bad "openapi includes $p" "missing"
done

# 2. Catalog (/v1/models)
models=$(curl -s -m 20 "$API/v1/models")
for m in gemini-3.5-flash-lite gemma-4-26b-a4b-it gemini-3.8-live antigravity-preview-latest gemini-embedding-001; do
  printf '%s' "$models" | grep -q "\"$m\"" \
    && ok "/v1/models lists $m" \
    || bad "/v1/models lists $m" "missing"
done
printf '%s' "$models" | grep -q '"modality"' \
  && ok "/v1/models exposes modality field" \
  || bad "/v1/models exposes modality field" "missing"

# 3. Unauthenticated Auth & Protocol Guards
[[ "$(code "$API/v1beta/live")" == 401 ]] \
  && ok "/v1beta/live without key returns 401" \
  || bad "/v1beta/live without key" "$(code "$API/v1beta/live")"

[[ "$(code -X POST "$API/v1beta/models/gemini-3.5-flash-lite:generateContent" -H 'content-type: application/json' -d '{}')" == 401 ]] \
  && ok "/v1beta :generateContent without key returns 401" \
  || bad "/v1beta :generateContent without key" "unexpected status"

[[ "$(code "$ADMIN/api/admin/clusters")" == 404 ]] \
  && ok "admin /api/admin/clusters gated without session (404)" \
  || bad "admin /api/admin/clusters gated" "$(code "$ADMIN/api/admin/clusters")"

# 4. Authenticated v4.5 Endpoint Probes (when KC_PROJECT_KEY is set)
if [[ -n "${KC_PROJECT_KEY:-}" ]]; then
  live_426=$(code -H "x-goog-api-key: $KC_PROJECT_KEY" "$API/v1beta/live?model=gemini-3.8-live")
  [[ "$live_426" == 426 ]] \
    && ok "GET /v1beta/live without Upgrade: websocket returns 426" \
    || bad "GET /v1beta/live 426 guard" "HTTP $live_426"

  gen_code=$(curl -s -o /tmp/kc_v45_gen.json -w '%{http_code}' -m 30 -X POST \
    "$API/v1beta/models/gemini-3.5-flash-lite:generateContent" \
    -H "x-goog-api-key: $KC_PROJECT_KEY" -H 'content-type: application/json' \
    -d '{"contents":[{"parts":[{"text":"Reply with OK"}]}]}')
  [[ "$gen_code" == 200 ]] \
    && ok "POST /v1beta/models/gemini-3.5-flash-lite:generateContent -> 200" \
    || bad "native :generateContent" "HTTP $gen_code $(head -c 140 /tmp/kc_v45_gen.json)"

  emb_code=$(curl -s -o /tmp/kc_v45_emb.json -w '%{http_code}' -m 30 -X POST \
    "$API/v1/embeddings" \
    -H "authorization: Bearer $KC_PROJECT_KEY" -H 'content-type: application/json' \
    -d '{"model":"gemini-embedding-001","input":"Key Collective v4.5 QA"}')
  [[ "$emb_code" == 200 ]] \
    && ok "POST /v1/embeddings -> 200" \
    || bad "POST /v1/embeddings" "HTTP $emb_code $(head -c 140 /tmp/kc_v45_emb.json)"

  dec_code=$(curl -s -o /tmp/kc_v45_dec.json -w '%{http_code}' -m 30 -X POST \
    "$API/v1beta/decisions" \
    -H "x-goog-api-key: $KC_PROJECT_KEY" -H 'content-type: application/json' \
    -d '{"model":"gemini-decision-1","input":"2+2 equals 4","questions":{"q1":{"type":"noul","instructions":"Is 2+2=4?"}}}')
  [[ "$dec_code" == 200 || "$dec_code" == 503 ]] \
    && ok "POST /v1beta/decisions reachable (HTTP $dec_code)" \
    || bad "POST /v1beta/decisions" "HTTP $dec_code $(head -c 140 /tmp/kc_v45_dec.json)"

  rm -f /tmp/kc_v45_gen.json /tmp/kc_v45_emb.json /tmp/kc_v45_dec.json
else
  skp "authenticated v4.5 probes (set KC_PROJECT_KEY=kc_proj_... to run)"
fi

echo "---- $pass passed, $fail failed, $skip skipped"
[[ $fail -eq 0 ]]
