// src/ui/Social.js — Écrans NEWS (posts admin, notifications pour tous) et
// AMIS (ajout par pseudo, demandes, présence en ligne, invitations en PARTIE
// via WebSocket : les amis mis en party entrent dans le MÊME match, même
// équipe — jusqu'à 4 pour le 4v4).
import { api } from '../api.js';
import { sfx } from '../audio.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const dateFr = (iso) => {
  try { return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  catch { return ''; }
};

export class Social {
  constructor(cb) {
    this.cb = cb;                    // { toast, onExit, net, user, onParty }
    this.el = {
      news: document.getElementById('screen-news'),
      friends: document.getElementById('screen-friends'),
      newsBack: document.getElementById('btn-news-back'),
      friendsBack: document.getElementById('btn-friends-back'),
      newsList: document.getElementById('news-list'),
      newsForm: document.getElementById('news-form'),
      newsTitle: document.getElementById('news-title'),
      newsBody: document.getElementById('news-body'),
      newsPost: document.getElementById('btn-news-post'),
      friendsList: document.getElementById('friends-list'),
      friendsAdd: document.getElementById('friend-uname'),
      friendsAddBtn: document.getElementById('btn-friend-add'),
      partyBar: document.getElementById('party-bar')
    };
    this.el.newsBack.addEventListener('click', () => { sfx.play('click'); this.close('screen-news'); });
    this.el.friendsBack.addEventListener('click', () => { sfx.play('click'); this.close('screen-friends'); });
    this.el.newsPost.addEventListener('click', () => this.postNews());
    this.el.newsList.addEventListener('click', (e) => this.newsClick(e));
    this.el.friendsAddBtn.addEventListener('click', () => this.addFriend());
    this.el.friendsAdd.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.addFriend(); });
    this.el.friendsList.addEventListener('click', (e) => this.friendsClick(e));

    // ---- Party (WebSocket) ----
    this.party = [];                 // [{uname, skin, cap, capColor, tags}]
    const net = cb.net;
    net.onMsg('party_inv', (m) => this.showInvite(m.from));
    net.onMsg('party', (m) => {
      // members = objets riches ({uname, skin, cap, capColor}) depuis la v2.2
      // (compat : anciennes chaînes simples acceptées).
      this.party = (m.members || []).map(x => typeof x === 'string' ? { uname: x } : x);
      this.renderPartyBar();
      if (this.cb.onParty) this.cb.onParty(this.party);
      if (this.party.length) this.cb.toast(`Party : ${this.party.map(p => p.uname).join(' · ')}`);
    });
    net.onMsg('party_err', (m) => {
      const MSG = { OFFLINE: 'Joueur hors ligne', IN_PARTY: 'Déjà dans une party', FULL: 'Party pleine (4 max)' };
      this.cb.toast(MSG[m.error] || 'Party : ' + (m.error || 'erreur'));
    });

    // ---- PANNEAU D'INVITATION (DOM — fiable partout, même hors écran Amis) ----
    const inv = document.createElement('div');
    inv.id = 'invite-panel';
    inv.hidden = true;
    inv.innerHTML = `
      <b id="invite-txt">—</b>
      <div class="invite-actions">
        <button id="invite-yes" class="mini-btn primary">ACCEPTER</button>
        <button id="invite-no" class="mini-btn danger">REFUSER</button>
      </div>`;
    document.body.appendChild(inv);
    this.invEl = inv;
    this._invTimer = null;
    inv.querySelector('#invite-yes').addEventListener('click', () => {
      const from = this._inviteFrom;
      this.hideInvite();
      if (!from) return;
      sfx.play('cube');
      net.send({ t: 'party_accept', uname: from });
      this.cb.toast(`Party rejointe avec ${from} !`);
    });
    inv.querySelector('#invite-no').addEventListener('click', () => this.hideInvite());
  }

  /** Invitation « pour jouer » : panneau visible sur TOUS les écrans, 20 s. */
  showInvite(from) {
    if (!from) return;
    this._inviteFrom = from;
    this.invEl.querySelector('#invite-txt').textContent = `${from} t'invite dans sa PARTIE !`;
    this.invEl.hidden = false;
    sfx.play('cube');
    clearTimeout(this._invTimer);
    this._invTimer = setTimeout(() => this.hideInvite(), 20000);
  }
  hideInvite() {
    clearTimeout(this._invTimer);
    this._inviteFrom = null;
    this.invEl.hidden = true;
  }

  async open(which) {
    for (const id of ['screen-auth', 'screen-main', 'screen-params', 'screen-trophies',
      'screen-queue', 'screen-shop', 'screen-admin']) {
      const s = document.getElementById(id);
      if (s) s.hidden = true;
    }
    if (which === 'news') {
      this.el.news.hidden = false;
      // Formulaire de publication réservé aux admins
      this.el.newsForm.hidden = !(this.cb.user && this.cb.user.is_admin);
      await this.loadNews();
    } else {
      this.el.friends.hidden = false;
      await this.loadFriends();
    }
  }

  close(which) {
    document.getElementById(which).hidden = true;
    this.cb.onExit();
  }

  // ================= NEWS =================
  async loadNews() {
    this.el.newsList.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { news } = await api.news();
      this.el.newsList.innerHTML = news.length ? news.map(n => `
        <div class="news-item" data-id="${n.id}">
          <div class="news-head"><b>${esc(n.title)}</b><span>${dateFr(n.created_at)}</span></div>
          <p>${esc(n.body)}</p>
          <span class="news-author">— ${esc(n.author || 'admin')}</span>
          ${this.cb.user && this.cb.user.is_admin
            ? '<button class="mini-btn danger" data-act="delnews">Supprimer</button>' : ''}
        </div>`).join('')
        : '<div class="footnote">Aucune news pour le moment.</div>';
    } catch (e) {
      this.el.newsList.innerHTML = `<div class="err">Erreur : ${esc(e.code || e.message)}</div>`;
    }
  }

  async newsClick(e) {
    const btn = e.target.closest('[data-act="delnews"]');
    if (!btn) return;
    const item = btn.closest('.news-item');
    if (!item) return;
    if (!confirm('Supprimer cette news ?')) return;
    try {
      await api.adminDeleteNews(Number(item.dataset.id));
      this.cb.toast('News supprimée');
      this.loadNews();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  async postNews() {
    const title = this.el.newsTitle.value.trim();
    const body = this.el.newsBody.value.trim();
    if (!title) { this.cb.toast('Titre requis'); return; }
    try {
      await api.adminPostNews(title, body);
      this.el.newsTitle.value = '';
      this.el.newsBody.value = '';
      sfx.play('cube');
      this.cb.toast('News publiée — tous les joueurs sont notifiés');
      this.loadNews();
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  // ================= AMIS =================
  async loadFriends() {
    this.el.friendsList.innerHTML = '<div class="footnote">Chargement…</div>';
    try {
      const { friends } = await api.friends();
      this.friends = friends;
      const rows = friends.length ? friends.map(f => {
        const online = f.online ? '<span class="badge ok">EN LIGNE</span>'
          : '<span class="badge nopub">HORS LIGNE</span>';
        let badge, actions;
        if (f.status === 'accepted') {
          badge = '<span class="badge pub">AMIS</span>';
          actions = `<button class="mini-btn primary" data-act="invite" data-id="${f.id}"
            data-uname="${esc(f.uname)}" ${f.online ? '' : 'disabled title="Hors ligne"'}>INVITER EN PARTIE</button>
            <button class="mini-btn danger" data-act="remove" data-id="${f.id}">Retirer</button>`;
        } else if (f.status === 'pending' && !f.mine) {
          badge = '<span class="badge pub">DEMANDE</span>';
          actions = `<button class="mini-btn primary" data-act="accept" data-id="${f.id}">ACCEPTER</button>
            <button class="mini-btn danger" data-act="remove" data-id="${f.id}">Refuser</button>`;
        } else {
          badge = '<span class="badge nopub">EN ATTENTE</span>';
          actions = `<button class="mini-btn danger" data-act="remove" data-id="${f.id}">Annuler</button>`;
        }
        return `<div class="admin-row" data-id="${f.id}">
          <b class="uname">${esc(f.uname)}</b>${badge}${online}
          <span class="grow"></span>${actions}
        </div>`;
      }).join('') : '<div class="footnote">Aucun ami — ajoute ton premier allié ci-dessus !</div>';
      this.el.friendsList.innerHTML = rows;
      this.renderPartyBar();
    } catch (e) {
      this.el.friendsList.innerHTML = `<div class="err">Erreur : ${esc(e.code || e.message)}</div>`;
    }
  }

  renderPartyBar() {
    const names = this.party.map(p => p.uname);
    this.el.partyBar.hidden = !names.length;
    this.el.partyBar.innerHTML = names.length
      ? `<b>PARTY :</b> ${names.map(esc).join(' · ')}
         <button class="mini-btn warn" data-act="leaveparty">QUITTER</button>`
      : '';
  }

  async friendsClick(e) {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const act = btn.dataset.act;
    if (act === 'leaveparty') {
      this.cb.net.send({ t: 'party_leave' });
      this.party = [];
      this.renderPartyBar();
      return;
    }
    if (act === 'invite' && btn.disabled) {
      this.cb.toast(`${btn.dataset.uname} est hors ligne — réessaie plus tard`);
      return;
    }
    try {
      if (act === 'accept') {
        await api.friendAccept(Number(btn.dataset.id));
        this.cb.toast('Ami ajouté !');
        sfx.play('cube');
        this.loadFriends();
      } else if (act === 'remove') {
        await api.friendRemove(Number(btn.dataset.id));
        this.cb.toast('Retiré');
        this.loadFriends();
      } else if (act === 'invite') {
        this.cb.net.send({ t: 'party_invite', uname: btn.dataset.uname });
        this.cb.toast(`Invitation envoyée à ${btn.dataset.uname}`);
      }
    } catch (er) { this.cb.toast('Erreur : ' + (er.code || er.message)); }
  }

  async addFriend() {
    const uname = this.el.friendsAdd.value.trim();
    if (!uname) return;
    try {
      const res = await api.friendAdd(uname);
      this.el.friendsAdd.value = '';
      this.cb.toast(res.status === 'accepted' ? `${uname} est maintenant ton ami !`
        : `Demande envoyée à ${uname}`);
      sfx.play('cube');
      this.loadFriends();
    } catch (er) {
      const MSG = { NO_SUCH_USER: 'Aucun joueur avec ce pseudo', CANNOT_SELF: 'Tu ne peux pas t\u2019ajouter toi-même',
        ALREADY_FRIENDS: 'Déjà amis', PENDING: 'Demande déjà envoyée' };
      this.cb.toast(MSG[er.code] || ('Erreur : ' + (er.code || er.message)));
    }
  }
}
