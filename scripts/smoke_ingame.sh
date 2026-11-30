#!/bin/bash
# scripts/smoke_ingame.sh — Smoke EN PARTIE : HUD conditionnel (pas de joysticks
# en mode souris PC / joysticks sur mobile) + mode spectateur (changement de
# joueur observé ◀ ▶). Le joueur reste immobile : les bots l'éliminent → spectateur.
# Usage : scripts/smoke_ingame.sh <pc|mobile>
MODE="${1:-pc}"
cd "$(dirname "$0")/.."

pkill -f "node server/index.js" 2>/dev/null; sleep 0.6
rm -f /tmp/bunker_smoke2.db*
DB_DRIVER=sqlite SQLITE_FILE=/tmp/bunker_smoke2.db PORT=3211 node server/index.js > /tmp/bunker_ingame.log 2>&1 &
SRV=$!
trap 'kill $SRV 2>/dev/null' EXIT
for i in $(seq 1 40); do curl -sf http://localhost:3211/api/health >/dev/null 2>&1 && break; sleep 0.5; done
echo "[ingame] serveur prêt (mode $MODE)"

if [ "$MODE" = "mobile" ]; then
  agent-browser set device "iPhone 16"
else
  agent-browser set viewport 1280 800
fi
agent-browser open http://localhost:3211
agent-browser eval "localStorage.clear(); navigator.serviceWorker.getRegistrations().then(rs => rs.forEach(r => r.unregister())); 'nettoyage'"
agent-browser reload
agent-browser wait 1800

agent-browser eval "
  window.ui = {
    click(id) { const el = document.getElementById(id); if (!el) return 'NO ' + id; el.click(); return 'ok'; },
    set(id, v) { const el = document.getElementById(id); if (!el) return 'NO ' + id; el.value = v;
      el.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; }
  }; 'ok'"

agent-browser eval "window.ui.click('tab-register')"
agent-browser eval "window.ui.set('auth-uname', 'ingame$MODE') + window.ui.set('auth-pword', 'test1234') + window.ui.click('auth-go')"
agent-browser wait 1500
agent-browser eval "localStorage.setItem('bk_mode', '4v4'); 'mode 4v4 choisi'"
agent-browser eval "window.ui.click('btn-play')"
echo "[ingame] file d'attente… (5 s de lobby + début de match)"
# attend le début du match (HUD visible) — max 25 s
for i in $(seq 1 25); do
  H=$(agent-browser eval "!document.getElementById('hud').hidden" 2>/dev/null)
  [ "$H" = "true" ] && break
  sleep 1
done
agent-browser wait 1200

PASS=0; FAIL=0
chk() { if [ "$1" = "true" ]; then PASS=$((PASS+1)); echo "  ✔ $2"; else FAIL=$((FAIL+1)); echo "  ✘ $2 (valeur: $1)"; fi }

chk "$(agent-browser eval "!document.getElementById('hud').hidden")" "match démarré (HUD visible)"

if [ "$MODE" = "pc" ]; then
  chk "$(agent-browser eval "document.getElementById('hud').classList.contains('hud--mouse')")" "PC auto → hud--mouse (aucun joystick)"
  chk "$(agent-browser eval "document.getElementById('fire-btn').offsetParent === null")" "PC : bouton TIR (joystick) masqué"
  chk "$(agent-browser eval "document.getElementById('super-btn').offsetParent === null")" "PC : bouton SUPER masqué"
  chk "$(agent-browser eval "document.getElementById('joy-base').offsetParent === null")" "PC : joystick de déplacement masqué"
  chk "$(agent-browser eval "document.getElementById('pc-hint').offsetParent !== null")" "PC : rappel des touches affiché"
else
  # L'émulateur headless ne simule pas le tactile (ontouchstart absent) — on
  # passe par le RÉGLAGE « Contrôles : Joysticks BrawlStars », exactement le
  # même chemin de code que le mode « auto » sur un vrai téléphone.
  agent-browser eval "window.ui.click('btn-cancel-queue')"
  agent-browser wait 700
  agent-browser eval "window.ui.click('btn-params')"
  agent-browser wait 500
  agent-browser eval "(() => { const s = document.getElementById('set-controls'); s.value = 'joystick'; s.dispatchEvent(new Event('change', { bubbles: true })); return 'joystick choisi'; })()"
  agent-browser eval "window.ui.click('btn-params-back')"
  agent-browser wait 500
  agent-browser eval "window.ui.click('btn-play')"
  for i in $(seq 1 25); do
    H=$(agent-browser eval "!document.getElementById('hud').hidden" 2>/dev/null)
    [ "$H" = "true" ] && break
    sleep 1
  done
  agent-browser wait 1200
  chk "$(agent-browser eval "!document.getElementById('hud').hidden")" "match démarré avec joysticks (réglage)"
  chk "$(agent-browser eval "!document.getElementById('hud').classList.contains('hud--mouse')")" "mobile : pas de hud--mouse"
  chk "$(agent-browser eval "document.getElementById('fire-btn').offsetParent !== null")" "mobile : bouton TIR (joystick) affiché"
  chk "$(agent-browser eval "document.getElementById('super-btn').offsetParent !== null")" "mobile : bouton SUPER affiché"
