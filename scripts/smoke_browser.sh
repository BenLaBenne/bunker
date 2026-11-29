#!/bin/bash
# scripts/smoke_browser.sh — Smoke test navigateur en UNE session unique.
# NB : le pipeline d'input CDP de ce build headless est capricieux → les
# interactions passent par eval (el.click() + dispatchEvent), ce qui teste la
# même logique UI (listeners, fetch, rendu).
# Usage : scripts/smoke_browser.sh <pc|mobile>
MODE="${1:-pc}"
cd "$(dirname "$0")/.."

pkill -f "node server/index.js" 2>/dev/null; sleep 0.6
rm -f /tmp/bunker_smoke.db*
DB_DRIVER=sqlite SQLITE_FILE=/tmp/bunker_smoke.db PORT=3210 node server/index.js > /tmp/bunker_smoke.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf http://localhost:3210/api/health >/dev/null 2>&1 && break; sleep 0.5; done
echo "[smoke] serveur prêt (pid $SRV, mode $MODE)"

if [ "$MODE" = "mobile" ]; then
  agent-browser set device "iPhone 16"
else
  agent-browser set viewport 1280 800
fi
agent-browser open http://localhost:3210
agent-browser eval "localStorage.clear(); navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())); 'nettoyage'"
agent-browser reload
agent-browser wait 1800
echo "--- erreurs JS au chargement ---"
agent-browser errors

PASS=0; FAIL=0
chk() { if [ "$1" = "true" ]; then PASS=$((PASS+1)); echo "  ✔ $2"; else FAIL=$((FAIL+1)); echo "  ✘ $2 (valeur: $1)"; fi }

# Helper injecté : clic + remplissage programmatiques (mêmes listeners que la souris)
agent-browser eval "
  window.ui = {
    click(id) { const el = document.getElementById(id); if (!el) return 'NO ' + id; el.click(); return 'ok'; },
    set(id, v) { const el = document.getElementById(id); if (!el) return 'NO ' + id;
      el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; },
    qs(sel) { const el = document.querySelector(sel); if (!el) return 'NO ' + sel; el.click(); return 'ok'; },
    vis(sel) { const el = document.querySelector(sel); return el ? (el.offsetParent !== null || !el.hidden) : false; }
  }; 'helpers ok'"

# ---- Inscription (1er compte = admin) ----
agent-browser eval "window.ui.click('tab-register')"
agent-browser eval "window.ui.set('auth-uname', 'admintest') + '/' + window.ui.set('auth-pword', 'test1234') + '/' + window.ui.click('auth-go')"
agent-browser wait 1600
chk "$(agent-browser eval "!document.getElementById('screen-main').hidden")" "inscription → écran principal"
chk "$(agent-browser eval "!document.getElementById('btn-admin').hidden")" "bouton ADMIN visible (is_admin=1)"

# ---- Panneau admin : onglet utilisateurs ----
agent-browser eval "window.ui.click('btn-admin')"
agent-browser wait 1100
chk "$(agent-browser eval "!document.getElementById('screen-admin').hidden")" "clic ADMIN → panneau ouvert"
chk "$(agent-browser eval "document.querySelectorAll('#admin-users .admin-row').length >= 1")" "liste utilisateurs rendue"
agent-browser screenshot "/tmp/smoke_admin_users_${MODE}.png"

# ---- Onglet fighters : liste + formulaire ----
agent-browser eval "window.ui.click('atab-fighters')"
agent-browser wait 900
chk "$(agent-browser eval "document.querySelectorAll('#admin-fighters .fighter-card').length === 6")" "6 fighters listés"
agent-browser eval "window.ui.qs(\"#admin-fighters [data-act='new']\")"
agent-browser wait 700
chk "$(agent-browser eval "!!document.getElementById('af-form')")" "formulaire nouveau fighter ouvert"
agent-browser screenshot "/tmp/smoke_admin_form_${MODE}.png"
agent-browser eval "window.ui.qs(\"#af-form [data-act='cancel']\")"
agent-browser wait 500

