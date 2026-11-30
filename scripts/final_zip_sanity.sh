#!/bin/bash
# scripts/final_zip_sanity.sh — Simule un déploiement Render depuis le zip :
# 0 marqueur de conflit → node --check complet → npm install → boot → endpoints.
set -e
cd "$(dirname "$0")/.."
ZIP="${1:-/home/z/my-project/download/oxide.zip}"
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

echo "[1/5] Décompression $ZIP → $OUT"
unzip -q "$ZIP" -d "$OUT"

echo "[2/5] Marqueurs de conflit (code réel, hors scripts de test)"
# Le zip est archivé avec le préfixe bunker/ (git archive --prefix=bunker/)
SRC="$OUT/bunker"
if rg -n '^(<{7}|={7}|>{7})' "$SRC/server" "$SRC/src" "$SRC/public/index.html" "$SRC/public/css" > /tmp/marker_check.txt 2>/dev/null && [ -s /tmp/marker_check.txt ]; then
  echo "✗ MARQUEURS TROUVÉS :"; cat /tmp/marker_check.txt; exit 1
fi
echo "  ✔ 0 marqueur"

echo "[3/5] node --check sur tous les .js du projet"
FAIL=0
FILES=$(rg --files "$SRC/server" "$SRC/src" "$SRC/scripts" --glob '*.js' 2>/dev/null | grep . || true)
TOTAL=0
while IFS= read -r f; do
  [ -z "$f" ] && continue
  TOTAL=$((TOTAL+1))
  node --check "$f" 2>/tmp/check_err.txt || { echo "✗ $f : $(cat /tmp/check_err.txt)"; FAIL=1; }
done <<< "$FILES"
if [ "$FAIL" = "0" ] && [ "$TOTAL" -gt 0 ]; then echo "  ✔ syntaxe OK ($TOTAL fichiers)"; else { echo "✗ aucun fichier à vérifier"; exit 1; } fi

echo "[4/5] npm install (comme le build Render)"
cd "$SRC"
npm ci --no-audit --no-fund > /dev/null 2>&1 || npm install --no-audit --no-fund > /dev/null 2>&1
[ -d node_modules ] && echo "  ✔ dépendances installées"

echo "[5/5] Boot + endpoints (sqlite jetable, port 3212)"
rm -f /tmp/zip_sanity.db*
DB_DRIVER=sqlite SQLITE_FILE=/tmp/zip_sanity.db PORT=3212 node server/index.js > /tmp/zip_boot.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null || true' EXIT
UP=0
for i in $(seq 1 40); do
  if curl -sf -m 2 http://localhost:3212/api/health > /dev/null 2>&1; then UP=1; break; fi
  sleep 0.5
done
[ "$UP" = "1" ] && echo "  ✔ /api/health" || { echo "✗ boot raté"; cat /tmp/zip_boot.log; exit 1; }
curl -sf -m 2 http://localhost:3212/ | rg -q 'btn-play' && echo "  ✔ GET / (JOUER)"
curl -sf -m 2 http://localhost:3212/src/main.js | rg -q 'GameScene' && echo "  ✔ GET /src/main.js"
curl -sf -m 2 -X POST http://localhost:3212/api/auth/register -H 'Content-Type: application/json' \
  -d '{"uname":"zipcheck","pword":"test1234"}' | rg -q '"fighter"' && echo "  ✔ register → user.fighter présent"
echo "=== ZIP SANITY OK ==="
