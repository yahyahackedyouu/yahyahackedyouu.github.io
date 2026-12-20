/* Neon Purge — live co-op client + Squad Hub
 * Speaks to the Node WebSocket server (server.js): callsign linking, friends by username,
 * invites, open adventures, private party lobbies and realtime co-op snapshots.
 * Loaded before game.js and exposes window.NeonNet + its own Squad Hub DOM bindings.
 */
(() => {
  'use strict';

  // Optional: put a deployed server URL here (for example 'wss://neon-purge-coop.onrender.com/ws').
  // Leave empty for same-origin servers (npm start) or use ?server=wss://... in the page URL.
  const CONFIGURED_SERVER = '';

  const TOKEN_KEY = 'neonpurge.pilot.token.v1';
  const NAME_KEY = 'neonpurge.pilot.name.v1';
  const SERVER_KEY = 'neonpurge.server.v1';
  const INVITE_TTL = 120000;

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');

  function safeGet(key) { try { return localStorage.getItem(key) || ''; } catch (err) { return ''; } }
  function safeSet(key, val) { try { localStorage.setItem(key, val); } catch (err) { /* ignore */ } }
  function safeDel(key) { try { localStorage.removeItem(key); } catch (err) { /* ignore */ } }

  function makeToken() {
    if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    const arr = new Uint8Array(20);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    return Array.from(arr).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
  }

  function getToken() {
    let token = safeGet(TOKEN_KEY);
    if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
      token = makeToken();
      safeSet(TOKEN_KEY, token);
    }
    return token;
  }

  function normalizeServerUrl(raw) {
    let s = String(raw || '').trim();
    if (!s) return '';
    if (/^http:\/\//i.test(s)) s = 'ws://' + s.slice(7);
    else if (/^https:\/\//i.test(s)) s = 'wss://' + s.slice(8);
    else if (!/^wss?:\/\//i.test(s)) s = (location.protocol === 'https:' ? 'wss://' : 'ws://') + s;
    try {
      const u = new URL(s);
      if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return '';
      if (!u.pathname || u.pathname === '/') u.pathname = '/ws';
      return u.toString().replace(/\/$/, '') === u.origin ? u.origin + '/ws' : u.toString();
    } catch (err) {
      return '';
    }
  }

  function defaultServerUrl() {
    const fromQuery = new URLSearchParams(location.search).get('server');
    if (fromQuery) {
      const n = normalizeServerUrl(fromQuery);
      if (n) { safeSet(SERVER_KEY, n); return n; }
    }
    if (CONFIGURED_SERVER) {
      const n = normalizeServerUrl(CONFIGURED_SERVER);
      if (n) return n;
    }
    const saved = safeGet(SERVER_KEY);
    if (saved) {
      const n = normalizeServerUrl(saved);
      if (n) return n;
    }
    if ((location.protocol === 'http:' || location.protocol === 'https:') && !/\.github\.io$/i.test(location.hostname)) {
      return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    }
    return '';
  }

  /* ───────────────────────────── State ───────────────────────────── */

  const state = {
    serverUrl: defaultServerUrl(),
    serverDraft: '',
    status: 'offline', // offline | connecting | linking | needs_name | online
    error: '',
    connecting: false,
    socketOpen: false,
    linked: false,
    self: null,
    social: { friends: [], incoming: [], outgoing: [] },
    publicRooms: [],
    room: null,
    invites: [],
    needsName: false,
    nameDraft: '',
    nameError: '',
    claimingName: false,
    kickedReason: '',
    opBusy: false,
    frame: 'vanguard',
  };
  if (state.serverUrl) state.serverDraft = state.serverUrl;

  let ws = null;
  let ridSeq = 1;
  const pending = new Map();
  const changeListeners = new Set();
  const roomListeners = new Set();
  const snapshotListeners = new Set();
  const gameEventListeners = new Set();
  const disconnectListeners = new Set();

  function notify() {
    for (const fn of changeListeners) {
      try { fn(state); } catch (err) { /* ignore listener errors */ }
    }
  }
  function emitRoom(room) {
    for (const fn of roomListeners) {
      try { fn(room); } catch (err) { /* ignore */ }
    }
  }
  function bridgeToast(kicker, title, detail, accent, duration) {
    try {
      if (window.__neonCoopBridge && window.__neonCoopBridge.toast) {
        window.__neonCoopBridge.toast(kicker, title, detail, accent || '#3df5ff', duration || 3000);
      }
    } catch (err) { /* ignore */ }
  }

  /* ───────────────────────────── Socket ───────────────────────────── */

  function failPending(message) {
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(message));
    }
    pending.clear();
  }

  function sendRaw(obj) {
    if (!ws || ws.readyState !== 1) return false;
    try { ws.send(JSON.stringify(obj)); return true; } catch (err) { return false; }
  }

  function request(type, payload, timeout = 8000) {
    return new Promise((resolve, reject) => {
      if (!ws || ws.readyState !== 1) { reject(new Error('Not connected to the adventure server.')); return; }
      const rid = ridSeq++;
      const timer = setTimeout(() => {
        pending.delete(rid);
        reject(new Error('The server took too long to respond.'));
      }, timeout);
      pending.set(rid, {
        resolve: (data) => { clearTimeout(timer); resolve(data); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      sendRaw(Object.assign({ t: type, rid }, payload || {}));
    });
  }

  function resetConnectionState(message, wasLinked) {
    failPending(message || 'Connection lost.');
    state.connecting = false;
    state.socketOpen = false;
    state.linked = false;
    state.status = 'offline';
    state.self = null;
    state.social = { friends: [], incoming: [], outgoing: [] };
    state.publicRooms = [];
    state.room = null;
    state.claimingName = false;
    state.needsName = false;
    if (message) state.error = message;
    notify();
    if (wasLinked) {
      for (const fn of disconnectListeners) {
        try { fn({ reason: state.kickedReason || 'disconnected' }); } catch (err) { /* ignore */ }
      }
    }
  }

  function connect() {
    if (ws && (ws.readyState === 0 || ws.readyState === 1)) return;
    const url = normalizeServerUrl(state.serverUrl);
    if (!url) {
      state.status = 'offline';
      state.error = 'No adventure server is configured yet. Enter a server address below.';
      notify();
      return;
    }
    state.serverUrl = url;
    state.serverDraft = url;
    safeSet(SERVER_KEY, url);
    state.status = 'connecting';
    state.error = '';
    state.connecting = true;
    state.kickedReason = '';
    notify();

    let sock;
    try {
      sock = new WebSocket(url);
    } catch (err) {
      state.connecting = false;
      state.status = 'offline';
      state.error = `That server address is not valid: ${url}`;
      notify();
      return;
    }
    ws = sock;

    const connectTimer = window.setTimeout(() => {
      if (ws === sock && sock.readyState === 0) {
        state.error = `The server at ${url} did not answer. Check that it is online and reachable.`;
        try { sock.close(); } catch (err) { /* ignore */ }
      }
    }, 7000);

    sock.onopen = () => {
      window.clearTimeout(connectTimer);
      if (ws !== sock) return;
      state.connecting = false;
      state.socketOpen = true;
      state.status = 'linking';
      const savedName = safeGet(NAME_KEY);
      const hello = { t: 'hello', token: getToken() };
      if (savedName) hello.name = savedName;
      sock.send(JSON.stringify(hello));
      notify();
    };

    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      let msg;
      try { msg = JSON.parse(ev.data); } catch (err) { return; }
      if (msg && typeof msg === 'object') onMessage(msg);
    };

    sock.onerror = () => {
      if (ws !== sock) return;
      if (!state.error) state.error = `Could not reach the adventure server at ${url}.`;
    };

    sock.onclose = () => {
      window.clearTimeout(connectTimer);
      if (ws !== sock) return;
      ws = null;
      const wasLinked = state.linked;
      let message = state.error;
      if (state.kickedReason === 'session_replaced') message = 'Your pilot linked from another tab or device, so this tab was disconnected.';
      else if (!message) message = wasLinked ? 'Disconnected from the adventure server. Reconnect below.' : `Could not reach the adventure server at ${url}.`;
      resetConnectionState(message, wasLinked);
    };
  }

  function onMessage(msg) {
    switch (msg.t) {
      case 'server_ready':
        return;
      case 'hello_ok': {
        state.linked = true;
        state.socketOpen = true;
        state.status = 'online';
        state.self = msg.self || null;
        state.social = msg.social || { friends: [], incoming: [], outgoing: [] };
        state.publicRooms = Array.isArray(msg.publicRooms) ? msg.publicRooms : [];
        state.room = msg.room || null;
        state.needsName = false;
        state.nameError = '';
        state.claimingName = false;
        state.error = '';
        if (msg.self && msg.self.name) {
          safeSet(NAME_KEY, msg.self.name);
          state.nameDraft = msg.self.name;
        }
        notify();
        if (state.room) emitRoom(state.room);
        return;
      }
      case 'hello_err': {
        state.socketOpen = true;
        state.linked = false;
        state.claimingName = false;
        state.status = 'needs_name';
        state.needsName = true;
        state.nameError = msg.code === 'needs_name' ? '' : (msg.message || 'Choose a pilot callsign.');
        state.error = '';
        if (msg.code === 'name_taken') safeDel(NAME_KEY);
        if (!state.nameDraft) {
          const profile = window.NeonOnline && window.NeonOnline.state ? window.NeonOnline.state().profile : null;
          state.nameDraft = safeGet(NAME_KEY) || (profile && profile.pilot_name) || '';
        }
        notify();
        return;
      }
      case 'social':
        state.social = msg.social || { friends: [], incoming: [], outgoing: [] };
        notify();
        return;
      case 'public_rooms':
        state.publicRooms = Array.isArray(msg.rooms) ? msg.rooms : [];
        notify();
        return;
      case 'room': {
        const prev = state.room;
        state.room = msg.room || null;
        if (state.room && (!prev || prev.code !== state.room.code)) {
          state.invites = state.invites.filter((inv) => inv.room.code !== state.room.code);
        }
        notify();
        emitRoom(state.room);
        return;
      }
      case 'snap':
        for (const fn of snapshotListeners) {
          try { fn(msg.snap); } catch (err) { /* ignore */ }
        }
        return;
      case 'coop_levelup':
      case 'coop_levelup_done':
      case 'coop_result':
        for (const fn of gameEventListeners) {
          try { fn(msg); } catch (err) { /* ignore */ }
        }
        return;
      case 'notice':
        handleNotice(msg);
        return;
      case 'reply': {
        const p = pending.get(msg.rid);
        if (p) {
          pending.delete(msg.rid);
          if (msg.ok) p.resolve(msg.data);
          else p.reject(new Error(msg.error || 'Request failed.'));
        }
        return;
      }
      case 'kicked': {
        state.kickedReason = msg.reason || 'kicked';
        state.error = 'Your pilot linked from another tab or device, so this tab was disconnected.';
        return;
      }
      case 'error': {
        bridgeToast('SERVER', 'Something went wrong', msg.message || 'Try again.', '#ff4d6d', 3200);
        return;
      }
      default:
        return;
    }
  }

  function handleNotice(msg) {
    if (msg.kind === 'friend_request' && msg.from) {
      bridgeToast('FRIEND REQUEST', `${msg.from.name} wants to squad up`, 'Open Co-op Adventures → Friends to accept.', '#ffc83d', 3600);
      return;
    }
    if (msg.kind === 'friend_accepted' && msg.from) {
      setFriendMsg(`You and ${msg.from.name} are now friends.`, false);
      bridgeToast('FRIEND ADDED', `You and ${msg.from.name} are now friends`, 'Invite them to a squad from the Friends list.', '#8cff6b', 3600);
      return;
    }
    if (msg.kind === 'invite' && msg.from && msg.room) {
      const id = `${msg.room.code}:${msg.from.id}:${Date.now()}`;
      state.invites = state.invites.filter((inv) => !(inv.room.code === msg.room.code && inv.from.id === msg.from.id));
      state.invites.push({ id, from: msg.from, room: msg.room, at: Date.now() });
      pruneInvites();
      bridgeToast('SQUAD INVITE', `${msg.from.name} invited you to their squad`, `Open Co-op Adventures to join squad ${msg.room.code}.`, '#8cff6b', 3800);
      notify();
    }
  }

  function pruneInvites() {
    const now = Date.now();
    state.invites = state.invites.filter((inv) => now - inv.at < INVITE_TTL);
  }

  /* ───────────────────────────── Public API ───────────────────────────── */

  function saveNameDraft(val) { state.nameDraft = String(val || '').slice(0, 18); }
  function saveServerDraft(val) { state.serverDraft = String(val || ''); }

  function setServerAndConnect(raw) {
    const url = normalizeServerUrl(raw || state.serverDraft);
    if (!url) {
      state.status = 'offline';
      state.error = 'Enter a valid server address, like ws://localhost:8080/ws or wss://your-server.onrender.com/ws.';
      notify();
      return;
    }
    state.serverUrl = url;
    state.serverDraft = url;
    state.error = '';
    safeSet(SERVER_KEY, url);
    if (ws) {
      const old = ws;
      ws = null;
      try { old.close(); } catch (err) { /* ignore */ }
      resetConnectionState('', false);
    }
    notify();
    connect();
  }

  function claimName(raw) {
    const name = String(raw || state.nameDraft || '').trim().replace(/\s+/g, ' ').slice(0, 18);
    state.nameDraft = name;
    if (!state.socketOpen || !ws || ws.readyState !== 1) {
      state.nameError = 'Not connected to the server yet. Reconnect below.';
      notify();
      return;
    }
    state.claimingName = true;
    state.nameError = '';
    notify();
    sendRaw({ t: 'hello', token: getToken(), name });
  }

  function openHub() {
    pruneInvites();
    state.frame = (window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard';
    // Do not auto-reconnect after being replaced by another tab, or the two tabs would fight over the pilot.
    if (state.status === 'offline' && state.serverUrl && !state.connecting && state.kickedReason !== 'session_replaced') connect();
    notify();
  }

  function hideHub() { /* connection intentionally stays warm for friend invites */ }

  async function quickPlay() {
    state.frame = (window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard';
    const res = await request('quick_play', { frame: state.frame });
    return res;
  }
  async function createParty(isPublic = false) {
    state.frame = (window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard';
    return request('party_create', { isPublic: !!isPublic, frame: state.frame });
  }
  async function joinRoom(code, frame) {
    const f = frame || ((window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard');
    return request('party_join', { code: String(code || '').toUpperCase(), frame: f });
  }
  async function leaveRoom() { return request('party_leave', {}); }
  async function setPublic(v) { return request('party_set_public', { isPublic: !!v }); }
  async function startParty() {
    state.frame = (window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard';
    return request('party_start', { frame: state.frame });
  }
  async function inviteFriend(friendId) {
    state.frame = (window.__neonCoopBridge && window.__neonCoopBridge.frame) ? window.__neonCoopBridge.frame() : 'vanguard';
    return request('party_invite', { friendId, frame: state.frame });
  }
  async function requestFriend(name) { return request('friend_request', { name }); }
  async function respondFriend(id, accept) { return request('friend_respond', { id, accept: !!accept }); }
  async function removeFriend(id) { return request('friend_remove', { id }); }
  async function cancelFriend(id) { return request('friend_cancel', { id }); }
  async function refreshPublic() { return request('party_refresh', {}); }
  async function chooseUpgrade(upgradeId) { return request('coop_choose', { upgradeId }); }
  function sendInput(input) {
    if (!ws || ws.readyState !== 1) return;
    sendRaw({
      t: 'coop_input',
      mx: input.mx, my: input.my, aim: input.aim, fire: !!input.fire, dash: !!input.dash,
    });
  }

  const NeonNet = {
    openHub, hideHub, connect, setServerAndConnect, claimName,
    saveNameDraft, saveServerDraft,
    quickPlay, createParty, joinRoom, leaveRoom, setPublic, startParty, inviteFriend,
    requestFriend, respondFriend, removeFriend, cancelFriend, refreshPublic, chooseUpgrade, sendInput,
    getState() { return state; },
    getSelf() { return state.self; },
    getRoom() { return state.room; },
    normalizeServerUrl,
    onChange(fn) { changeListeners.add(fn); return () => changeListeners.delete(fn); },
    onRoom(fn) { roomListeners.add(fn); return () => roomListeners.delete(fn); },
    onSnapshot(fn) { snapshotListeners.add(fn); return () => snapshotListeners.delete(fn); },
    onGameEvent(fn) { gameEventListeners.add(fn); return () => gameEventListeners.delete(fn); },
    onDisconnect(fn) { disconnectListeners.add(fn); return () => disconnectListeners.delete(fn); },
  };
  window.NeonNet = NeonNet;

  /* ───────────────────────────── Squad Hub UI ───────────────────────────── */

  const frameLabels = { vanguard: 'VANGUARD', striker: 'STRIKER', bulwark: 'JUGGERNAUT' };
  const refs = {};
  const ids = [
    'screen-coop', 'btn-coop-back', 'coop-self-name', 'coop-conn-dot', 'coop-conn-label',
    'coop-banner', 'coop-banner-title', 'coop-banner-text', 'coop-server-form', 'coop-server-input',
    'coop-name-form', 'coop-name-input', 'coop-name-error', 'coop-squad-tag', 'coop-room-code-wrap',
    'coop-room-code', 'btn-coop-copy', 'coop-squad-body', 'coop-join-form', 'coop-join-input',
    'coop-open-list', 'btn-coop-refresh', 'coop-friends-count', 'coop-add-friend', 'coop-friend-input',
    'coop-friend-msg', 'coop-invites', 'coop-friend-requests', 'coop-friends-list',
    'btn-mode-coop', 'mode-coop-sub',
  ];
  for (const id of ids) refs[id] = $(id);
  let hubBound = false;
  let squadBodyKey = '';
  let openListKey = '';
  let friendsKey = '';
  let requestsKey = '';
  let invitesKey = '';
  let joinFormKey = '';
  let bannerKey = '';

  function setHtml(el, key, html, force) {
    if (!el) return;
    if (force || el._key !== key) {
      el._key = key;
      el.innerHTML = html;
    }
  }
  function setHidden(el, hidden) {
    if (el && el.hidden !== hidden) el.hidden = hidden;
  }

  function setFriendMsg(text, isError) {
    if (!refs['coop-friend-msg']) return;
    if (!text) {
      refs['coop-friend-msg'].hidden = true;
      refs['coop-friend-msg'].textContent = '';
      return;
    }
    refs['coop-friend-msg'].hidden = false;
    refs['coop-friend-msg'].textContent = text;
    refs['coop-friend-msg'].classList.toggle('error', !!isError);
  }

  async function runHubAction(fn) {
    if (state.opBusy) return;
    state.opBusy = true;
    try {
      await fn();
    } catch (err) {
      const message = (err && err.message) || String(err);
      setFriendMsg(message, true);
      bridgeToast('SQUAD LINK', 'Action failed', message, '#ff4d6d', 3400);
    } finally {
      state.opBusy = false;
      renderHub();
    }
  }

  function updateModeCard() {
    if (!refs['mode-coop-sub']) return;
    pruneInvites();
    const linked = state.linked && state.self;
    let text = 'SQUAD UP WITH FRIENDS · PLAY WITH ANYONE';
    if (linked) {
      const friends = state.social.friends || [];
      const online = friends.filter((f) => f.online).length;
      const nInv = state.invites.length;
      if (state.room && state.room.state === 'lobby') text = `IN SQUAD ${state.room.code} · ${state.room.members.length}/4 PILOTS`;
      else if (nInv > 0) text = `${nInv} SQUAD INVITE${nInv > 1 ? 'S' : ''} · ${online} FRIEND${online === 1 ? '' : 'S'} ONLINE`;
      else text = `${online} FRIEND${online === 1 ? '' : 'S'} ONLINE · QUICK PLAY OR PARTY`;
    } else if (state.connecting) text = 'LINKING TO SERVER…';
    else if (state.status === 'offline' && state.error) text = 'SERVER OFFLINE · OPEN HUB TO CONNECT';
    refs['mode-coop-sub'].textContent = text;
  }

  function friendStatusLabel(f) {
    if (!f.online) return { text: 'OFFLINE', cls: 'offline' };
    if (f.status === 'in_adventure') return { text: `IN ADVENTURE${f.roomCode ? ' · ' + f.roomCode : ''}`, cls: 'busy' };
    if (f.status === 'in_lobby') return { text: `IN LOBBY${f.roomCode ? ' · ' + f.roomCode : ''}`, cls: 'online' };
    return { text: 'ONLINE · SQUAD HUB', cls: 'online' };
  }

  function renderHub(force = false) {
    if (!hubBound) return;
    updateModeCard();

    const st = state;
    const self = st.linked ? st.self : null;
    const friends = st.social.friends || [];
    const onlineCount = friends.filter((f) => f.online).length;
    const linked = !!self;

    // Header identity + connection indicator
    if (refs['coop-self-name']) {
      const label = linked ? self.name : st.status === 'needs_name' ? 'CALLSIGN NEEDED' : 'NOT LINKED';
      if (refs['coop-self-name'].textContent !== label) refs['coop-self-name'].textContent = label;
    }
    if (refs['coop-conn-label'] && refs['coop-conn-dot']) {
      let label = 'OFFLINE';
      let dotCls = 'offline';
      if (st.status === 'online') { label = `ONLINE · ${onlineCount} FRIEND${onlineCount === 1 ? '' : 'S'} ON`; dotCls = 'online'; }
      else if (st.status === 'connecting' || st.status === 'linking') { label = 'CONNECTING…'; dotCls = 'warn'; }
      else if (st.status === 'needs_name') { label = 'CALLSIGN NEEDED'; dotCls = 'warn'; }
      else if (st.status === 'offline' && st.error) { label = 'OFFLINE'; dotCls = 'error'; }
      if (refs['coop-conn-label'].textContent !== label) refs['coop-conn-label'].textContent = label;
      refs['coop-conn-dot'].className = 'coop-conn-dot ' + dotCls;
    }

    // Banner: connect / callsign / linking
    let bannerKeyNow = [st.status, st.error, st.nameError, st.serverUrl, st.needsName, st.claimingName].join('|');
    if (force || bannerKey !== bannerKeyNow) {
      bannerKey = bannerKeyNow;
      const banner = refs['coop-banner'];
      const showBanner = !linked && st.status !== 'online' && st.status !== 'linking';
      if (banner) banner.hidden = !showBanner;
      const showServer = !linked && (st.status === 'offline' || st.status === 'connecting');
      const showName = !linked && st.status === 'needs_name';
      setHidden(refs['coop-server-form'], !showServer);
      setHidden(refs['coop-name-form'], !showName);
      if (showServer) {
        if (st.status === 'connecting') {
          refs['coop-banner-title'].textContent = 'LINKING TO SERVER…';
          refs['coop-banner-text'].textContent = `Connecting to ${st.serverUrl || 'the adventure server'}.`;
        } else {
          const kicked = st.kickedReason === 'session_replaced';
          refs['coop-banner-title'].textContent = kicked ? 'PILOT LINKED IN ANOTHER TAB' : (st.error ? 'CANNOT REACH ADVENTURE SERVER' : 'CONNECT TO THE ADVENTURE SERVER');
          refs['coop-banner-text'].textContent = st.error || 'This copy is hosted as a static site. Enter the WebSocket address of the Neon Purge server to play with friends.';
        }
        if (refs['coop-server-input'] && document.activeElement !== refs['coop-server-input']) {
          refs['coop-server-input'].value = st.serverDraft || st.serverUrl || '';
        }
        if (refs['coop-server-input']) refs['coop-server-input'].disabled = st.status === 'connecting';
        const btn = refs['coop-server-form'] ? refs['coop-server-form'].querySelector('button') : null;
        if (btn) { btn.disabled = st.status === 'connecting'; btn.querySelector('span').textContent = st.status === 'connecting' ? 'CONNECTING…' : (st.status === 'offline' && st.error ? 'RECONNECT' : 'CONNECT'); }
      }
      if (showName) {
        refs['coop-banner-title'].textContent = 'CLAIM YOUR PILOT CALLSIGN';
        refs['coop-banner-text'].textContent = 'Friends add you by this username. It is saved on this device and shown next to your ship.';
        if (refs['coop-name-input'] && document.activeElement !== refs['coop-name-input']) {
          refs['coop-name-input'].value = st.nameDraft || '';
        }
        if (refs['coop-name-input']) refs['coop-name-input'].disabled = st.claimingName;
        const btn = refs['coop-name-form'] ? refs['coop-name-form'].querySelector('button') : null;
        if (btn) { btn.disabled = st.claimingName; btn.querySelector('span').textContent = st.claimingName ? 'LINKING…' : 'CLAIM CALLSIGN'; }
        if (refs['coop-name-error']) {
          refs['coop-name-error'].hidden = !st.nameError;
          if (st.nameError) refs['coop-name-error'].textContent = st.nameError;
        }
      }
    }

    // Friends count + add form availability
    if (refs['coop-friends-count']) {
      const txt = `// ${onlineCount} ONLINE · ${friends.length} TOTAL`;
      if (refs['coop-friends-count'].textContent !== txt) refs['coop-friends-count'].textContent = txt;
    }
    if (refs['coop-friend-input']) {
      refs['coop-friend-input'].disabled = !linked;
      if (refs['coop-friend-input'].placeholder !== (linked ? 'Add friend by username' : 'Link callsign to add friends')) {
        refs['coop-friend-input'].placeholder = linked ? 'Add friend by username' : 'Link callsign to add friends';
      }
    }
    if (refs['coop-add-friend']) {
      const btn = refs['coop-add-friend'].querySelector('button');
      if (btn) btn.disabled = !linked;
    }

    // ── Squad body ──
    const squadTag = st.room && st.room.state === 'lobby' ? '// LOBBY' : st.room && st.room.state === 'playing' ? '// DEPLOYED' : '// FORMING';
    if (refs['coop-squad-tag'] && refs['coop-squad-tag'].textContent !== squadTag) refs['coop-squad-tag'].textContent = squadTag;
    const showCode = linked && st.room && st.room.state !== 'ended';
    if (refs['coop-room-code-wrap']) {
      setHidden(refs['coop-room-code-wrap'], !showCode);
      if (showCode && refs['coop-room-code']) refs['coop-room-code'].textContent = st.room.code;
    }

    let bodyHtml = '';
    let joinHidden = true;
    if (!linked) {
      if (st.status === 'connecting' || st.status === 'linking') {
        bodyHtml = `<div class="coop-empty"><strong>LINKING TO THE ADVENTURE SERVER…</strong><span>Checking your pilot link.</span></div>`;
      } else if (st.needsName) {
        bodyHtml = `<div class="coop-empty"><strong>ONE STEP LEFT, PILOT</strong><span>Claim your callsign above to unlock Quick Play, parties and friends.</span></div>`;
      } else {
        bodyHtml = `<div class="coop-empty"><strong>OFFLINE</strong><span>Connect to the live server above to play with anyone, add friends and launch squad adventures.</span></div>`;
      }
    } else if (st.room && st.room.state === 'lobby') {
      bodyHtml = renderLobbyHtml(st.room, self);
    } else if (st.room && st.room.state === 'playing') {
      bodyHtml = `<div class="coop-empty"><strong>DEPLOYING…</strong><span>Squad ${esc(st.room.code)} is dropping into the grid.</span></div>`;
    } else if (st.room && st.room.state === 'ended') {
      bodyHtml = `<div class="coop-empty"><strong>ADVENTURE ENDED</strong><span>That run is over. Leave the squad to start a fresh Quick Play or party.</span></div>` +
        `<div class="coop-actions"><button class="btn btn-ghost btn-compact" type="button" data-action="leave-party">LEAVE SQUAD</button></div>`;
      joinHidden = false;
    } else {
      joinHidden = false;
      bodyHtml =
        `<div class="coop-hero-actions">` +
          `<button class="btn btn-primary btn-lg" type="button" data-action="quick-play"><span>QUICK PLAY</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></button>` +
          `<button class="btn btn-ghost" type="button" data-action="create-party"><span>CREATE PARTY</span></button>` +
        `</div>` +
        `<p class="coop-hint">Quick Play drops you into an open public adventure — or starts a new one that anyone can join mid-fight. Create Party opens a private lobby so you can invite friends first.</p>` +
        `<div class="coop-facts"><span>1–4 PILOTS</span><span>BOSS EVERY 5 WAVES</span><span>SHARED XP + TEAM SCORE</span><span>DOWNED PILOTS REBOOT IN 6s</span></div>`;
    }
    if (refs['coop-squad-body']) {
      const key = [st.status, st.needsName, linked, st.room ? `${st.room.code}:${st.room.state}:${st.room.hostId}:${st.room.isPublic}:${st.room.members.map((m) => m.id + m.slot + m.isHost).join(',')}` : 'none', self ? self.name : ''].join('|');
      setHtml(refs['coop-squad-body'], key, bodyHtml, force);
    }
    if (refs['coop-join-form']) {
      const jkey = joinHidden ? 'hidden' : 'shown';
      if (joinFormKey !== jkey) {
        joinFormKey = jkey;
        refs['coop-join-form'].hidden = joinHidden;
        if (!joinHidden) refs['coop-join-input'].value = '';
      }
      if (refs['coop-join-input']) refs['coop-join-input'].disabled = !linked;
      const jb = refs['coop-join-form'].querySelector('button');
      if (jb) jb.disabled = !linked;
    }

    // ── Open adventures ──
    let openHtml = '';
    if (!linked) {
      openHtml = `<div class="coop-empty small"><span>Open adventures appear here once your pilot link is active.</span></div>`;
    } else if (!st.publicRooms.length) {
      openHtml = `<div class="coop-empty small"><span>No open adventures right now. Hit <b>Quick Play</b> to start a public run others can join.</span></div>`;
    } else {
      openHtml = st.publicRooms.map((r) => {
        const mine = st.room && st.room.code === r.code;
        const stateLabel = r.state === 'playing' ? `WAVE ${pad2(r.wave)} · IN PROGRESS` : 'LOBBY · FORMING';
        const btn = mine
          ? `<span class="coop-tag">IN SQUAD</span>`
          : `<button class="coop-mini-action primary" type="button" data-action="join-room" data-code="${esc(r.code)}">JOIN</button>`;
        return `<div class="coop-row"><span class="coop-row-orb public"></span><div class="coop-row-main"><strong>${esc(r.hostName)}'s squad</strong><span>${stateLabel} · ${r.count}/${r.max} PILOTS · CODE ${esc(r.code)}</span></div>${btn}</div>`;
      }).join('');
    }
    setHtml(refs['coop-open-list'], openHtml, openHtml, force);

    // ── Invites ──
    pruneInvites();
    let invitesHtml = '';
    if (linked && st.invites.length) {
      invitesHtml = `<div class="coop-subhead">SQUAD INVITES <span>${st.invites.length}</span></div>` + st.invites.map((inv) => (
        `<div class="coop-request invite"><span class="coop-row-orb online"></span><div class="coop-row-main"><strong>${esc(inv.from.name)}</strong><span>INVITED YOU · ${inv.room.state === 'playing' ? 'ADVENTURE IN PROGRESS' : 'LOBBY'} · CODE ${esc(inv.room.code)}</span></div>` +
        `<button class="coop-mini-action primary" type="button" data-action="invite-join" data-code="${esc(inv.room.code)}">JOIN</button>` +
        `<button class="coop-x-btn" type="button" data-action="invite-dismiss" data-id="${esc(inv.id)}" aria-label="Dismiss invite">×</button></div>`
      )).join('');
    }
    setHtml(refs['coop-invites'], invitesHtml, invitesHtml, force);

    // ── Friend requests (incoming + outgoing) ──
    let reqHtml = '';
    const incoming = linked ? st.social.incoming || [] : [];
    const outgoing = linked ? st.social.outgoing || [] : [];
    if (incoming.length) {
      reqHtml += `<div class="coop-subhead">FRIEND REQUESTS <span>${incoming.length}</span></div>` + incoming.map((r) => (
        `<div class="coop-request"><span class="coop-row-orb warn"></span><div class="coop-row-main"><strong>${esc(r.name)}</strong><span>WANTS TO SQUAD UP</span></div>` +
        `<button class="coop-mini-action primary" type="button" data-action="friend-accept" data-id="${esc(r.id)}">ACCEPT</button>` +
        `<button class="coop-mini-action" type="button" data-action="friend-decline" data-id="${esc(r.id)}">DECLINE</button></div>`
      )).join('');
    }
    if (outgoing.length) {
      reqHtml += outgoing.map((r) => (
        `<div class="coop-request pending"><div class="coop-row-main"><strong>${esc(r.name)}</strong><span>REQUEST PENDING</span></div>` +
        `<button class="coop-mini-action" type="button" data-action="friend-cancel" data-id="${esc(r.id)}">CANCEL</button></div>`
      )).join('');
    }
    setHtml(refs['coop-friend-requests'], reqHtml, reqHtml, force);

    // ── Friends list ──
    let friendsHtml = '';
    if (!linked) {
      friendsHtml = `<div class="coop-empty small"><span>Link your callsign to search for friends by username and send squad invites.</span></div>`;
    } else if (!friends.length) {
      friendsHtml = `<div class="coop-empty small"><span>No friends yet. Your username is <b>${esc(self.name)}</b> — share it, or add a pilot above.</span></div>`;
    } else {
      friendsHtml = friends.map((f) => {
        const status = friendStatusLabel(f);
        const mine = st.room && st.room.code && f.roomCode && st.room.code === f.roomCode;
        const canJoin = f.online && f.roomCode && f.roomState !== 'ended' && !mine;
        let action = '';
        if (mine) action = `<span class="coop-tag">IN YOUR SQUAD</span>`;
        else if (canJoin) action = `<button class="coop-mini-action primary" type="button" data-action="friend-join" data-code="${esc(f.roomCode)}">JOIN</button>`;
        else if (f.online) action = `<button class="coop-mini-action" type="button" data-action="friend-invite" data-id="${esc(f.id)}">INVITE</button>`;
        return `<div class="coop-row friend"><span class="coop-row-orb ${status.cls}"></span><div class="coop-row-main"><strong>${esc(f.name)}</strong><span class="status-${status.cls}">${esc(status.text)}</span></div>${action}` +
          `<button class="coop-x-btn" type="button" data-action="friend-remove" data-id="${esc(f.id)}" aria-label="Remove ${esc(f.name)} from friends" title="Remove friend">×</button></div>`;
      }).join('');
    }
    setHtml(refs['coop-friends-list'], friendsHtml, friendsHtml, force);
  }

  function renderLobbyHtml(room, self) {
    const isHost = room.hostId === self.id;
    const host = room.members.find((m) => m.id === room.hostId);
    const slots = [0, 1, 2, 3].map((slot) => {
      const m = room.members.find((x) => x.slot === slot);
      if (!m) return `<div class="coop-slot empty"><span class="coop-slot-num">${pad2(slot + 1)}</span><span>OPEN SLOT</span></div>`;
      const tags = [];
      if (m.id === self.id) tags.push('YOU');
      if (m.isHost) tags.push('HOST');
      return `<div class="coop-slot filled${m.id === self.id ? ' me' : ''}"><span class="coop-slot-num">${pad2(slot + 1)}</span><strong>${esc(m.name)}</strong><em>${esc(frameLabels[m.frame] || 'VANGUARD')}${tags.length ? ' · ' + tags.join(' · ') : ''}</em></div>`;
    }).join('');
    const quickStart = isHost
      ? `<button class="btn btn-primary btn-lg" type="button" data-action="start-party"><span>START ADVENTURE</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></button>`
      : `<button class="btn btn-primary btn-lg" type="button" disabled><span>WAITING FOR HOST…</span></button>`;
    return `<div class="coop-lobby-head">` +
        `<div><span class="coop-kicker">${isHost ? 'YOU ARE THE HOST' : 'HOST · ' + esc(host ? host.name : 'PILOT')}</span><strong class="coop-lobby-code">${esc(room.code)}</strong></div>` +
        `<div class="coop-lobby-meta"><span class="coop-badge ${room.isPublic ? 'public' : 'private'}">${room.isPublic ? 'OPEN TO EVERYONE' : 'INVITE ONLY'}</span><span class="coop-count">${room.members.length}/${room.max} PILOTS</span></div>` +
      `</div>` +
      `<div class="coop-slots">${slots}</div>` +
      `<p class="coop-hint">${isHost ? 'Invite friends from the right or share the squad code, then launch when your squad is ready. Public squads can also be joined by anyone.' : 'Waiting for the host to launch the adventure. You can invite friends while you wait.'}</p>` +
      `<div class="coop-actions">${quickStart}` +
        `<button class="btn btn-ghost btn-compact" type="button" data-action="toggle-public">${room.isPublic ? 'MAKE PRIVATE' : 'OPEN TO EVERYONE'}</button>` +
        `<button class="btn btn-quiet btn-compact" type="button" data-action="leave-party">LEAVE PARTY</button>` +
      `</div>`;
  }

  async function copyText(text) {
    let copied = false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (err) { copied = false; }
    if (!copied) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        copied = document.execCommand('copy');
        ta.remove();
      } catch (err) { copied = false; }
    }
    return copied;
  }

  function bindHub() {
    if (hubBound) return;
    hubBound = true;

    if (refs['btn-coop-back']) {
      refs['btn-coop-back'].addEventListener('click', () => {
        try { if (window.__neonCoopBridge && window.__neonCoopBridge.closeHub) window.__neonCoopBridge.closeHub(); } catch (err) { /* ignore */ }
      });
    }

    if (refs['coop-server-form']) {
      refs['coop-server-form'].addEventListener('submit', (e) => {
        e.preventDefault();
        NeonNet.setServerAndConnect(refs['coop-server-input'] ? refs['coop-server-input'].value : state.serverDraft);
      });
    }
    if (refs['coop-server-input']) {
      refs['coop-server-input'].addEventListener('input', () => saveServerDraft(refs['coop-server-input'].value));
    }
    if (refs['coop-name-form']) {
      refs['coop-name-form'].addEventListener('submit', (e) => {
        e.preventDefault();
        claimName(refs['coop-name-input'] ? refs['coop-name-input'].value : state.nameDraft);
      });
    }
    if (refs['coop-name-input']) {
      refs['coop-name-input'].addEventListener('input', () => saveNameDraft(refs['coop-name-input'].value));
    }

    if (refs['btn-coop-copy']) {
      refs['btn-coop-copy'].addEventListener('click', async () => {
        const room = state.room;
        if (!room) return;
        const ok = await copyText(room.code);
        bridgeToast(ok ? 'CODE COPIED' : 'SQUAD CODE', room.code, ok ? 'Share it with friends so they can join by code.' : 'Share this code with your friends.', '#3df5ff', 2400);
      });
    }

    if (refs['coop-join-form']) {
      refs['coop-join-form'].addEventListener('submit', (e) => {
        e.preventDefault();
        const code = refs['coop-join-input'] ? refs['coop-join-input'].value.trim().toUpperCase() : '';
        if (!code) { setFriendMsg('Enter a squad code to join.', true); return; }
        runHubAction(async () => {
          const res = await NeonNet.joinRoom(code);
          if (res && res.room) refs['coop-join-input'].value = '';
        });
      });
    }

    if (refs['coop-squad-body']) {
      refs['coop-squad-body'].addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'quick-play') runHubAction(async () => { await NeonNet.quickPlay(); });
        else if (action === 'create-party') runHubAction(async () => { await NeonNet.createParty(false); });
        else if (action === 'start-party') runHubAction(async () => { await NeonNet.startParty(); });
        else if (action === 'leave-party') runHubAction(async () => { await NeonNet.leaveRoom(); });
        else if (action === 'toggle-public') runHubAction(async () => { await NeonNet.setPublic(!(state.room && state.room.isPublic)); });
      });
    }

    if (refs['coop-open-list']) {
      refs['coop-open-list'].addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-action="join-room"]') : null;
        if (!btn) return;
        const code = btn.dataset.code;
        runHubAction(async () => { await NeonNet.joinRoom(code); });
      });
    }
    if (refs['btn-coop-refresh']) {
      refs['btn-coop-refresh'].addEventListener('click', () => runHubAction(async () => { await NeonNet.refreshPublic(); }));
    }

    if (refs['coop-add-friend']) {
      refs['coop-add-friend'].addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!state.linked || state.opBusy) return;
        const input = refs['coop-friend-input'];
        const name = input ? input.value.trim() : '';
        if (!name) { setFriendMsg('Enter a pilot username first.', true); return; }
        state.opBusy = true;
        setFriendMsg('Sending friend request…', false);
        try {
          const res = await NeonNet.requestFriend(name);
          setFriendMsg(res.message || 'Friend request sent.', false);
          const accepted = res.status === 'accepted';
          bridgeToast(accepted ? 'FRIEND ADDED' : 'REQUEST SENT', res.message || 'Friend request sent.', accepted ? 'You can now invite each other from the Friends list.' : 'They will see it in their Squad Hub.', '#8cff6b', 3000);
          if (input) input.value = '';
        } catch (err) {
          const message = (err && err.message) || String(err);
          setFriendMsg(message, true);
        } finally {
          state.opBusy = false;
        }
      });
    }

    if (refs['coop-friends-list']) {
      refs['coop-friends-list'].addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!btn) return;
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        const code = btn.dataset.code;
        if (action === 'friend-invite') {
          runHubAction(async () => {
            const res = await NeonNet.inviteFriend(id);
            const msg = (res && res.message) || 'Invite sent.';
            bridgeToast('INVITE SENT', msg, 'They can join from their Squad Hub invite list.', '#8cff6b', 2800);
          });
        } else if (action === 'friend-join' && code) {
          runHubAction(async () => { await NeonNet.joinRoom(code); });
        } else if (action === 'friend-remove') {
          runHubAction(async () => {
            const res = await NeonNet.removeFriend(id);
            if (res && res.message) bridgeToast('FRIEND LIST', res.message, '', '#9db6e2', 2400);
          });
        }
      });
    }

    if (refs['coop-friend-requests']) {
      refs['coop-friend-requests'].addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!btn) return;
        const action = btn.dataset.action;
        const id = btn.dataset.id;
        if (action === 'friend-accept') {
          runHubAction(async () => {
            const res = await NeonNet.respondFriend(id, true);
            setFriendMsg((res && res.message) || 'Friend request accepted.', false);
            bridgeToast('FRIEND ADDED', (res && res.message) || 'You are now friends.', 'Invite them to a squad from the Friends list.', '#8cff6b', 3000);
          });
        } else if (action === 'friend-decline') {
          runHubAction(async () => {
            const res = await NeonNet.respondFriend(id, false);
            setFriendMsg((res && res.message) || 'Request declined.', false);
          });
        } else if (action === 'friend-cancel') {
          runHubAction(async () => {
            const res = await NeonNet.cancelFriend(id);
            setFriendMsg((res && res.message) || 'Request cancelled.', false);
          });
        }
      });
    }

    if (refs['coop-invites']) {
      refs['coop-invites'].addEventListener('click', (e) => {
        const btn = e.target.closest ? e.target.closest('[data-action]') : null;
        if (!btn) return;
        const action = btn.dataset.action;
        if (action === 'invite-join') {
          const code = btn.dataset.code;
          runHubAction(async () => {
            state.invites = state.invites.filter((inv) => inv.room.code !== code);
            await NeonNet.joinRoom(code);
          });
        } else if (action === 'invite-dismiss') {
          const id = btn.dataset.id;
          state.invites = state.invites.filter((inv) => inv.id !== id);
          notify();
        }
      });
    }

    changeListeners.add(() => renderHub(false));
  }

  bindHub();
  if (hubBound) renderHub(true);
})();