# ---- Onglet cartes + éditeur ----
agent-browser eval "window.ui.click('atab-maps')"
agent-browser wait 900
chk "$(agent-browser eval "document.querySelectorAll('#admin-maps .admin-row').length >= 1")" "carte seedée listée"
agent-browser eval "window.ui.qs(\"#admin-maps [data-act='edit']\")"
agent-browser wait 800
chk "$(agent-browser eval "!!document.getElementById('mapedit-canvas')")" "éditeur de map ouvert (canvas)"
agent-browser eval "window.__statsAvant = document.getElementById('me-stats').textContent; 'ok'"
# SYMÉTRIE 4× (active par défaut) : un tracé ajoute 4 murs (4 quadrants)
agent-browser eval "
  (() => {
    const cv = document.getElementById('mapedit-canvas');
    const r = cv.getBoundingClientRect();
    const pe = (el, t, x, y) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerId: 7, isPrimary: true }));
    pe(cv, 'pointerdown', r.left + 120, r.top + 120);
    window.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: r.left + 260, clientY: r.top + 190, pointerId: 7, isPrimary: true }));
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + 260, clientY: r.top + 190, pointerId: 7, isPrimary: true }));
    return document.getElementById('me-stats').textContent;
  })()"
agent-browser wait 300
chk "$(agent-browser eval "
  (() => {
    const n = s => (s.match(/(\d+) murs/) || [0,0])[1];
    const av = window.__statsAvant || '', ap = document.getElementById('me-stats').textContent;
    return Number(n(ap)) === Number(n(av)) + 4;
  })()")" "mur ajouté avec SYMÉTRIE 4× (+4)"
# Désactive la symétrie → +1 par pose ; pose une caisse hors des murs
agent-browser eval "document.querySelector(\"#me-tools [data-act='sym']\").click(); 'ok'"
agent-browser eval "
  (() => {
    const cv = document.getElementById('mapedit-canvas');
    const r = cv.getBoundingClientRect();
    const pe = (el, t, x, y) => el.dispatchEvent(new PointerEvent(t, { bubbles: true, clientX: x, clientY: y, pointerId: 7, isPrimary: true }));
    document.querySelector(\"#me-tools [data-tool='crate']\").click();
    pe(cv, 'pointerdown', r.left + r.width * 0.85, r.top + r.height * 0.50);
    window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: r.left + r.width * 0.85, clientY: r.top + r.height * 0.50, pointerId: 7, isPrimary: true }));
    return document.getElementById('me-stats').textContent;
  })()"
agent-browser wait 400
chk "$(agent-browser eval "
  (() => {
    const c = s => (s.match(/(\d+) caisses/) || [0,0])[1];
    const av = window.__statsAvant || '', ap = document.getElementById('me-stats').textContent;
    return Number(c(ap)) === Number(c(av)) + 1;
  })()")" "caisse ajoutée sans symétrie (+1)"
agent-browser screenshot "/tmp/smoke_admin_maps_${MODE}.png"
agent-browser eval "window.ui.qs(\"#admin-maps [data-act='savemap']\")"
agent-browser wait 1100
chk "$(agent-browser eval "!document.getElementById('mapedit-canvas') && document.querySelectorAll('#admin-maps .admin-row').length >= 1")" "carte enregistrée → retour liste (éditeur fermé)"
agent-browser eval "window.ui.click('btn-admin-back')"
agent-browser wait 700
chk "$(agent-browser eval "!document.getElementById('screen-main').hidden")" "RETOUR → menu principal"

# ---- JOUER : file d'attente + sélection fighter ----
agent-browser eval "window.ui.click('btn-play')"
agent-browser wait 1200
chk "$(agent-browser eval "!document.getElementById('screen-queue').hidden")" "file d'attente + sélection fighter (avant départ)"
chk "$(agent-browser eval "document.querySelectorAll('#queue-fighters .fighter-mini:not(.locked)').length === 1")" "1 fighter débloqué à 0 trophée"
agent-browser screenshot "/tmp/smoke_queue_${MODE}.png"
agent-browser eval "window.ui.click('btn-cancel-queue')"
agent-browser wait 500
chk "$(agent-browser eval "!document.getElementById('screen-main').hidden")" "annulation file → menu"

echo "=== SMOKE ${MODE} : ${PASS} OK / ${FAIL} ÉCHEC ==="
[ $FAIL -eq 0 ]