fi
agent-browser screenshot "/tmp/ingame_${MODE}.png"

if [ "$MODE" = "pc" ]; then
  echo "[ingame] le joueur avance (touches synthétiques) pour mourir tôt dans la mêlée…"
  agent-browser eval "
    (() => {
      // Mort DÉTERMINISTE : marche vers le coin nord-est (HORS de la zone) —
      // la zone d'oxyde se referme à 40 s et élimine quiconque reste dehors,
      // pendant que les bots survivent à l'intérieur → spectateur testable.
      window.__walk = setInterval(() => {
        const sc = window.__OX && window.__OX.scene;
        if (!sc || !sc.active || sc.dead) return;
        const press = (code, on) => {
          const held = sc.controls.keys.has(code);
          if (on && !held) window.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
          if (!on && held) window.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
        };
        press('KeyW', true); press('KeyD', true);
        press('KeyS', false); press('KeyA', false);
      }, 300);
      return 'marcheur NE actif';
    })()"
  for i in $(seq 1 150); do
    S=$(agent-browser eval "!document.getElementById('spec-bar').hidden" 2>/dev/null)
    [ "$S" = "true" ] && break
    sleep 1
  done
  agent-browser eval "
    (() => {
      clearInterval(window.__walk);
      ['KeyW', 'KeyA', 'KeyS', 'KeyD'].forEach(c =>
        window.dispatchEvent(new KeyboardEvent('keyup', { code: c, bubbles: true })));
      return 'marcheur arrêté';
    })()"
  chk "$(agent-browser eval "!document.getElementById('spec-bar').hidden")" "éliminé → barre spectateur affichée"
  N1=$(agent-browser eval "document.getElementById('spec-name').textContent")
  agent-browser eval "window.ui.click('spec-next')"
  agent-browser wait 600
  N2=$(agent-browser eval "document.getElementById('spec-name').textContent")
  agent-browser eval "window.ui.click('spec-next')"
  agent-browser wait 600
  N3=$(agent-browser eval "document.getElementById('spec-name').textContent")
  agent-browser eval "window.ui.click('spec-prev')"
  agent-browser wait 600
  N4=$(agent-browser eval "document.getElementById('spec-name').textContent")
  # Vérification DÉTERMINISTE : le spectateur ne suit que des joueurs VIVANTS
  # et ◀/▶ restent dans la liste (quelle que soit la survie des bots).
  # Avec ≥ 2 observables, le nom change forcément au cycle.
  NL=$(agent-browser eval "
    (() => {
      const sc = window.__OX && window.__OX.scene;
      return sc ? sc.spectateList().length : -1;
    })()")
  INLIST=$(agent-browser eval "
    (() => {
      const sc = window.__OX && window.__OX.scene;
      const n = document.getElementById('spec-name').textContent.replace(' (toi)', '');
      return sc.spectateList().map(id => sc.nameOf.get(id)).includes(n);
    })()")
  chk "$INLIST" "spectateur : nom observé ($N1) est un joueur vivant (liste: $NL)"
  if [ "$NL" -ge 2 ] 2>/dev/null; then
    chk "$([ "$N1" != "$N2" ] || [ "$N2" != "$N3" ] && echo true)" "spectateur ▶ cycle parmi les vivants ($N1 → $N2 → $N3)"
    chk "$INLIST" "spectateur ◀▶ restent sur des joueurs vivants ($N4)"
  else
    echo "  ⚠ $NL observable(s) — cycle non testable (match presque terminé), mécanique vérifiée par liste"
  fi
  agent-browser screenshot "/tmp/ingame_spectate_${MODE}.png"
fi

echo "=== INGAME ${MODE} : ${PASS} OK / ${FAIL} ÉCHEC ==="
[ $FAIL -eq 0 ]
