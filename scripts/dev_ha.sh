#!/usr/bin/env bash
# A real Home Assistant on :8127 with this integration, set up and ready.
#   scripts/dev_ha.sh up | send <report.json> | restart | down
# Ports 8123-8126 are taken by the owner's other integrations.
set -euo pipefail
cd "$(dirname "$0")/.."
VENV="${VENV:-$PWD/.venv-ha}/bin"
CFG="$PWD/ha_config"
PORT="${PORT:-8127}"
BASE="http://127.0.0.1:$PORT"

pids() { pgrep -f "hass --config $CFG" || true; }
wait_up() { for _ in $(seq 1 90); do curl -sf -o /dev/null "$BASE/" && return 0; sleep 1; done; echo "HA did not start"; tail -30 "$CFG/ha.log"; return 1; }
run() { nohup "$VENV/hass" --config "$CFG" > "$CFG/ha.log" 2>&1 & wait_up; }
down() { pkill -TERM -f "hass --config $CFG" 2>/dev/null || true; for _ in $(seq 1 20); do [ -z "$(pids)" ] && return 0; sleep 1; done; pkill -9 -f "hass --config $CFG" || true; }
webhook() { "$VENV/python" -c "import json;print(next(e['data']['webhook_id'] for e in json.load(open('$CFG/.storage/core.config_entries'))['data']['entries'] if e['domain']=='strength_log'))"; }

case "${1:-up}" in
  up)
    down; rm -rf "$CFG"; mkdir -p "$CFG/custom_components"
    ln -sfn "$PWD/custom_components/strength_log" "$CFG/custom_components/strength_log"
    cat > "$CFG/configuration.yaml" <<YAML
homeassistant:
  name: Strength (dev)
  time_zone: Europe/Kyiv
  country: UA
  language: uk
  external_url: https://ha.example.com
http:
  server_host: 127.0.0.1
  server_port: $PORT
frontend:
config:
logger:
  default: warning
YAML
    run
    TOKEN=$("$VENV/python" scripts/ha_auth.py "$BASE" admin strength1234 | tail -1)
    echo "$TOKEN" > "$CFG/.ha_token"
    flow=$(curl -sf -X POST "$BASE/api/config/config_entries/flow" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{"handler":"strength_log"}' | "$VENV/python" -c 'import json,sys;print(json.load(sys.stdin)["flow_id"])')
    curl -sf -X POST "$BASE/api/config/config_entries/flow/$flow" -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' -d '{}' > /dev/null
    # Home Assistant writes a new entry to disk a little later
    for _ in $(seq 1 60); do webhook > /dev/null 2>&1 && break; sleep 1; done
    echo "ready: $BASE/strength-log (admin / strength1234)" ;;
  send) curl -s -w '\n%{http_code}\n' -X POST "$BASE/api/webhook/$(webhook)" -H 'Content-Type: application/json' --data-binary "@${2:?report}" ;;
  restart) down; run ;;
  down) down; echo stopped ;;
esac
