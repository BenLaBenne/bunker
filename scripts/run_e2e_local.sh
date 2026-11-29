#!/bin/bash
# scripts/run_e2e_local.sh — e2e autonome : deps → BDD sqlite jetable → boot :3210 → test → kill
set -e
cd "$(dirname "$0")/.."

if [ ! -d node_modules ]; then
  npm ci --no-audit --no-fund 2>/dev/null || npm install --no-audit --no-fund
fi

rm -f /tmp/bunker_e2e.db /tmp/bunker_e2e.db-wal /tmp/bunker_e2e.db-shm
DB_DRIVER=sqlite SQLITE_FILE=/tmp/bunker_e2e.db PORT=3210 node server/index.js &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT

for i in $(seq 1 40); do
  if curl -sf http://localhost:3210/api/health > /dev/null 2>&1; then break; fi
  sleep 0.5
done
echo "[e2e] serveur prêt"
node scripts/test_e2e.js http://localhost:3210
