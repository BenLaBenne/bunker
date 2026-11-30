#!/bin/bash
# scripts/build_zip.sh — Reconstruit le livrable download/oxide.zip depuis git HEAD.
# IMPORTANT : toujours COMMITTER AVANT (git archive = HEAD).
set -e
cd "$(dirname "$0")/.."
OUT=/home/z/my-project/download/oxide.zip
rm -f "$OUT"
git archive --format=zip --prefix=bunker/ -o "$OUT" HEAD
ls -la "$OUT"
python3 - <<'EOF'
import zipfile
z = zipfile.ZipFile('/home/z/my-project/download/oxide.zip')
names = z.namelist()
print('fichiers dans le zip :', len(names))
bad = [n for n in names if '__pycache__' in n or '/data/' in n or 'node_modules' in n]
print('fichiers indésirables :', bad if bad else 'aucun')
for probe in ['bunker/server/index.js', 'bunker/server/game/capacities.js', 'bunker/public/index.html', 'bunker/README.md']:
    print('présent :', probe, probe in names)
EOF
