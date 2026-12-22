/* Neon Purge — Co-op Rooms
 * Account-based room codes powered by Supabase Realtime (signaling) + WebRTC data channels (gameplay).
 * No separate server URL, no deployment: create a room, share the 6-character code, friends join with
 * their own Neon Purge accounts, up to 8 friends (9 pilots total). The host starts the adventure and
 * runs the authoritative CoopSim in their browser while snapshots travel directly over WebRTC.
 */
(() => {
  'use strict';

  const MAX_ROOM = 9; // host + up to 8 friends
  const CODE_LEN = 6;
  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const CHANNEL_PREFIX = 'neonpurge-rooms-v2-';
  const EVT = 'np';
  const JOIN_TIMEOUT = 7500;
  const CONNECT_TIMEOUT = 17000;
  const SLOT_COLORS = ['#3df5ff', '#ffc83d', '#c29bff', '#9cff7a', '#ff8a7a', '#ff6bd6', '#7aa7ff', '#ffe066', '#5ff2c8'];
  const FRAME_LABELS = { vanguard: 'VANGUARD', striker: 'STRIKER', bulwark: 'JUGGERNAUT' };
  const ICE_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ];

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad2 = (n) => String(n).padStart(2, '0');
  const bridge = () => window.__neonCoopBridge || {};
  const toast = (kicker, title, detail, accent, duration) => {
    try { if (bridge().toast) bridge().toast(kicker, title, detail, accent || '#3df5ff', duration || 3000); } catch (err) { /* ignore */ }
  };
  const getFrame = () => {
    try { return (bridge().frame && bridge().frame()) || 'vanguard'; } catch (err) { return 'vanguard'; }
  };
  const cleanFrame = (f) => (f === 'striker' || f === 'bulwark' || f === 'vanguard' ? f : 'vanguard');
  const sanitizeName = (raw) => {
    const s = String(raw == null ? '' : raw).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 18);
    return s || 'PILOT';
  };
  const normalizeCode = (raw) => String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);
  const normalizeInputCode = (raw) => String(raw == null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LEN);

  function generateCode() {
    const out = [];
    const arr = new Uint8Array(CODE_LEN);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(arr);
    else for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    for (let i = 0; i < CODE_LEN; i++) out.push(CODE_ALPHABET[arr[i] % CODE_ALPHABET.length]);
    return out.join('');
  }

  /* ───────────────────────────── State ───────────────────────────── */

  const state = {
    self: null,            // signed-in account identity {id, name}
    role: null,            // 'host' | 'client' | null
    room: null,            // room summary (host: live object; client: copy from host)
    creating: false,
    joining: false,
    joinCode: '',
    busyStart: false,
    error: '',
    codeDraft: '',
    hostName: '',
  };

  let channel = null;
  let channelCode = '';
  let hostSim = null;
  let clientHostId = null;
  let pendingDcRoom = null;
  let opSeq = 0; // bumped whenever current create/join operation is cancelled or left
  const peers = new Map(); // remote pilot id -> { id, pc, dc, dcOpen, iceQueue, signalChain, connectTimer, closed, isHostSide }
  let pendingJoin = null;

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
  function deliverLocalSnapshot(snap) {
    for (const fn of snapshotListeners) {
      try { fn(snap); } catch (err) { /* ignore */ }
    }
  }
  function deliverLocalEvent(msg) {
    for (const fn of gameEventListeners) {
      try { fn(msg); } catch (err) { /* ignore */ }
    }
  }
  function emitDisconnect(reason) {
    for (const fn of disconnectListeners) {
      try { fn({ reason }); } catch (err) { /* ignore */ }
    }
  }

  /* ───────────────────────────── Account identity ───────────────────────────── */

  function readIdentity() {
    try {
      if (!window.NeonOnline || typeof window.NeonOnline.state !== 'function') return null;
      const st = window.NeonOnline.state();
      if (st && st.user && st.profile && st.profile.pilot_name) {
        return { id: String(st.user.id), name: sanitizeName(st.profile.pilot_name) };
      }
    } catch (err) { /* ignore */ }
    return null;
  }

  function accountNeedsProfile() {
    try {
      const st = window.NeonOnline && window.NeonOnline.state ? window.NeonOnline.state() : null;
      return !!(st && st.user && !st.profile);
    } catch (err) { return false; }
  }

  function refreshIdentity() {
    const next = readIdentity();
    const prev = state.self;
    state.self = next;
    if (prev && next && prev.id === next.id && prev.name === next.name) return false;
    if ((state.room || state.joining || state.creating) && (!next || !prev || prev.id !== next.id)) {
      // Account changed or signed out while in a room: leave cleanly.
      try { leaveRoom(); } catch (err) { /* ignore */ }
      state.error = '';
    } else if (!next && (state.room || state.joining || state.creating)) {
      try { leaveRoom(); } catch (err) { /* ignore */ }
      state.error = '';
    }
    return true;
  }

  /* ───────────────────────────── Supabase Realtime signaling channel ───────────────────────────── */

  function getRealtimeClient() {
    try {
      if (!window.NeonOnline) return null;
      if (typeof window.NeonOnline.getClient === 'function') return window.NeonOnline.getClient();
    } catch (err) { /* ignore */ }
    return null;
  }

  function removeChannelRef(ch) {
    if (!ch) return;
    try {
      const c = getRealtimeClient();
      if (c && typeof c.removeChannel === 'function') c.removeChannel(ch);
      else if (typeof ch.unsubscribe === 'function') ch.unsubscribe();
    } catch (err) { /* ignore */ }
  }

  function closeChannel() {
    const ch = channel;
    channel = null;
    channelCode = '';
    removeChannelRef(ch);
  }

  function openChannel(code) {
    return new Promise((resolve, reject) => {
      const client = getRealtimeClient();
      if (!client || typeof client.channel !== 'function') {
        reject(new Error('Online rooms are unavailable right now. Check your internet connection and refresh the page.'));
        return;
      }
      let ch;
      try {
        ch = client.channel(CHANNEL_PREFIX + code, {
          config: { broadcast: { self: false, ack: false } },
        });
      } catch (err) {
        reject(new Error('Could not open a room connection. Refresh the page and try again.'));
        return;
      }
      channel = ch;
      channelCode = code;
      ch.on('broadcast', { event: EVT }, (msg) => {
        if (channel !== ch) return;
        if (msg && msg.payload && typeof msg.payload === 'object') onChannelPayload(msg.payload);
      });
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (channel === ch) { channel = null; channelCode = ''; }
        try { client.removeChannel(ch); } catch (err) { /* ignore */ }
        reject(new Error('The room service took too long to answer. Check your connection and try again.'));
      }, 9000);
      try {
        ch.subscribe((status) => {
          if (settled) return;
          if (status === 'SUBSCRIBED') {
            settled = true;
            clearTimeout(timer);
            resolve(ch);
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
            settled = true;
            clearTimeout(timer);
            if (channel === ch) { channel = null; channelCode = ''; }
            try { client.removeChannel(ch); } catch (err) { /* ignore */ }
            reject(new Error('Could not connect to the room service. Check your connection and try again.'));
          }
        });
      } catch (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (channel === ch) { channel = null; channelCode = ''; }
          reject(new Error('Could not connect to the room service.'));
        }
      }
    });
  }

  function sendChannel(payload) {
    if (!channel) return Promise.resolve('closed');
    try {
      return channel.send({ type: 'broadcast', event: EVT, payload }).catch(() => {});
    } catch (err) {
      return Promise.resolve('error');
    }
  }

  function onChannelPayload(p) {
    if (!p || typeof p !== 'object') return;
    if (!channelCode || p.code !== channelCode) return;
    if (state.role === 'host') { handleHostPayload(p); return; }
    handleClientPayload(p);
  }

  /* ───────────────────────────── WebRTC data channel helpers ───────────────────────────── */

  function hasWebRTC() {
    return typeof window.RTCPeerConnection === 'function';
  }

  function newPeer(id, isHostSide) {
    closePeer(id);
    const peer = {
      id, pc: null, dc: null, dcOpen: false, iceQueue: [], signalChain: Promise.resolve(),
      connectTimer: 0, closed: false, isHostSide: !!isHostSide,
    };
    peers.set(id, peer);
    return peer;
  }

  function closePeer(id, onlyPeer) {
    const peer = onlyPeer || peers.get(id);
    if (!peer) return;
    peer.closed = true;
    if (!onlyPeer) peers.delete(id);
    clearTimeout(peer.connectTimer);
    try { if (peer.dc) peer.dc.close(); } catch (err) { /* ignore */ }
    try { if (peer.pc) peer.pc.close(); } catch (err) { /* ignore */ }
  }

  function closeAllPeers() {
    for (const id of [...peers.keys()]) closePeer(id);
    peers.clear();
  }

  function safeSend(peer, obj) {
    if (!peer || !peer.dc || peer.dc.readyState !== 'open') return false;
    try { peer.dc.send(typeof obj === 'string' ? obj : JSON.stringify(obj)); return true; } catch (err) { return false; }
  }

  function broadcastPeers(obj, exceptId) {
    for (const [id, peer] of peers) {
      if (id !== exceptId && peer.dcOpen) safeSend(peer, obj);
    }
  }

  function attachDc(peer, dc) {
    peer.dc = dc;
    dc.onopen = () => {
      if (peer.closed) return;
      peer.dcOpen = true;
      clearTimeout(peer.connectTimer);
      onPeerOpen(peer);
    };
    dc.onmessage = (ev) => {
      if (peer.closed) return;
      let msg;
      try { msg = JSON.parse(String(ev.data)); } catch (err) { return; }
      if (msg && typeof msg === 'object') onPeerMessage(peer, msg);
    };
    dc.onclose = () => {
      if (peer.closed) return;
      onPeerClosed(peer);
    };
    dc.onerror = () => {};
  }

  function flushIce(peer) {
    const q = peer.iceQueue;
    peer.iceQueue = [];
    for (const cand of q) {
      try { peer.pc.addIceCandidate(cand).catch(() => {}); } catch (err) { /* ignore */ }
    }
  }

  async function handlePeerSignal(peer, p) {
    if (!peer || peer.closed || !peer.pc) return;
    const pc = peer.pc;
    try {
      if (p.type === 'offer') {
        if (peer.isHostSide) return;
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        flushIce(peer);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        if (peer.closed) return;
        sendChannel({ k: 'webrtc', code: channelCode, to: peer.id, from: state.self.id, type: 'answer', sdp: pc.localDescription });
      } else if (p.type === 'answer') {
        if (!peer.isHostSide) return;
        await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
        flushIce(peer);
      } else if (p.type === 'ice') {
        if (!p.candidate) return;
        if (pc.remoteDescription && pc.remoteDescription.type) {
          try { await pc.addIceCandidate(p.candidate); } catch (err) { /* ignore */ }
        } else {
          peer.iceQueue.push(p.candidate);
        }
      }
    } catch (err) {
      /* Signaling can fail if a peer vanishes mid-handshake; timeouts clean up. */
    }
  }

  function createClientPc(peer) {
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peer.pc = pc;
    pc.ondatachannel = (ev) => {
      if (peer.closed) return;
      attachDc(peer, ev.channel);
    };
    pc.onicecandidate = (ev) => {
      if (peer.closed) return;
      const cand = ev.candidate && (ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
      if (cand) sendChannel({ k: 'webrtc', code: channelCode, to: peer.id, from: state.self.id, type: 'ice', candidate: cand });
    };
    pc.onconnectionstatechange = () => {
      if (peer.closed) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (state.role === 'client' && clientHostId === peer.id) handleHostLost('Connection to the room host was lost.');
      }
    };
  }

  function ensureClientPeer(hostId) {
    let peer = peers.get(hostId);
    if (peer) return peer;
    peer = newPeer(hostId, false);
    createClientPc(peer);
    return peer;
  }

  /* ───────────────────────────── Room summaries ───────────────────────────── */

  function publicRoom() {
    const r = state.room;
    if (!r) return null;
    return {
      code: r.code, hostId: r.hostId, state: r.state, max: r.max || MAX_ROOM,
      members: r.members.map((m) => ({
        id: m.id, name: m.name, slot: m.slot, frame: m.frame,
        isHost: !!m.isHost, connected: !!m.connected,
      })),
    };
  }

  function normalizeRoom(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const members = Array.isArray(raw.members) ? raw.members.map((m, i) => ({
      id: String(m && m.id || ''), name: sanitizeName(m && m.name),
      slot: Number.isInteger(m && m.slot) ? m.slot : i, frame: cleanFrame(m && m.frame),
      isHost: !!(m && m.isHost), connected: !!(m && m.connected),
    })).filter((m) => m.id).sort((a, b) => a.slot - b.slot) : [];
    return {
      code: normalizeCode(raw.code), hostId: String(raw.hostId || ''), state: (raw.state === 'playing' || raw.state === 'ended') ? raw.state : 'lobby',
      max: Math.max(2, Math.min(MAX_ROOM, Number(raw.max) || MAX_ROOM)), members,
    };
  }

  function freeSlot(room) {
    const used = new Set(room.members.map((m) => m.slot));
    for (let i = 0; i < MAX_ROOM; i++) if (!used.has(i)) return i;
    return -1;
  }

  function broadcastRoomToPeers() {
    const room = publicRoom();
    if (room) broadcastPeers({ t: 'room', room });
  }

  /* ───────────────────────────── Host flow ───────────────────────────── */

  async function createRoom() {
    if (!refreshIdentity() && !state.self) { /* fallthrough */ }
    if (!state.self) {
      state.error = 'Sign in to your Neon Purge account first.';
      notify();
      throw new Error(state.error);
    }
    if (state.creating || state.joining) throw new Error('Already opening a room.');
    if (!hasWebRTC()) {
      state.error = 'This browser cannot host rooms. Use Chrome, Edge, Firefox or Safari.';
      notify();
      throw new Error(state.error);
    }
    if (state.room) { try { await leaveRoom(); } catch (err) { /* ignore */ } }
    state.creating = true;
    state.error = '';
    notify();
    const code = generateCode();
    const seq = ++opSeq;
    try {
      closeAllPeers();
      closeChannel();
      await openChannel(code);
      if (seq !== opSeq) return null; // cancelled while opening the room channel
      const self = state.self;
      const hostMember = { id: self.id, name: self.name, slot: 0, frame: cleanFrame(getFrame()), isHost: true, connected: true };
      state.room = { code, hostId: self.id, state: 'lobby', max: MAX_ROOM, members: [hostMember], createdAt: Date.now() };
      state.role = 'host';
      state.hostName = self.name;
      state.creating = false;
      state.error = '';
      state.codeDraft = '';
      hostSim = null;
      notify();
      return publicRoom();
    } catch (err) {
      if (seq !== opSeq) return null;
      state.creating = false;
      state.role = null;
      state.room = null;
      closeAllPeers();
      closeChannel();
      const msg = (err && err.message) || 'Could not create a room. Check your connection and try again.';
      state.error = msg;
      notify();
      throw new Error(msg);
    }
  }

  function handleHostPayload(p) {
    if (state.role !== 'host' || !state.room || !state.self) return;
    const hostId = state.self.id;
    if (p.k === 'join_req') {
      const from = typeof p.from === 'string' ? p.from : '';
      if (!from || from === hostId) return;
      if (state.room.state !== 'lobby') {
        sendChannel({ k: 'denied', code: channelCode, to: from, reason: state.room.state === 'ended' ? 'That room has ended.' : 'That room has already started the game.' });
        return;
      }
      const existing = state.room.members.find((m) => m.id === from);
      if (existing) {
        sendChannel({ k: 'welcome', code: channelCode, to: from, from: hostId, room: publicRoom(), hostName: state.self.name });
        const ep = peers.get(from);
        if (!ep || !ep.pc || ep.closed || ['failed', 'closed', 'disconnected'].includes(ep.pc.connectionState)) {
          startHostPeer(existing);
        }
        return;
      }
      if (state.room.members.length >= MAX_ROOM) {
        sendChannel({ k: 'denied', code: channelCode, to: from, reason: `That room is full — the host plus ${MAX_ROOM - 1} friends is the maximum.` });
        return;
      }
      const slot = freeSlot(state.room);
      if (slot < 0) {
        sendChannel({ k: 'denied', code: channelCode, to: from, reason: 'That room is full.' });
        return;
      }
      const member = { id: from, name: sanitizeName(p.name), slot, frame: cleanFrame(p.frame), isHost: false, connected: false };
      state.room.members.push(member);
      state.room.members.sort((a, b) => a.slot - b.slot);
      sendChannel({ k: 'welcome', code: channelCode, to: from, from: hostId, room: publicRoom(), hostName: state.self.name });
      startHostPeer(member);
      notify();
      return;
    }
    if (p.k === 'webrtc') {
      if (p.to !== hostId) return;
      const peer = peers.get(p.from);
      if (!peer) return;
      peer.signalChain = peer.signalChain.then(() => handlePeerSignal(peer, p)).catch(() => {});
      return;
    }
    if (p.k === 'bye') {
      if (p.to && p.to !== hostId) return;
      if (p.from && p.from !== hostId) removeMember(p.from, { silent: true });
    }
  }

  function startHostPeer(member) {
    closePeer(member.id);
    const peer = newPeer(member.id, true);
    const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
    peer.pc = pc;
    let dc;
    try {
      dc = pc.createDataChannel('game', { ordered: true });
    } catch (err) {
      removeMember(member.id, { reason: 'unavailable' });
      return;
    }
    attachDc(peer, dc);
    pc.onicecandidate = (ev) => {
      if (peer.closed) return;
      const cand = ev.candidate && (ev.candidate.toJSON ? ev.candidate.toJSON() : ev.candidate);
      if (cand) sendChannel({ k: 'webrtc', code: channelCode, to: member.id, from: state.self.id, type: 'ice', candidate: cand });
    };
    pc.onconnectionstatechange = () => {
      if (peer.closed) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (state.role === 'host' && peers.get(member.id) === peer) removeMember(member.id, { silent: true });
      }
    };
    (async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (peer.closed || state.role !== 'host') return;
        sendChannel({ k: 'webrtc', code: channelCode, to: member.id, from: state.self.id, type: 'offer', sdp: pc.localDescription });
      } catch (err) { /* timeout cleans up */ }
    })();
    peer.connectTimer = setTimeout(() => {
      const current = peers.get(member.id);
      if (current === peer && !peer.dcOpen) {
        removeMember(member.id, {
          silent: true,
          notifyReason: 'Could not connect directly to the host. Check your connection and ask the host to open a new room.',
        });
      }
    }, CONNECT_TIMEOUT);
  }

  function removeMember(id, opts = {}) {
    if (state.role !== 'host' || !state.room) return;
    const member = state.room.members.find((m) => m.id === id);
    if (!member || member.isHost) return;
    const peer = peers.get(id);
    if (opts.kick) {
      if (peer && peer.dcOpen) safeSend(peer, { t: 'kicked', reason: 'The host removed you from the room.' });
      else sendChannel({ k: 'denied', code: channelCode, to: id, reason: 'The host removed you from the room.' });
    } else if (opts.notifyReason) {
      sendChannel({ k: 'denied', code: channelCode, to: id, reason: opts.notifyReason });
    }
    state.room.members = state.room.members.filter((m) => m.id !== id);
    if (peer) closePeer(id);
    if (hostSim && state.room.state === 'playing') {
      try { hostSim.removePlayer(id); } catch (err) { /* ignore */ }
    }
    if (state.room.state !== 'ended') broadcastRoomToPeers();
    notify();
  }

  function kickMember(id) {
    if (state.role !== 'host' || !state.room || state.room.state !== 'lobby') return;
    removeMember(id, { kick: true });
  }

  function startRoom() {
    if (state.role !== 'host' || !state.room || state.room.state !== 'lobby') {
      return Promise.reject(new Error('Only the room host can start the game.'));
    }
    if (state.busyStart) return Promise.reject(new Error('Starting…'));
    const guests = state.room.members.filter((m) => !m.isHost);
    if (guests.length < 1) {
      state.error = 'Wait for at least one friend to join with your room code before starting.';
      notify();
      return Promise.reject(new Error(state.error));
    }
    const notReady = guests.filter((m) => !m.connected || !peers.get(m.id) || !peers.get(m.id).dcOpen);
    if (notReady.length) {
      state.error = `Still connecting: ${notReady.map((m) => m.name).join(', ')}. Wait a moment or remove them from the room.`;
      notify();
      return Promise.reject(new Error(state.error));
    }
    const Sim = window.NeonCoopSim;
    if (!Sim || typeof Sim.CoopSim !== 'function') {
      state.error = 'The co-op game engine did not load. Refresh the page and try again.';
      notify();
      return Promise.reject(new Error(state.error));
    }
    state.busyStart = true;
    state.error = '';
    const code = state.room.code;
    state.room.state = 'playing';
    const playingRoom = publicRoom();
    // Tell all connected friends to drop into the arena before the first snapshot arrives.
    broadcastPeers({ t: 'start', room: playingRoom });
    hostSim = new Sim.CoopSim({ code }, {
      onSnapshot(snap) {
        deliverLocalSnapshot(snap);
        // Serialize once per tick and fan out the raw frame to every connected friend.
        let raw = null;
        for (const [, peer] of peers) {
          if (!peer.dcOpen) continue;
          if (raw == null) raw = JSON.stringify({ t: 's', s: snap });
          safeSend(peer, raw);
        }
      },
      onResult(result) {
        if (state.room) state.room.state = 'ended';
        deliverLocalEvent({ t: 'coop_result', result });
        for (const [, peer] of peers) if (peer.dcOpen) safeSend(peer, { t: 'r', r: result });
        state.busyStart = false;
        notify();
      },
      sendLevelUp(pilotId, payload) {
        if (pilotId === state.self.id) {
          deliverLocalEvent(Object.assign({ t: 'coop_levelup' }, payload));
        } else {
          const peer = peers.get(pilotId);
          if (peer && peer.dcOpen) safeSend(peer, Object.assign({ t: 'lu' }, payload));
        }
      },
      sendLevelUpDone(pilotId) {
        if (pilotId === state.self.id) deliverLocalEvent({ t: 'coop_levelup_done' });
        else {
          const peer = peers.get(pilotId);
          if (peer && peer.dcOpen) safeSend(peer, { t: 'ld' });
        }
      },
      onEmpty() { /* host controls the room lifecycle */ },
    });
    for (const m of state.room.members) {
      hostSim.addPlayer({ id: m.id, name: m.name, frame: m.frame, slot: m.slot });
    }
    state.busyStart = false;
    emitRoom(playingRoom);
    notify();
    hostSim.start();
    return Promise.resolve({ room: playingRoom });
  }

  /* ───────────────────────────── Client flow ───────────────────────────── */

  function joinRoom(rawCode) {
    const code = normalizeInputCode(rawCode);
    if (state.creating || state.joining) return Promise.reject(new Error('Already opening a room.'));
    if (!state.self) {
      state.error = 'Sign in to your Neon Purge account first.';
      notify();
      return Promise.reject(new Error(state.error));
    }
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      state.error = 'Enter the 6-character room code your friend sent you.';
      notify();
      return Promise.reject(new Error(state.error));
    }
    if (!hasWebRTC()) {
      state.error = 'This browser cannot join rooms. Use Chrome, Edge, Firefox or Safari.';
      notify();
      return Promise.reject(new Error(state.error));
    }
    if (state.room) {
      // Should not be reachable from the UI, but leave an old lobby cleanly before trying another room.
      try { leaveRoom(); } catch (err) { /* ignore */ }
    }
    state.codeDraft = code;
    state.error = '';
    state.joining = true;
    state.joinCode = code;
    const pending = { resolve: null, reject: null, retryTimer: 0, timeoutTimer: 0, done: false };
    const promise = new Promise((resolve, reject) => { pending.resolve = resolve; pending.reject = reject; });
    pendingJoin = pending;
    notify();
    (async () => {
      try {
        await openChannel(code);
      } catch (err) {
        if (pendingJoin === pending) finishJoinError(pending, (err && err.message) || 'Could not reach the room service. Check your connection and try again.');
        return;
      }
      if (pendingJoin !== pending || !state.joining) return;
      const sendReq = () => {
        if (pendingJoin !== pending || pending.done || !state.self) return;
        sendChannel({ k: 'join_req', code, from: state.self.id, name: state.self.name, frame: cleanFrame(getFrame()) });
      };
      pending.retryTimer = setInterval(sendReq, 1300);
      sendReq();
      pending.timeoutTimer = setTimeout(() => {
        if (pendingJoin === pending && state.joining) {
          finishJoinError(pending, `No room found with code ${code}. Check the code, make sure the host is in the room, and try again.`);
        }
      }, JOIN_TIMEOUT);
    })();
    return promise;
  }

  function finishJoinError(pending, message) {
    if (!pending || pending.done) return;
    pending.done = true;
    clearInterval(pending.retryTimer);
    clearTimeout(pending.timeoutTimer);
    if (pendingJoin === pending) pendingJoin = null;
    state.joining = false;
    state.joinCode = '';
    state.role = null;
    state.room = null;
    pendingDcRoom = null;
    closeAllPeers();
    closeChannel();
    state.error = message;
    notify();
    try { pending.reject(new Error(message)); } catch (err) { /* ignore */ }
  }

  function acceptWelcome(p) {
    const pending = pendingJoin;
    if (pending && !pending.done) {
      pending.done = true;
      clearInterval(pending.retryTimer);
      clearTimeout(pending.timeoutTimer);
      if (pendingJoin === pending) pendingJoin = null;
    }
    state.joining = false;
    state.joinCode = '';
    state.role = 'client';
    state.room = normalizeRoom(p.room);
    if (!state.room) {
      state.role = null; state.room = null;
      state.error = 'The room sent an invalid reply. Ask the host to try again.';
      notify();
      if (pending) { try { pending.reject(new Error(state.error)); } catch (err) { /* ignore */ } }
      return;
    }
    if (pendingDcRoom && pendingDcRoom.code === state.room.code) {
      state.room = pendingDcRoom;
      pendingDcRoom = null;
    }
    clientHostId = p.from;
    const hostMember = state.room.members.find((m) => m.id === p.from) || state.room.members.find((m) => m.isHost);
    state.hostName = sanitizeName(p.hostName || (hostMember && hostMember.name) || 'HOST');
    state.error = '';
    const peer = ensureClientPeer(clientHostId);
    if (!peer.dcOpen && !peer.connectTimer) {
      peer.connectTimer = setTimeout(() => {
        if (state.role === 'client' && clientHostId === peer.id && !peer.dcOpen) {
          handleHostLost('Could not connect directly to the host. Try a different network or ask the host to create a new room.');
        }
      }, CONNECT_TIMEOUT);
    }
    notify();
    if (pending) { try { pending.resolve(state.room); } catch (err) { /* ignore */ } }
  }

  function handleClientPayload(p) {
    if (!state.self) return;
    if (p.k === 'welcome') {
      if (p.to !== state.self.id) return;
      if (state.role === 'client' && state.room && state.room.code === channelCode) return; // duplicate welcome
      if (!state.joining || state.joinCode !== channelCode) return;
      acceptWelcome(p);
      return;
    }
    if (p.k === 'denied') {
      if (p.to !== state.self.id) return;
      if (state.joining && pendingJoin) { finishJoinError(pendingJoin, p.reason || 'Could not join that room.'); return; }
      if (state.role === 'client' && state.room && state.room.code === channelCode) handleHostLost(p.reason || 'The host closed the room.');
      return;
    }
    if (p.k === 'webrtc') {
      if (p.to !== state.self.id) return;
      const inJoin = state.joining && state.joinCode === channelCode;
      const inRoom = state.role === 'client' && state.room && state.room.code === channelCode;
      if (!inJoin && !inRoom) return;
      const peer = ensureClientPeer(p.from);
      peer.signalChain = peer.signalChain.then(() => handlePeerSignal(peer, p)).catch(() => {});
      return;
    }
    if (p.k === 'closed') {
      if (state.role === 'client' && state.room && state.room.code === channelCode) handleHostLost(p.reason || 'The host closed the room.');
    }
  }

  function onPeerOpen(peer) {
    clearTimeout(peer.connectTimer);
    if (state.role === 'host') {
      safeSend(peer, { t: 'room', room: publicRoom() });
    } else if (state.role === 'client') {
      const self = state.self;
      if (self) safeSend(peer, { t: 'hi', id: self.id, name: self.name });
    }
  }

  function onPeerClosed(peer) {
    if (state.role === 'host') {
      if (state.room && state.room.members.some((m) => m.id === peer.id)) removeMember(peer.id, { silent: true });
    } else if (state.role === 'client' && clientHostId === peer.id) {
      handleHostLost('The host closed the room.');
    }
  }

  function onPeerMessage(peer, msg) {
    if (state.role === 'host') {
      if (!state.room) return;
      const member = state.room.members.find((m) => m.id === peer.id);
      if (!member) { closePeer(peer.id); return; }
      if (msg.t === 'hi') {
        if (!member.connected) {
          member.connected = true;
          notify();
          broadcastRoomToPeers();
        } else {
          safeSend(peer, { t: 'room', room: publicRoom() });
        }
        return;
      }
      if (msg.t === 'i') {
        if (hostSim && state.room.state === 'playing') {
          hostSim.setInput(member.id, {
            mx: msg.m, my: msg.n, aim: msg.a, fire: !!msg.f, dash: !!msg.d,
            nova: !!msg.nv, ward: !!msg.wd, nuke: !!msg.pk,
          });
        }
        return;
      }
      if (msg.t === 'u') {
        if (hostSim && state.room.state === 'playing') {
          const ok = hostSim.chooseUpgrade(member.id, String(msg.id || ''));
          if (!ok) safeSend(peer, { t: 'ld' });
        }
        return;
      }
      if (msg.t === 'bye') {
        removeMember(member.id, { silent: true });
      }
      return;
    }
    if (state.role !== 'client' || !state.room) {
      if (state.joining && msg.t === 'room') pendingDcRoom = normalizeRoom(msg.room);
      return;
    }
    if (msg.t === 'room') {
      const next = normalizeRoom(msg.room);
      if (!next) return;
      if (!next.members.some((m) => m.id === state.self.id)) { handleHostLost('You were removed from the room.'); return; }
      const wasLobby = state.room.state === 'lobby';
      state.room = next;
      if (wasLobby && next.state === 'lobby') notify();
      return;
    }
    if (msg.t === 'start') {
      const next = normalizeRoom(msg.room);
      if (next) state.room = next;
      if (state.room) state.room.state = 'playing';
      notify();
      if (state.room) emitRoom(state.room);
      return;
    }
    if (msg.t === 's') { deliverLocalSnapshot(msg.s); return; }
    if (msg.t === 'lu') { deliverLocalEvent(Object.assign({ t: 'coop_levelup' }, msg)); return; }
    if (msg.t === 'ld') { deliverLocalEvent({ t: 'coop_levelup_done' }); return; }
    if (msg.t === 'r') {
      if (state.room) state.room.state = 'ended';
      deliverLocalEvent({ t: 'coop_result', result: msg.r });
      notify();
      return;
    }
    if (msg.t === 'closed') { handleHostLost(msg.reason || 'The host closed the room.'); return; }
    if (msg.t === 'kicked') { handleHostLost(msg.reason || 'The host removed you from the room.'); return; }
  }

  function handleHostLost(reason) {
    const hadRoom = !!state.room;
    const wasEnded = !!(state.room && state.room.state === 'ended');
    cleanupAll();
    state.error = wasEnded ? '' : (reason || 'The host closed the room.');
    notify();
    if (hadRoom && !wasEnded) emitDisconnect(state.error);
  }

  function cleanupAll(opts = {}) {
    opSeq++;
    if (pendingJoin) {
      const p = pendingJoin;
      pendingJoin = null;
      p.done = true;
      clearInterval(p.retryTimer);
      clearTimeout(p.timeoutTimer);
      try { p.reject(new Error('Join cancelled.')); } catch (err) { /* ignore */ }
    }
    if (hostSim) {
      try { hostSim.stop(); } catch (err) { /* ignore */ }
      hostSim = null;
    }
    const oldPeers = [...peers.values()];
    peers.clear();
    const oldChannel = channel;
    channel = null;
    channelCode = '';
    state.role = null;
    state.room = null;
    state.creating = false;
    state.joining = false;
    state.joinCode = '';
    state.busyStart = false;
    state.hostName = '';
    clientHostId = null;
    pendingDcRoom = null;
    const finish = () => {
      for (const peer of oldPeers) closePeer(peer.id, peer);
      removeChannelRef(oldChannel);
    };
    // Give "bye"/"closed" a moment to leave the data channel before tearing down the peer connection.
    if (opts.graceMs > 0) setTimeout(finish, opts.graceMs);
    else finish();
  }

  async function leaveRoom() {
    const role = state.role;
    const self = state.self;
    const room = state.room;
    const ended = !!(room && room.state === 'ended');
    let notified = false;
    if (role === 'host' && room && !ended) {
      broadcastPeers({ t: 'closed', reason: 'The host closed the room.' });
      sendChannel({ k: 'closed', code: channelCode, reason: 'The host closed the room.' });
      notified = true;
    } else if (role === 'client' && clientHostId && self && !ended) {
      const peer = peers.get(clientHostId);
      if (peer && peer.dcOpen) safeSend(peer, { t: 'bye' });
      sendChannel({ k: 'bye', code: channelCode, to: clientHostId, from: self.id });
      notified = true;
    } else if (state.joining && self) {
      sendChannel({ k: 'bye', code: channelCode, from: self.id });
      notified = true;
    }
    cleanupAll({ graceMs: notified ? 200 : 0 });
    notify();
  }

  /* ───────────────────────────── Public NeonNet API ───────────────────────────── */

  const NeonNet = {
    openHub() {
      refreshIdentity();
      notify();
    },
    hideHub() { /* rooms are cleaned up explicitly when leaving them */ },
    getSelf() { return state.self; },
    getState() { return state; },
    createRoom,
    joinRoom,
    leaveRoom,
    startRoom,
    kickMember,
    sendInput(input) {
      if (!input) return;
      if (state.role === 'host') {
        if (hostSim && state.room && state.room.state === 'playing' && state.self) hostSim.setInput(state.self.id, input);
        return;
      }
      if (state.role === 'client' && clientHostId) {
        const peer = peers.get(clientHostId);
        if (peer && peer.dcOpen) {
          const r3 = (v) => Math.round((Number(v) || 0) * 1000) / 1000;
          safeSend(peer, {
            t: 'i', m: r3(input.mx), n: r3(input.my), a: r3(input.aim),
            f: input.fire ? 1 : 0, d: input.dash ? 1 : 0,
            nv: input.nova ? 1 : 0, wd: input.ward ? 1 : 0, pk: input.nuke ? 1 : 0,
          });
        }
      }
    },
    chooseUpgrade(upgradeId) {
      const id = String(upgradeId || '');
      if (state.role === 'host' && hostSim) {
        const ok = hostSim.chooseUpgrade(state.self.id, id);
        return ok ? Promise.resolve({}) : Promise.reject(new Error('That augment is no longer available.'));
      }
      if (state.role === 'client' && clientHostId) {
        const peer = peers.get(clientHostId);
        if (peer && peer.dcOpen) { safeSend(peer, { t: 'u', id }); return Promise.resolve({}); }
        return Promise.reject(new Error('Connection to the room host was lost.'));
      }
      return Promise.reject(new Error('You are not in an active room.'));
    },
    onChange(fn) { changeListeners.add(fn); return () => changeListeners.delete(fn); },
    onRoom(fn) { roomListeners.add(fn); return () => roomListeners.delete(fn); },
    onSnapshot(fn) { snapshotListeners.add(fn); return () => snapshotListeners.delete(fn); },
    onGameEvent(fn) { gameEventListeners.add(fn); return () => gameEventListeners.delete(fn); },
    onDisconnect(fn) { disconnectListeners.add(fn); return () => disconnectListeners.delete(fn); },
  };
  window.NeonNet = NeonNet;

  /* ───────────────────────────── Room Hub UI ───────────────────────────── */

  const refs = {
    btnBack: $('btn-coop-back'), accountName: $('room-account-name'), accountBtn: $('room-account-btn'),
    roomError: $('room-error'), roomBody: $('room-body'), modeSub: $('mode-coop-sub'),
  };
  let bodyCache = '';
  let headerCache = '';
  let errorCache = null;

  function updateHeader() {
    const name = state.self ? state.self.name : (accountNeedsProfile() ? 'FINISH ACCOUNT SETUP' : 'NOT SIGNED IN');
    const btnLabel = state.self ? 'ACCOUNT' : (accountNeedsProfile() ? 'FINISH SETUP' : 'SIGN IN');
    const key = name + '|' + btnLabel + '|' + (state.self ? 'in' : 'out');
    if (key !== headerCache) {
      headerCache = key;
      if (refs.accountName) refs.accountName.textContent = name;
      if (refs.accountBtn) {
        const span = refs.accountBtn.querySelector('span');
        if (span) span.textContent = btnLabel;
        refs.accountBtn.classList.toggle('room-account-on', !!state.self);
      }
    }
    let sub = 'SIGN IN · CREATE A ROOM OR JOIN WITH A CODE';
    if (state.room && state.room.state === 'lobby') {
      if (state.role === 'host') {
        const n = Math.max(0, state.room.members.length - 1);
        sub = `ROOM ${state.room.code} · ${n} FRIEND${n === 1 ? '' : 'S'} JOINED · WAITING TO START`;
      } else {
        sub = `IN ROOM ${state.room.code} · WAITING FOR HOST TO START`;
      }
    } else if (state.creating) sub = 'CREATING ROOM…';
    else if (state.joining) sub = `JOINING ROOM ${state.joinCode}…`;
    else if (state.self) sub = 'CREATE A ROOM OR JOIN WITH A CODE';
    if (refs.modeSub && refs.modeSub.textContent !== sub) refs.modeSub.textContent = sub;
  }

  function renderSignInHtml() {
    return `<section class="room-panel room-signin">
        <p class="eyebrow"><span class="eyebrow-dot"></span>ACCOUNT REQUIRED <span class="eyebrow-id">// ROOMS ARE LINKED TO YOUR ACCOUNT</span></p>
        <h3>SIGN IN TO PLAY WITH FRIENDS</h3>
        <p>Co-op rooms use your Neon Purge account, so your friends see your real pilot name when they join. Use the same account you already use for cloud saves and the leaderboard — or create one in a few seconds.</p>
        <div class="room-actions">
          <button class="btn btn-primary btn-lg" type="button" data-action="open-account"><span>${accountNeedsProfile() ? 'FINISH ACCOUNT SETUP' : 'SIGN IN / CREATE ACCOUNT'}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></button>
        </div>
        <p class="room-small">You stay signed in on this device, so next time you can jump straight into a room.</p>
      </section>` + renderHowHtml();
  }

  function renderHowHtml() {
    return `<section class="room-how" aria-label="How co-op rooms work">
        <div><b>01</b><strong>HOST CREATES A ROOM</strong><span>The host presses Create Room and gets a 6-character room code.</span></div>
        <div><b>02</b><strong>SHARE THE CODE</strong><span>Send the code to your friends. They can be anywhere — they just open the game and sign in.</span></div>
        <div><b>03</b><strong>UP TO 8 FRIENDS JOIN</strong><span>Friends choose Join Room, type the code, and appear in the host's waiting room.</span></div>
        <div><b>04</b><strong>HOST STARTS THE GAME</strong><span>When everyone is in, the host presses Start Adventure and the whole squad drops in together.</span></div>
      </section>`;
  }

  function renderIdleHtml() {
    return `<div class="room-hero">
        <section class="room-panel room-create">
          <p class="eyebrow"><span class="eyebrow-dot"></span>FOR THE HOST <span class="eyebrow-id">// STEP 1</span></p>
          <h3>CREATE A ROOM</h3>
          <p>Open a room and get a 6-character code. Send the code to your friends, wait for up to 8 of them to join the lobby, then press Start Adventure when everyone is in.</p>
          <div class="room-actions">
            <button class="btn btn-primary btn-lg" type="button" data-action="create-room"><span>CREATE ROOM</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg></button>
          </div>
          <span class="room-cap">HOST + UP TO 8 FRIENDS · 9 PILOTS MAX</span>
        </section>
        <section class="room-panel room-join">
          <p class="eyebrow"><span class="eyebrow-dot"></span>FOR FRIENDS <span class="eyebrow-id">// HAVE A CODE?</span></p>
          <h3>JOIN A ROOM</h3>
          <p>Type the 6-character code your friend sent you. You will enter their waiting room straight away — then wait for the host to start.</p>
          <form id="room-join-form" class="room-join-form" autocomplete="off">
            <input id="room-code-input" class="room-code-input" type="text" inputmode="text" maxlength="6" placeholder="ABC123" aria-label="Room code" spellcheck="false" autocomplete="off">
            <button class="btn btn-primary btn-lg" type="submit"><span>JOIN ROOM</span></button>
          </form>
          <span class="room-cap">ASK THE HOST FOR THEIR ROOM CODE</span>
        </section>
      </div>` + renderHowHtml();
  }

  function renderJoiningHtml() {
    return `<section class="room-panel room-loading">
        <span class="room-spinner" aria-hidden="true"></span>
        <p class="eyebrow"><span class="eyebrow-dot"></span>JOINING ROOM <span class="eyebrow-id">// PLEASE WAIT</span></p>
        <h3>LOOKING FOR ROOM ${esc(state.joinCode)}…</h3>
        <p>Hang tight — as soon as the host's room answers, you will enter the waiting lobby automatically.</p>
      </section>`;
  }

  function renderCreatingHtml() {
    return `<section class="room-panel room-loading">
        <span class="room-spinner" aria-hidden="true"></span>
        <p class="eyebrow"><span class="eyebrow-dot"></span>OPENING ROOM <span class="eyebrow-id">// PLEASE WAIT</span></p>
        <h3>CREATING YOUR ROOM…</h3>
        <p>Setting up your room code. This takes a second.</p>
      </section>`;
  }

  function renderLobbyHtml() {
    const room = state.room;
    const self = state.self;
    const isHost = state.role === 'host';
    const host = room.members.find((m) => m.isHost) || room.members[0] || { name: state.hostName || 'HOST' };
    const guestCount = Math.max(0, room.members.length - 1);
    const guests = room.members.filter((m) => !m.isHost);
    const connecting = guests.filter((m) => !m.connected).length;
    const allConnected = connecting === 0;
    const me = room.members.find((m) => m.id === self.id);
    const meConnected = !!(me && me.connected);

    const bySlot = new Map();
    for (const m of room.members) bySlot.set(m.slot, m);
    const slots = [];
    for (let i = 0; i < room.max; i++) {
      const m = bySlot.get(i);
      const col = SLOT_COLORS[i % SLOT_COLORS.length];
      if (!m) {
        slots.push(`<div class="room-slot empty"><span class="room-slot-num">${pad2(i + 1)}</span><span>OPEN SLOT</span></div>`);
        continue;
      }
      const tags = [];
      if (m.isHost) tags.push('HOST');
      if (m.id === self.id) tags.push('YOU');
      let status = 'READY';
      let statusCls = 'ready';
      if (m.isHost) { status = 'HOST'; statusCls = 'host'; }
      else if (!m.connected) { status = 'CONNECTING…'; statusCls = 'connecting'; }
      const kick = isHost && !m.isHost
        ? `<button class="room-kick" type="button" data-action="kick-member" data-id="${esc(m.id)}" aria-label="Remove ${esc(m.name)} from the room" title="Remove from room">×</button>`
        : '';
      slots.push(`<div class="room-slot filled${m.id === self.id ? ' me' : ''}${m.connected ? '' : ' waiting'}" style="--slot-color:${col}">` +
        `<span class="room-slot-num">${pad2(i + 1)}</span>` +
        `<div class="room-slot-copy"><strong>${esc(m.name)}${tags.length ? ` <em>${tags.join(' · ')}</em>` : ''}</strong><span>${esc(FRAME_LABELS[m.frame] || 'VANGUARD')} · <b class="st-${statusCls}">${status}</b></span></div>` +
        kick + `</div>`);
    }

    let localStatus = 'waiting';
    let localStatusText = '';
    let startLabel = '';
    let startDisabled = true;
    let startIcon = '';
    if (isHost) {
      if (guestCount === 0) { localStatusText = 'ROOM OPEN · WAITING FOR PLAYERS'; startLabel = 'WAITING FOR FRIENDS TO JOIN…'; }
      else if (!allConnected) { localStatusText = 'LETTING PLAYERS CONNECT…'; startLabel = `WAITING FOR ${connecting} PLAYER${connecting > 1 ? 'S' : ''} TO CONNECT…`; }
      else { localStatus = 'ready'; localStatusText = `${guestCount} FRIEND${guestCount > 1 ? 'S' : ''} READY · ALL SET`; startLabel = `START ADVENTURE · ${room.members.length} PILOTS`; startDisabled = false; startIcon = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h13"/><path d="m13 6 6 6-6 6"/></svg>'; }
      if (state.busyStart) startDisabled = true;
    } else {
      localStatus = meConnected ? 'ready' : 'waiting';
      localStatusText = meConnected ? 'CONNECTED · WAITING FOR HOST' : 'CONNECTING TO HOST…';
      startLabel = meConnected ? `WAITING FOR ${host.name.toUpperCase()} TO START…` : 'CONNECTING TO HOST…';
    }
    const hint = isHost
      ? `Send this code to your friends. They open NEON PURGE, sign in, choose CO-OP ROOMS, and enter the code to join. Up to 8 friends can join your room — the game starts only when you press Start.`
      : `You are in ${esc(host.name)}'s room. Stay on this screen — the host will start the game when everyone is ready.`;
    return `<section class="room-panel room-lobby-panel">
        <div class="room-code-banner">
          <div class="room-code-copy">
            <span class="room-kicker">ROOM CODE // SHARE WITH YOUR FRIENDS</span>
            <div class="room-code-big" id="room-code-big">${esc(room.code)}</div>
          </div>
          <div class="room-code-actions">
            <button class="btn btn-primary btn-compact" type="button" data-action="copy-code"><span>COPY CODE</span></button>
            <button class="btn btn-ghost btn-compact" type="button" data-action="copy-invite"><span>COPY INVITE TEXT</span></button>
          </div>
        </div>
        <p class="room-hint">${hint}</p>
        <div class="room-lobby-head">
          <span class="eyebrow">PILOTS IN ROOM <span class="eyebrow-id">// ${room.members.length} / ${room.max} · UP TO 8 FRIENDS CAN JOIN</span></span>
          <span class="room-lobby-status ${localStatus === 'ready' ? 'ready' : 'waiting'}">${esc(localStatusText)}</span>
        </div>
        <div class="room-slots">${slots.join('')}</div>
        <div class="room-actions">
          <button class="btn btn-primary btn-lg" type="button" data-action="start-room" ${(isHost && !startDisabled) ? '' : 'disabled'}><span>${esc(startLabel)}</span>${isHost && !startDisabled ? startIcon : ''}</button>
          <button class="btn btn-quiet btn-compact" type="button" data-action="leave-room">${isHost ? 'CLOSE ROOM' : 'LEAVE ROOM'}</button>
        </div>
      </section>`;
  }

  function computeHubHtml() {
    if (!state.self) return renderSignInHtml();
    if (state.creating) return renderCreatingHtml();
    if (state.joining) return renderJoiningHtml();
    if (state.room) {
      if (state.room.state === 'playing') return `<section class="room-panel room-loading"><span class="room-spinner" aria-hidden="true"></span><h3>STARTING ADVENTURE…</h3><p>Dropping into the arena with your squad.</p></section>`;
      if (state.room.state === 'ended') return `<section class="room-panel room-loading"><h3>ADVENTURE ENDED</h3><p>Head back to the Room Hub to open a fresh room for your friends.</p><div class="room-actions"><button class="btn btn-primary btn-compact" type="button" data-action="leave-room"><span>BACK TO ROOM HUB</span></button></div></section>`;
      return renderLobbyHtml();
    }
    return renderIdleHtml();
  }

  function renderHub() {
    updateHeader();
    if (refs.roomError) {
      const show = !!state.error;
      if (show !== !refs.roomError.hidden || (show && errorCache !== state.error)) {
        refs.roomError.hidden = !show;
        refs.roomError.textContent = show ? state.error : '';
        errorCache = state.error;
      }
    }
    if (!refs.roomBody) return;
    const html = computeHubHtml();
    if (html !== bodyCache) {
      bodyCache = html;
      refs.roomBody.innerHTML = html;
      const input = $('room-code-input');
      if (input) input.value = state.codeDraft;
    }
  }

  /* ───────────────────────────── UI actions ───────────────────────────── */

  async function copyText(text) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* fall through */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) { return false; }
  }

  function onCreateRoomClick() {
    if (state.creating || state.joining) return;
    createRoom().catch(() => { /* state.error already set + rendered */ });
  }

  function onJoinSubmit(code) {
    if (state.creating || state.joining) return;
    if (!/^[A-Z0-9]{6}$/.test(code)) {
      state.error = 'Enter the 6-character room code your friend sent you.';
      notify();
      return;
    }
    joinRoom(code).catch(() => { /* errors rendered via state.error */ });
  }

  function onStartClick() {
    if (state.busyStart) return;
    startRoom().catch((err) => { if (!state.error) { state.error = (err && err.message) || 'Could not start.'; notify(); } });
  }

  function onLeaveClick() {
    leaveRoom().catch(() => {});
    state.error = '';
    notify();
  }

  function onRoomBodyClick(ev) {
    const target = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'open-account') {
      if (bridge().openAccount) bridge().openAccount('squad');
      return;
    }
    if (action === 'create-room') { onCreateRoomClick(); return; }
    if (action === 'leave-room') { onLeaveClick(); return; }
    if (action === 'start-room') { onStartClick(); return; }
    if (action === 'kick-member') {
      const id = target.dataset.id;
      if (id) kickMember(id);
      return;
    }
    if (action === 'copy-code') {
      const room = state.room;
      if (!room) return;
      copyText(room.code).then((ok) => {
        toast(ok ? 'ROOM CODE COPIED' : 'ROOM CODE', room.code, ok ? 'Send it to your friends so they can join your room.' : 'Share this code with your friends.', '#8cff6b', 2600);
      });
      return;
    }
    if (action === 'copy-invite') {
      const room = state.room;
      if (!room) return;
      const base = location.href.split('#')[0].split('?')[0];
      const text = `Join my NEON PURGE co-op room! Open ${base}?room=${room.code} — sign in, choose CO-OP ROOMS and enter the room code ${room.code}. Up to 8 friends can join.`;
      copyText(text).then((ok) => {
        toast(ok ? 'INVITE COPIED' : 'ROOM CODE', ok ? `Room ${room.code}` : room.code, ok ? 'Paste it to your friends. They just open the game and join with the code.' : 'Share the room code with your friends.', '#8cff6b', 2800);
      });
      return;
    }
  }

  function onRoomBodySubmit(ev) {
    if (!ev.target || ev.target.id !== 'room-join-form') return;
    ev.preventDefault();
    const input = $('room-code-input');
    const code = normalizeCode(input ? input.value : state.codeDraft);
    state.codeDraft = code;
    onJoinSubmit(code);
  }

  function onRoomBodyInput(ev) {
    if (!ev.target || ev.target.id !== 'room-code-input') return;
    const raw = ev.target.value || '';
    const clean = normalizeInputCode(raw);
    state.codeDraft = clean;
    if (raw !== clean) ev.target.value = clean;
    if (state.error) {
      state.error = '';
      notify();
    }
  }

  function bindHub() {
    if (refs.btnBack) {
      refs.btnBack.addEventListener('click', () => {
        try { if (bridge().closeHub) bridge().closeHub(); } catch (err) { /* ignore */ }
      });
    }
    if (refs.accountBtn) {
      refs.accountBtn.addEventListener('click', () => {
        if (bridge().openAccount) bridge().openAccount('squad');
      });
    }
    if (refs.roomBody) {
      refs.roomBody.addEventListener('click', onRoomBodyClick);
      refs.roomBody.addEventListener('submit', onRoomBodySubmit);
      refs.roomBody.addEventListener('input', onRoomBodyInput);
    }
    changeListeners.add(() => renderHub());
  }

  bindHub();

  // Live sync with the signed-in NeonOnline account.
  try {
    if (window.NeonOnline && typeof window.NeonOnline.onChange === 'function') {
      window.NeonOnline.onChange(() => {
        refreshIdentity();
        notify();
      });
    }
  } catch (err) { /* ignore */ }

  // Optional prefill: links like index.html?room=ABC123 put the code in the Join box.
  try {
    const preset = new URLSearchParams(location.search).get('room');
    if (preset) state.codeDraft = normalizeCode(preset);
  } catch (err) { /* ignore */ }

  state.self = readIdentity();
  notify();
})();
