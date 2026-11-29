// src/ui/Screens.js — Écrans MINIMAUX : authentification + menu à deux boutons
// (PLAY / Éditer les maps) + liste des maps perso + éditeur. Tout le méta-game
// (boutique, amis, clans, pass, quêtes, cadeaux, news, classements) a été retiré
// du client : le gameplay d'abord. Les API serveur restent intactes.
import { h, clear, toast } from './dom.js';
import { t, setLang } from './i18n.js';
import { api } from './api.js';
import { state, loadMeta, loadInventory } from './state.js';
import { audio } from '../audio/AudioManager.js';

export class Screens {
  constructor(root, { onPlay, onAdmin, onLogout }) {
    this.root = root;
    this.onPlay = onPlay;
    this.onAdmin = onAdmin;
    this.onLogout = onLogout;
  }

  /* ---------------- auth ---------------- */

  showAuth() {
    clear(this.root);
    let mode = 'login';
    const wrap = h('div', { class: 'scene' },
      h('div', { class: 'lobby-bg' }),
      h('div', { class: 'auth-wrap' },
        this.authCard = h('div', { class: 'auth-card' })
      )
    );
    this.root.append(wrap);

    const render = () => {
      clear(this.authCard);
      this.authCard.append(
        h('div', { class: 'auth-logo' }, '☣ BUNKER'),
        h('div', { class: 'auth-sub' }, 'Survival multijoueur — bunker A-7'),
        h('div', { class: 'auth-tabs' },
          h('button', {
            class: mode === 'login' ? 'active' : '',
            onclick: () => { mode = 'login'; render(); }
          }, t('auth_login')),
          h('button', {
            class: mode === 'register' ? 'active' : '',
            onclick: () => { mode = 'register'; render(); }
          }, t('auth_register'))
        )
      );
      const unameInput = h('input', { placeholder: t('auth_uname'), maxlength: 16, autocomplete: 'username' });
      const pwordInput = h('input', { placeholder: t('auth_pword'), type: 'password', autocomplete: mode === 'login' ? 'current-password' : 'new-password' });
      const errEl = h('div', { class: 'form-error' });
      const submit = async () => {
        errEl.textContent = '';
        submitBtn.disabled = true;
        audio.resume(); audio.play('click');
        try {
          const res = await api.post(`/api/auth/${mode}`, { uname: unameInput.value, pword: pwordInput.value });
          state.user = res.user;
          setLang(res.user.lang || 'fr');
          await loadMeta();
          await loadInventory();
          this.showLobby('play');
        } catch (e) {
          errEl.textContent = e.message || t('server_error');
          audio.play('hit');
        } finally {
          submitBtn.disabled = false;
        }
      };
      const submitBtn = h('button', { class: 'btn primary large', style: { width: '100%', marginTop: '6px' }, onclick: submit }, t('auth_go'));
      const form = h('div', {},
        h('div', { class: 'field' }, h('label', {}, t('auth_uname')), unameInput),
        h('div', { class: 'field' },
          h('label', {}, t('auth_pword')),
          pwordInput,
          mode === 'register' ? h('div', { class: 'muted' }, t('auth_pword_hint')) : null
        ),
        errEl, submitBtn
      );
      if (mode === 'register') form.append(h('div', { class: 'muted', style: { marginTop: '8px' } }, '★ ', t('auth_first_admin')));
      form.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      this.authCard.append(form);
    };
    render();
  }

  /* ---------------- menu minimal : PLAY / ÉDITER LES MAPS ---------------- */

  showLobby(view = 'play') {
    clear(this.root);
    const u = state.user;
    this.view = view === 'maps' ? 'maps' : 'home';

    // sélecteur de map (défaut + maps perso) — utilisé par PLAY
    const mapSel = h('select', { class: 'map-select', 'aria-label': t('map_select') },
      h('option', { value: 'bunker_a7' }, '☣ Bunker A-7'));
    mapSel.value = state.currentMapId || 'bunker_a7';
    mapSel.addEventListener('change', () => { state.currentMapId = mapSel.value; audio.play('click'); });
    api.get('/api/maps/mine').then(d => {
      for (const m of d.maps) mapSel.append(h('option', { value: m.id }, m.name + (m.published ? ' 📤' : '')));
      mapSel.value = state.currentMapId || 'bunker_a7';
    }).catch(() => { /* liste perso indisponible → défaut seulement */ });

    const menu = h('div', { class: 'auth-wrap' },
      h('div', { class: 'auth-card', style: { textAlign: 'center', minWidth: '320px' } },
        h('div', { class: 'auth-logo' }, '☣ BUNKER'),
        h('div', { class: 'auth-sub' }, t('play_desc')),
        h('div', { class: 'field', style: { textAlign: 'left' } }, h('label', {}, t('map_select')), mapSel),
        h('button', {
          class: 'btn primary large', style: { width: '100%', marginTop: '14px', fontSize: '22px', padding: '16px' },
          onclick: () => { audio.play('purchase'); this.onPlay(); }
        }, '▶ ', t('play')),
        h('button', {
          class: 'btn large', style: { width: '100%', marginTop: '10px', fontSize: '17px', padding: '13px' },
          onclick: () => { audio.play('click'); this.showLobby('maps'); }
        }, '🗺 ', t('maps_editor'))
      )
    );

    // pied de menu : pseudo · niveau — admin (masqué) — logout
    const footer = h('div', { class: 'menu-footer' },
      h('span', { class: 'muted' }, `${u.uname} · ${t('level')} ${u.level}`),
      h('span', { class: 'spacer' }),
      u.is_admin ? h('button', {
        class: 'chip clickable', title: t('admin'), onclick: () => this.onAdmin?.()
      }, '🛠') : null,
      h('button', {
        class: 'chip clickable', title: 'logout',
        onclick: async () => { try { await api.post('/api/auth/logout'); } catch { /* noop */ } this.onLogout?.(); }
      }, '⏻')
    );

    const scene = h('div', { class: 'scene' }, h('div', { class: 'lobby-bg' }), menu, footer);
    this.root.append(scene);
    if (this.view === 'maps') this.renderMaps();
  }

