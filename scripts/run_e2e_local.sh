#!/bin/bash
# scripts/run_e2e_local.sh — Chaîne complète locale OXIDE v2 :
#   deps → simulation migration v2 → tests mécaniques (capacités + core) →
#   tests admin → serveur réel sqlite jetable → e2e HTTP+WS → kill
set -e
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
fi

FAILED=0
step() {
  echo ""
  echo "=========================================================="
  echo "== $1"
  echo "=========================================================="
}

step "1/6 — Simulation migration base v2 → OXIDE v2"
node scripts/test_migration_v2.js || FAILED=1

step "2/6 — Mécaniques (capacités : attaques + supers)"
node scripts/test_capacities.js || FAILED=1

step "3/7 — Mécaniques (équipes, spawns, grenades, vision)"
node scripts/test_v6_core.js || FAILED=1
node scripts/test_grenade_dmg.js || FAILED=1

step "4/7 — WebSocket (party 2v2, grenades only, tir)"
node scripts/test_v6_ws.js || FAILED=1

step "5/6 — Correctifs admin (maps v2 + capacités)"
node scripts/test_admin_bugs.js || FAILED=1

step "6/6 — E2E HTTP + WS (serveur réel :3210)"
rm -f /tmp/bunker_e2e.db /tmp/bunker_e2e.db-wal /tmp/bunker_e2e.db-shm
DB_DRIVER=sqlite SQLITE_FILE=/tmp/bunker_e2e.db PORT=3210 node server/index.js &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT

for i in $(seq 1 40); do
  if curl -sf http://localhost:3210/api/health > /dev/null 2>&1; then break; fi
  sleep 0.5
done
echo "[e2e] serveur prêt"
node scripts/test_e2e.js http://localhost:3210 || FAILED=1

echo ""
if [ "$FAILED" = "0" ]; then
  echo "=== CHAÎNE COMPLÈTE : TOUT VERT ==="
else
  echo "=== CHAÎNE COMPLÈTE : ÉCHEC(S) ==="
  exit 1
fi