  /* ---------------- maps perso (liste + éditeur) ---------------- */

  renderMaps() {
    clear(this.root);
    const listWrap2 = h('div');
    const listWrap = h('div', { class: 'auth-wrap', style: { maxWidth: '720px', width: '100%' } },
      h('div', { class: 'auth-card' },
        h('div', { class: 'row', style: { justifyContent: 'space-between', alignItems: 'center' } },
          h('button', { class: 'btn small', onclick: () => this.showLobby('play') }, '←'),
          h('div', { class: 'auth-sub' }, '🗺 ', t('my_maps')),
          h('button', {
            class: 'btn small primary', onclick: async () => {
              try {
                const r = await api.post('/api/maps/mine', { name: 'Ma map' });
                this.openEditor(r.id);
              } catch (e) { toast(e.message || 'error', 'error'); }
            }
          }, '＋ ' + t('new_map'))
        ),
        listWrap2
      )
    );
    this.root.append(listWrap);
    const refresh = async () => {
      clear(listWrap2);
      try {
        const d = await api.get('/api/maps/mine');
        if (!d.maps.length) {
          listWrap2.append(h('div', { class: 'muted' }, t('none')));
          return;
        }
        for (const m of d.maps) {
          listWrap2.append(h('div', { class: 'card' },
            h('canvas', { width: 200, height: 100, 'data-mycard': m.id }),
            h('div', { class: 'card-title' }, '🗺 ', m.name, m.published ? ' 📤' : ''),
            h('div', { class: 'card-desc' }, new Date(m.updated_at).toLocaleString()),
            h('div', { class: 'row' },
              h('button', { class: 'btn small primary', onclick: () => this.openEditor(m.id) }, '✏ ' + t('edit')),
              h('button', {
                class: 'btn small', onclick: () => {
                  // test contre les bots (même non publiée)
                  state.currentMapId = m.id;
                  this.onPlay({ mapId: m.id, test: true });
                }
              }, '▶ ' + t('play_bots')),
              h('button', {
                class: 'btn small danger', onclick: async () => {
                  if (!confirm(t('confirm_delete'))) return;
                  try { await api.del(`/api/maps/mine/${m.id}`); refresh(); } catch (e) { toast(e.message || e.code, 'error'); }
                }
              }, '🗑')
            )
          ));
        }
        for (const cv of listWrap2.querySelectorAll('canvas[data-mycard]')) {
          this.drawMyMapCard(cv, cv.dataset.mycard);
        }
      } catch (e) {
        listWrap2.append(h('div', { class: 'muted' }, t('server_error')));
      }
    };
    refresh();
    this.refreshMyMaps = refresh;
  }

  openEditor(mapId) {
    clear(this.root);
    const host = h('div', { style: { height: '100%' } });
    this.root.append(host);
    const apiBase = '/api/maps/mine';
    import('../game/MapEditor.js').then(({ MapEditor }) => {
      this.mapEditor = new MapEditor(host, {
        load: async () => (await api.get(`${apiBase}/${mapId}`)).map,
        save: async (payload) => {
          await api.put(`${apiBase}/${mapId}`, payload);
          this.refreshMyMaps?.();
        },
        onPlay: (opts) => this.onPlay(opts),
        onExit: () => { this.mapEditor = null; this.showLobby('maps'); }
      });
    });
  }

  /** Aperçu d'une map personnelle (format 2). */
  drawMyMapCard(canvas, mapId) {
    api.get(`/api/maps/mine/${mapId}`).then(d => {
      const data = d.map?.data;
      if (!data) return;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0a0d0f'; ctx.fillRect(0, 0, 200, 100);
      const sx = 200 / data.w, sy = 100 / data.h;
      (data.floorGrid || []).forEach((row, y) => {
        for (let x = 0; x < row.length; x++) {
          if (row[x] === ' ') continue;
          ctx.fillStyle = row[x] === 'x' ? '#5a5030' : '#2b3a42';
          ctx.fillRect(x * sx, y * sy, Math.ceil(sx), Math.ceil(sy));
        }
      });
      ctx.strokeStyle = '#5c6c78';
      ctx.lineWidth = 1;
      for (const [x1, y1, x2, y2] of (data.walls?.lines || [])) {
        ctx.beginPath(); ctx.moveTo(x1 * sx, y1 * sy); ctx.lineTo(x2 * sx, y2 * sy); ctx.stroke();
      }
      for (const st of (data.stations || [])) {
        ctx.fillStyle = '#ff5d5d';
        ctx.fillRect(st.x * sx - 2, st.y * sy - 2, 4, 4);
      }
    }).catch(() => { /* carte sans aperçu */ });
  }
}
