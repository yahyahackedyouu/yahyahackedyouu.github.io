'use strict';

/*
 * NEON PURGE — live server.
 * Serves the static game and hosts the realtime co-op / friends backend over WebSocket.
 *
 * Run:  npm install  &&  npm start
 * Then open http://localhost:8080
 *
 * Environment:
 *   PORT        HTTP port (default 8080)
 *   HOST        bind address (default 0.0.0.0)
 *   DATA_DIR    where store.json lives (default ./data)
 *   STORE_FILE  full path to the store file (overrides DATA_DIR)
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const { CoopSim, MAX_PLAYERS } = require('./coop-sim.js');

const PORT = Number(process.env.PORT) || 8080;
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = __dirname;
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const STORE_FILE = process.env.STORE_FILE ? path.resolve(process.env.STORE_FILE) : path.join(DATA_DIR, 'store.json');
const STARTED_AT = Date.now();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

// Only these files are exposed over HTTP. Server internals and saved data stay private.
const STATIC_ROUTES = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/style.css', 'style.css'],
  ['/game.js', 'game.js'],
  ['/online.js', 'online.js'],
  ['/coop.js', 'coop.js'],
  ['/vendor/supabase.min.js', 'vendor/supabase.min.js'],
]);

const FRAME_IDS = new Set(['vanguard', 'striker', 'bulwark']);

/* ───────────────────────────── Persistent store ───────────────────────────── */

let store = { version: 1, pilots: {} };
const pilotByName = new Map();
const pilotByToken = new Map();
let saveTimer = null;

function loadStore() {
  try {
    const raw = fs.readFileSync(STORE_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.pilots && typeof parsed.pilots === 'object') {
      store = { version: 1, pilots: parsed.pilots };
    }
  } catch (err) {
    store = { version: 1, pilots: {} };
  }
  for (const pilot of Object.values(store.pilots)) {
    if (!pilot || typeof pilot !== 'object' || typeof pilot.id !== 'string' || typeof pilot.name !== 'string') continue;
    pilot.friends = Array.isArray(pilot.friends) ? pilot.friends.filter((id) => typeof id === 'string') : [];
    pilot.incoming = Array.isArray(pilot.incoming) ? pilot.incoming.filter((r) => r && typeof r.id === 'string') : [];
    pilot.outgoing = Array.isArray(pilot.outgoing) ? pilot.outgoing.filter((r) => r && typeof r.id === 'string') : [];
    pilot.nameLower = String(pilot.nameLower || pilot.name.toLowerCase());
    if (typeof pilot.token === 'string') pilotByToken.set(pilot.token, pilot.id);
    pilotByName.set(pilot.nameLower, pilot.id);
  }
}

function saveStoreNow() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  try {
    fs.mkdirSync(path.dirname(STORE_FILE), { recursive: true });
    const tmp = STORE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2));
    fs.renameSync(tmp, STORE_FILE);
  } catch (err) {
    console.error('[store] failed to save:', err.message);
  }
}

function saveStoreSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    saveStoreNow();
  }, 120);
}

/* ───────────────────────────── Realtime state ───────────────────────────── */

/** @type {Map<string, any>} pilotId -> connection context */
const conns = new Map();
/** @type {Map<string, any>} roomId -> room */
const rooms = new Map();
/** @type {Map<string, any>} room code -> room */
const roomsByCode = new Map();
/** @type {Set<any>} all open ws contexts */
const sockets = new Set();
let publicRoomsTimer = null;

function send(ws, type, payload) {
  if (!ws || ws.readyState !== 1) return;
  try {
    ws.send(JSON.stringify(Object.assign({ t: type }, payload || {})));
  } catch (err) { /* socket died mid-send */ }
}

function sendToPilot(pilotId, type, payload) {
  const ctx = conns.get(pilotId);
  if (ctx) send(ctx.ws, type, payload);
}

function reply(ctx, rid, ok, data, error) {
  if (rid === undefined || rid === null) return;
  send(ctx.ws, 'reply', { rid, ok: !!ok, data: data === undefined ? null : data, error: error || null });
}

function ctxRoom(ctx) {
  if (!ctx || !ctx.roomId) return null;
  return rooms.get(ctx.roomId) || null;
}

function normalizeName(raw) {
  if (typeof raw !== 'string') return null;
  const name = raw.trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 18) return null;
  if (!/^[\p{L}\p{N}_-]+(?: [\p{L}\p{N}_-]+)*$/u.test(name)) return null;
  return name;
}

function cleanFrame(frame) {
  return FRAME_IDS.has(frame) ? frame : 'vanguard';
}

function generateRoomCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let attempt = 0; attempt < 40; attempt++) {
    let code = '';
    const bytes = crypto.randomBytes(4);
    for (let i = 0; i < 4; i++) code += alphabet[bytes[i] % alphabet.length];
    if (!roomsByCode.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase().slice(0, 6);
}

/* ───────────────────────────── Social payloads ───────────────────────────── */

function publicPilot(pilot) {
  const ctx = conns.get(pilot.id);
  const online = !!(ctx && ctx.ws.readyState === 1);
  const room = ctxRoom(ctx);
  const activeRoom = room && room.state !== 'ended' ? room : null;
  return {
    id: pilot.id,
    name: pilot.name,
    online,
    status: !online ? 'offline' : activeRoom ? (activeRoom.state === 'playing' ? 'in_adventure' : 'in_lobby') : 'online',
    roomCode: activeRoom ? activeRoom.code : null,
    roomState: activeRoom ? activeRoom.state : null,
  };
}

function socialPayload(pilot) {
  const resolve = (list) => list.map((r) => {
    const p = store.pilots[r.id];
    return p ? { id: p.id, name: p.name, at: r.at || 0 } : null;
  }).filter(Boolean);
  const friends = pilot.friends
    .map((id) => store.pilots[id])
    .filter(Boolean)
    .map(publicPilot)
    .sort((a, b) => (Number(b.online) - Number(a.online)) || a.name.localeCompare(b.name));
  return { friends, incoming: resolve(pilot.incoming), outgoing: resolve(pilot.outgoing) };
}

function notifySocial(pilotId) {
  const pilot = store.pilots[pilotId];
  if (!pilot) return;
  sendToPilot(pilotId, 'social', { social: socialPayload(pilot) });
  for (const fid of pilot.friends) {
    const friend = store.pilots[fid];
    if (friend) sendToPilot(fid, 'social', { social: socialPayload(friend) });
  }
}

function notifyRoomSocial(room) {
  for (const m of room.members) notifySocial(m.id);
}

/* ───────────────────────────── Public rooms list ───────────────────────────── */

function publicRoomsPayload() {
  return [...rooms.values()]
    .filter((r) => r.isPublic && r.state !== 'ended' && r.members.length < MAX_PLAYERS)
    .map((r) => {
      const host = store.pilots[r.hostId];
      return {
        code: r.code,
        hostName: host ? host.name : 'PILOT',
        count: r.members.length,
        max: MAX_PLAYERS,
        state: r.state,
        wave: r.sim ? r.sim.wave : 1,
        createdAt: r.createdAt,
      };
    })
    .sort((a, b) => (a.state === 'playing' ? 0 : 1) - (b.state === 'playing' ? 0 : 1) || b.count - a.count || a.createdAt - b.createdAt);
}

function publicRoomsBroadcast() {
  publicRoomsTimer = null;
  const roomsList = publicRoomsPayload();
  for (const ctx of sockets) {
    if (ctx.hello) send(ctx.ws, 'public_rooms', { rooms: roomsList });
  }
}

function schedulePublicRooms() {
  if (publicRoomsTimer) return;
  publicRoomsTimer = setTimeout(publicRoomsBroadcast, 160);
}

/* ───────────────────────────── Rooms ───────────────────────────── */

function freeSlot(room) {
  const taken = new Set(room.members.map((m) => m.slot));
  for (let i = 0; i < MAX_PLAYERS; i++) if (!taken.has(i)) return i;
  return 0;
}

function roomSummary(room) {
  return {
    id: room.id,
    code: room.code,
    hostId: room.hostId,
    isPublic: !!room.isPublic,
    state: room.state,
    max: MAX_PLAYERS,
    members: room.members.map((m) => {
      const sp = room.sim ? room.sim.players.get(m.id) : null;
      return {
        id: m.id, name: m.name, slot: m.slot, frame: m.frame,
        isHost: m.id === room.hostId, level: sp ? sp.level : 1, kills: sp ? sp.kills : 0,
      };
    }),
  };
}

function broadcastRoom(room) {
  if (!room) return;
  const payload = { room: roomSummary(room) };
  for (const m of room.members) sendToPilot(m.id, 'room', payload);
}

function createRoom(pilot, opts = {}) {
  const id = 'r_' + crypto.randomBytes(5).toString('hex');
  const code = generateRoomCode();
  const room = {
    id, code, hostId: pilot.id, isPublic: !!opts.isPublic, state: 'lobby',
    createdAt: Date.now(), members: [], sim: null,
  };
  const member = { id: pilot.id, name: pilot.name, frame: cleanFrame(opts.frame), slot: 0 };
  room.members.push(member);
  rooms.set(id, room);
  roomsByCode.set(code, room);
  return room;
}

function cleanupRoom(room) {
  if (!room) return;
  if (room.sim && room.sim.active) {
    room.sim.stop();
  }
  rooms.delete(room.id);
  if (roomsByCode.get(room.code) === room) roomsByCode.delete(room.code);
  schedulePublicRooms();
}

function handleRoomResult(room, result) {
  if (!rooms.has(room.id)) return;
  room.state = 'ended';
  for (const m of room.members) {
    sendToPilot(m.id, 'coop_result', { result });
  }
  broadcastRoom(room);
  notifyRoomSocial(room);
  schedulePublicRooms();
}

function startRoom(room) {
  if (!room || room.state !== 'lobby' || room.members.length === 0) return false;
  room.state = 'playing';
  const sim = new CoopSim(room, {
    onSnapshot(snap) {
      if (!rooms.has(room.id) || room.state !== 'playing') return;
      for (const m of room.members) {
        const c = conns.get(m.id);
        if (c && c.roomId === room.id) send(c.ws, 'snap', { snap });
      }
    },
    onResult(result) {
      handleRoomResult(room, result);
    },
    sendLevelUp(pilotId, payload) {
      const c = conns.get(pilotId);
      if (c && c.roomId === room.id) send(c.ws, 'coop_levelup', payload);
    },
    sendLevelUpDone(pilotId) {
      const c = conns.get(pilotId);
      if (c && c.roomId === room.id) send(c.ws, 'coop_levelup_done', {});
    },
    onEmpty() {
      cleanupRoom(room);
    },
  });
  room.sim = sim;
  for (const m of room.members) sim.addPlayer(m);
  sim.start();
  broadcastRoom(room);
  notifyRoomSocial(room);
  schedulePublicRooms();
  return true;
}

function leaveCurrentRoom(ctx) {
  const room = rooms.get(ctx.roomId);
  ctx.roomId = null;
  if (!room) return;
  const pilotId = ctx.pilotId;
  const idx = room.members.findIndex((m) => m.id === pilotId);
  if (idx === -1) {
    send(ctx.ws, 'room', { room: null });
    return;
  }
  const wasHost = room.hostId === pilotId;
  room.members.splice(idx, 1);
  if (room.sim && room.sim.active) {
    room.sim.removePlayer(pilotId);
  }
  if (rooms.has(room.id)) {
    if (room.members.length === 0) {
      cleanupRoom(room);
    } else {
      if (wasHost) room.hostId = room.members[0].id;
      broadcastRoom(room);
    }
  }
  send(ctx.ws, 'room', { room: null });
  if (pilotId) notifySocial(pilotId);
  schedulePublicRooms();
}

function joinRoom(ctx, room, frame) {
  const pilot = store.pilots[ctx.pilotId];
  if (!pilot) return { error: 'Not linked.' };
  if (ctx.roomId === room.id) {
    send(ctx.ws, 'room', { room: roomSummary(room) });
    return { ok: true };
  }
  if (room.state === 'ended') return { error: 'That adventure has already ended.' };
  if (room.members.length >= MAX_PLAYERS) return { error: 'That squad is full (4 pilots max).' };
  const current = ctxRoom(ctx);
  if (current) {
    if (current.state === 'playing' && current.sim && current.sim.active) {
      return { error: 'Leave your current adventure before joining another squad.' };
    }
    leaveCurrentRoom(ctx);
  }
  const member = { id: pilot.id, name: pilot.name, frame: cleanFrame(frame), slot: freeSlot(room) };
  room.members.push(member);
  ctx.roomId = room.id;
  if (room.state === 'playing' && room.sim && room.sim.active) {
    room.sim.addPlayer(member);
  }
  broadcastRoom(room);
  notifySocial(pilot.id);
  for (const m of room.members) {
    if (m.id !== pilot.id) notifySocial(m.id);
  }
  schedulePublicRooms();
  return { ok: true };
}

/* ───────────────────────────── Account-less pilot link ───────────────────────────── */

function leaveOnDisconnect(ctx) {
  if (!ctx || !ctx.pilotId) return;
  const pilotId = ctx.pilotId;
  if (conns.get(pilotId) !== ctx) return; // already replaced by a newer connection
  leaveCurrentRoom(ctx);
  conns.delete(pilotId);
  const pilot = store.pilots[pilotId];
  if (pilot) {
    pilot.lastSeen = Date.now();
    saveStoreSoon();
  }
  notifySocial(pilotId);
}

function handleHello(ctx, msg) {
  const token = typeof msg.token === 'string' ? msg.token.trim() : '';
  if (!/^[A-Za-z0-9_-]{16,128}$/.test(token)) {
    send(ctx.ws, 'hello_err', { code: 'bad_token', message: 'Your pilot token is invalid. Reload the page and try again.' });
    return;
  }

  let pilot = pilotByToken.has(token) ? store.pilots[pilotByToken.get(token)] : null;
  if (pilot) {
    loginPilot(ctx, pilot, token);
    return;
  }

  if (msg.name === undefined || msg.name === null || msg.name === '') {
    send(ctx.ws, 'hello_err', { code: 'needs_name', message: 'Choose a pilot callsign to go online.' });
    return;
  }
  const name = normalizeName(msg.name);
  if (!name) {
    send(ctx.ws, 'hello_err', { code: 'bad_name', message: 'Callsigns are 2–18 characters: letters, numbers, spaces, underscores or hyphens.' });
    return;
  }
  const lower = name.toLowerCase();
  if (pilotByName.has(lower)) {
    send(ctx.ws, 'hello_err', {
      code: 'name_taken',
      message: `The callsign "${name}" is already claimed by another pilot. Pick a different one.`,
    });
    return;
  }

  const id = 'p_' + crypto.randomBytes(6).toString('hex');
  pilot = {
    id, name, nameLower: lower, token,
    friends: [], incoming: [], outgoing: [],
    createdAt: Date.now(), lastSeen: Date.now(),
  };
  store.pilots[id] = pilot;
  pilotByName.set(lower, id);
  pilotByToken.set(token, id);
  saveStoreSoon();
  loginPilot(ctx, pilot, token);
}

function loginPilot(ctx, pilot, token) {
  const old = conns.get(pilot.id);
  if (old && old !== ctx) {
    // Replace the older connection (e.g. another tab or a refreshed page).
    old.pilotId = null;
    leaveCurrentRoom(old);
    send(old.ws, 'kicked', { reason: 'session_replaced' });
    try { old.ws.close(4001, 'session_replaced'); } catch (err) { /* ignore */ }
  }
  // If this connection was somehow linked to another pilot before, detach it cleanly.
  if (ctx.pilotId && ctx.pilotId !== pilot.id) {
    leaveCurrentRoom(ctx);
  }
  ctx.pilotId = pilot.id;
  ctx.token = token;
  ctx.hello = true;
  conns.set(pilot.id, ctx);
  pilot.lastSeen = Date.now();
  saveStoreSoon();
  const room = ctxRoom(ctx);
  send(ctx.ws, 'hello_ok', {
    self: { id: pilot.id, name: pilot.name },
    social: socialPayload(pilot),
    publicRooms: publicRoomsPayload(),
    room: room ? roomSummary(room) : null,
  });
  notifySocial(pilot.id);
  schedulePublicRooms();
}

/* ───────────────────────────── Friend operations ───────────────────────────── */

function findPilotByName(rawName) {
  const name = normalizeName(rawName);
  if (!name) return null;
  const id = pilotByName.get(name.toLowerCase());
  return id ? store.pilots[id] : null;
}

function handleFriendRequest(ctx, msg) {
  const me = store.pilots[ctx.pilotId];
  const target = findPilotByName(msg.name);
  if (!target) return reply(ctx, msg.rid, false, null, `No pilot found with the username "${String(msg.name || '').trim().slice(0, 24)}".`);
  if (target.id === me.id) return reply(ctx, msg.rid, false, null, 'That is your own callsign — share it with friends so they can add you.');
  if (me.friends.includes(target.id)) return reply(ctx, msg.rid, false, null, `You and ${target.name} are already friends.`);

  // If they already sent us a request, accept it immediately.
  const reverse = target.outgoing.find((r) => r.id === me.id);
  if (reverse) {
    target.outgoing = target.outgoing.filter((r) => r.id !== me.id);
    me.incoming = me.incoming.filter((r) => r.id !== target.id);
    if (!me.friends.includes(target.id)) me.friends.push(target.id);
    if (!target.friends.includes(me.id)) target.friends.push(me.id);
    saveStoreSoon();
    notifySocial(me.id);
    notifySocial(target.id);
    sendToPilot(target.id, 'notice', { kind: 'friend_accepted', from: { id: me.id, name: me.name } });
    return reply(ctx, msg.rid, true, { status: 'accepted', name: target.name, message: `You and ${target.name} are now friends.` });
  }

  if (me.outgoing.some((r) => r.id === target.id)) {
    return reply(ctx, msg.rid, false, null, `You already sent ${target.name} a friend request.`);
  }
  me.outgoing.push({ id: target.id, at: Date.now() });
  if (!target.incoming.some((r) => r.id === me.id)) target.incoming.push({ id: me.id, at: Date.now() });
  saveStoreSoon();
  notifySocial(me.id);
  notifySocial(target.id);
  sendToPilot(target.id, 'notice', { kind: 'friend_request', from: { id: me.id, name: me.name } });
  return reply(ctx, msg.rid, true, { status: 'pending', name: target.name, message: `Friend request sent to ${target.name}.` });
}

function handleFriendRespond(ctx, msg) {
  const me = store.pilots[ctx.pilotId];
  const other = store.pilots[msg.id];
  if (!other) return reply(ctx, msg.rid, false, null, 'That pilot no longer exists.');
  const req = me.incoming.find((r) => r.id === other.id);
  if (!req) return reply(ctx, msg.rid, false, null, 'That friend request is no longer pending.');
  me.incoming = me.incoming.filter((r) => r.id !== other.id);
  other.outgoing = other.outgoing.filter((r) => r.id !== me.id);
  if (msg.accept) {
    if (!me.friends.includes(other.id)) me.friends.push(other.id);
    if (!other.friends.includes(me.id)) other.friends.push(me.id);
    sendToPilot(other.id, 'notice', { kind: 'friend_accepted', from: { id: me.id, name: me.name } });
  }
  saveStoreSoon();
  notifySocial(me.id);
  notifySocial(other.id);
  return reply(ctx, msg.rid, true, {
    accepted: !!msg.accept,
    message: msg.accept ? `You and ${other.name} are now friends.` : `Declined ${other.name}'s friend request.`,
  });
}

function removeRelationship(me, other) {
  me.friends = me.friends.filter((id) => id !== other.id);
  other.friends = other.friends.filter((id) => id !== me.id);
  me.incoming = me.incoming.filter((r) => r.id !== other.id);
  other.incoming = other.incoming.filter((r) => r.id !== me.id);
  me.outgoing = me.outgoing.filter((r) => r.id !== other.id);
  other.outgoing = other.outgoing.filter((r) => r.id !== me.id);
}

function handleFriendRemove(ctx, msg) {
  const me = store.pilots[ctx.pilotId];
  const other = store.pilots[msg.id];
  if (!other) return reply(ctx, msg.rid, false, null, 'That pilot no longer exists.');
  const wasFriend = me.friends.includes(other.id);
  removeRelationship(me, other);
  saveStoreSoon();
  notifySocial(me.id);
  notifySocial(other.id);
  return reply(ctx, msg.rid, true, { message: wasFriend ? `Removed ${other.name} from friends.` : `Cleared pending request with ${other.name}.` });
}

/* ───────────────────────────── Party / room operations ───────────────────────────── */

function handleQuickPlay(ctx, msg) {
  const pilot = store.pilots[ctx.pilotId];
  if (!pilot) return reply(ctx, msg.rid, false, null, 'Not linked.');
  const frame = cleanFrame(msg.frame);
  const current = ctxRoom(ctx);
  if (current && current.state === 'playing' && current.sim && current.sim.active && current.members.some((m) => m.id === pilot.id)) {
    send(ctx.ws, 'room', { room: roomSummary(current) });
    return reply(ctx, msg.rid, true, { room: roomSummary(current) });
  }
  if (current) leaveCurrentRoom(ctx);

  const open = [...rooms.values()]
    .filter((r) => r.isPublic && r.state === 'playing' && r.sim && r.sim.active && r.members.length < MAX_PLAYERS)
    .sort((a, b) => b.members.length - a.members.length || a.createdAt - b.createdAt)[0];
  if (open) {
    const result = joinRoom(ctx, open, frame);
    if (result.error) return reply(ctx, msg.rid, false, null, result.error);
    return reply(ctx, msg.rid, true, { joined: true, room: roomSummary(open) });
  }

  // No open adventure: spin up a fresh public run that anyone can join mid-fight.
  const room = createRoom(pilot, { isPublic: true, frame });
  ctx.roomId = room.id;
  startRoom(room);
  return reply(ctx, msg.rid, true, { created: true, room: roomSummary(room) });
}

function handlePartyCreate(ctx, msg) {
  const pilot = store.pilots[ctx.pilotId];
  if (!pilot) return reply(ctx, msg.rid, false, null, 'Not linked.');
  const current = ctxRoom(ctx);
  if (current) {
    if (current.state === 'playing' && current.sim && current.sim.active) {
      return reply(ctx, msg.rid, false, null, 'Leave your current adventure before forming a new squad.');
    }
    leaveCurrentRoom(ctx);
  }
  if (rooms.size >= 250) return reply(ctx, msg.rid, false, null, 'The server is hosting too many squads right now. Try Quick Play.');
  const room = createRoom(pilot, { isPublic: !!msg.isPublic, frame: msg.frame });
  ctx.roomId = room.id;
  broadcastRoom(room);
  notifyRoomSocial(room);
  schedulePublicRooms();
  return reply(ctx, msg.rid, true, { room: roomSummary(room) });
}

function handlePartyJoin(ctx, msg) {
  const code = String(msg.code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{4,6}$/.test(code)) return reply(ctx, msg.rid, false, null, 'Enter a valid 4-character squad code.');
  const room = roomsByCode.get(code);
  if (!room) return reply(ctx, msg.rid, false, null, `No squad found with code ${code}.`);
  const result = joinRoom(ctx, room, msg.frame);
  if (result.error) return reply(ctx, msg.rid, false, null, result.error);
  return reply(ctx, msg.rid, true, { room: roomSummary(room) });
}

function handlePartyLeave(ctx, msg) {
  leaveCurrentRoom(ctx);
  return reply(ctx, msg.rid, true, {});
}

function handlePartySetPublic(ctx, msg) {
  const room = ctxRoom(ctx);
  if (!room) return reply(ctx, msg.rid, false, null, 'You are not in a squad.');
  if (room.state !== 'lobby') return reply(ctx, msg.rid, false, null, 'Squad privacy can only be changed in the lobby.');
  if (room.hostId !== ctx.pilotId) return reply(ctx, msg.rid, false, null, 'Only the squad host can change privacy.');
  room.isPublic = !!msg.isPublic;
  broadcastRoom(room);
  schedulePublicRooms();
  return reply(ctx, msg.rid, true, { room: roomSummary(room) });
}

function handlePartyStart(ctx, msg) {
  const room = ctxRoom(ctx);
  if (!room) return reply(ctx, msg.rid, false, null, 'You are not in a squad.');
  if (room.state !== 'lobby') return reply(ctx, msg.rid, false, null, 'That adventure is already running.');
  if (room.hostId !== ctx.pilotId) return reply(ctx, msg.rid, false, null, 'Only the squad host can launch the adventure.');
  const hostMember = room.members.find((m) => m.id === ctx.pilotId);
  if (hostMember && FRAME_IDS.has(msg.frame)) hostMember.frame = msg.frame;
  if (!startRoom(room)) return reply(ctx, msg.rid, false, null, 'Could not launch the adventure.');
  return reply(ctx, msg.rid, true, { room: roomSummary(room) });
}

function handlePartyInvite(ctx, msg) {
  const me = store.pilots[ctx.pilotId];
  if (!me) return reply(ctx, msg.rid, false, null, 'Not linked.');
  const friend = store.pilots[msg.friendId];
  if (!friend || !me.friends.includes(friend.id)) return reply(ctx, msg.rid, false, null, 'You can only invite pilots on your friends list.');
  const friendCtx = conns.get(friend.id);
  if (!friendCtx || friendCtx.ws.readyState !== 1) return reply(ctx, msg.rid, false, null, `${friend.name} is offline right now.`);

  let room = ctxRoom(ctx);
  if (!room || room.state === 'ended') {
    if (room) leaveCurrentRoom(ctx);
    if (rooms.size >= 250) return reply(ctx, msg.rid, false, null, 'The server is hosting too many squads right now.');
    room = createRoom(me, { isPublic: false, frame: msg.frame });
    ctx.roomId = room.id;
    broadcastRoom(room);
    notifyRoomSocial(room);
    schedulePublicRooms();
  }
  if (room.members.some((m) => m.id === friend.id)) {
    return reply(ctx, msg.rid, false, null, `${friend.name} is already in your squad.`);
  }
  if (room.members.length >= MAX_PLAYERS) return reply(ctx, msg.rid, false, null, 'Your squad is full (4 pilots max).');
  send(friendCtx.ws, 'notice', {
    kind: 'invite',
    from: { id: me.id, name: me.name },
    room: { code: room.code, state: room.state, hostName: me.name, count: room.members.length },
  });
  return reply(ctx, msg.rid, true, { message: `Invite sent to ${friend.name}.`, room: roomSummary(room) });
}

/* ───────────────────────────── Gameplay messages ───────────────────────────── */

function withPlayingRoom(ctx, fn) {
  const room = ctxRoom(ctx);
  if (!room || room.state !== 'playing' || !room.sim) return undefined;
  return fn(room);
}

function handleCoopInput(ctx, msg) {
  withPlayingRoom(ctx, (room) => room.sim.setInput(ctx.pilotId, msg));
}

function handleCoopChoose(ctx, msg) {
  const room = ctxRoom(ctx);
  if (!room || room.state !== 'playing' || !room.sim) {
    return reply(ctx, msg.rid, false, null, 'That adventure is no longer running.');
  }
  const upgradeId = typeof msg.upgradeId === 'string' ? msg.upgradeId : '';
  const ok = room.sim.chooseUpgrade(ctx.pilotId, upgradeId);
  if (!ok) return reply(ctx, msg.rid, false, null, 'That augment is no longer available.');
  return reply(ctx, msg.rid, true, {});
}

/* ───────────────────────────── WebSocket dispatcher ───────────────────────────── */

function handleMessage(ctx, raw) {
  // Cheap rate limit: ~200 messages per second per socket is far above normal use.
  const nowMs = Date.now();
  if (nowMs - ctx.windowAt > 1000) {
    ctx.windowAt = nowMs;
    ctx.msgCount = 0;
  }
  ctx.msgCount += 1;
  if (ctx.msgCount > 220) return;

  let msg;
  try {
    msg = JSON.parse(String(raw));
  } catch (err) {
    return;
  }
  if (!msg || typeof msg !== 'object' || typeof msg.t !== 'string') return;
  const type = msg.t;

  if (type === 'hello') {
    if (!ctx.hello) handleHello(ctx, msg);
    return;
  }
  if (type === 'ping') {
    send(ctx.ws, 'pong', { serverNow: Date.now() });
    return;
  }
  if (!ctx.hello || !ctx.pilotId) {
    if (type === 'hello') return;
    return reply(ctx, msg.rid, false, null, 'Link your pilot callsign first.');
  }

  switch (type) {
    case 'party_refresh': {
      const list = publicRoomsPayload();
      send(ctx.ws, 'public_rooms', { rooms: list });
      return reply(ctx, msg.rid, true, { rooms: list });
    }
    case 'friend_request': return handleFriendRequest(ctx, msg);
    case 'friend_respond': return handleFriendRespond(ctx, msg);
    case 'friend_remove': return handleFriendRemove(ctx, msg);
    case 'friend_cancel': return handleFriendRemove(ctx, msg);
    case 'quick_play': return handleQuickPlay(ctx, msg);
    case 'party_create': return handlePartyCreate(ctx, msg);
    case 'party_join': return handlePartyJoin(ctx, msg);
    case 'party_leave': return handlePartyLeave(ctx, msg);
    case 'party_set_public': return handlePartySetPublic(ctx, msg);
    case 'party_start': return handlePartyStart(ctx, msg);
    case 'party_invite': return handlePartyInvite(ctx, msg);
    case 'coop_input': return handleCoopInput(ctx, msg);
    case 'coop_choose': return handleCoopChoose(ctx, msg);
    default:
      if (msg.rid !== undefined) reply(ctx, msg.rid, false, null, 'Unknown request.');
      return;
  }
}

loadStore();

const server = http.createServer((req, res) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch (err) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (url.pathname === '/health' || url.pathname === '/api/health') {
    const payload = JSON.stringify({
      ok: true, service: 'neon-purge-server', version: 5, uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
      pilotConnections: conns.size, rooms: rooms.size, activeAdventures: [...rooms.values()].filter((r) => r.state === 'playing').length,
    });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(payload);
    return;
  }
  if (url.pathname === '/api/info') {
    const payload = JSON.stringify({ name: 'Neon Purge Server', online: conns.size, rooms: publicRoomsPayload(), websocket: '/ws' });
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*' });
    res.end(payload);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8', Allow: 'GET, HEAD' });
    res.end('Method not allowed');
    return;
  }

  const rel = STATIC_ROUTES.get(url.pathname);
  if (!rel) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end('Not found');
    return;
  }
  const filePath = path.join(ROOT, rel);
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('Not found');
      return;
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'same-origin',
    });
    if (req.method === 'HEAD') res.end();
    else res.end(data);
  });
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 24 * 1024, perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  const ctx = {
    ws, pilotId: null, token: null, hello: false, roomId: null,
    windowAt: Date.now(), msgCount: 0, remote: (req.socket && req.socket.remoteAddress) || '',
  };
  sockets.add(ctx);
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  ws.on('message', (data) => {
    try {
      handleMessage(ctx, data);
    } catch (err) {
      console.error('[ws] handler error:', err && err.stack ? err.stack : err);
      try { send(ws, 'error', { message: 'Server error. Please try again.' }); } catch (e) { /* ignore */ }
    }
  });
  ws.on('close', () => {
    sockets.delete(ctx);
    ws.isAlive = false;
    leaveOnDisconnect(ctx);
  });
  ws.on('error', () => { /* close handler cleans up */ });
  send(ws, 'server_ready', { name: 'neon-purge', version: 1, serverNow: Date.now() });
});

// Heartbeat: drop dead sockets so friends don't stay "online" forever.
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) {
      try { ws.terminate(); } catch (err) { /* ignore */ }
      continue;
    }
    ws.isAlive = false;
    try { ws.ping(); } catch (err) { /* ignore */ }
  }
}, 25000);
heartbeat.unref();

server.listen(PORT, HOST, () => {
  console.log(`NEON PURGE server listening on http://localhost:${PORT}`);
  console.log(`  WebSocket endpoint: ws://localhost:${PORT}/ws`);
  console.log(`  Pilot store: ${STORE_FILE}`);
});

function shutdown() {
  try {
    if (saveTimer) saveStoreNow();
    for (const room of rooms.values()) if (room.sim && room.sim.active) room.sim.stop();
    for (const ctx of sockets) { try { ctx.ws.close(1001, 'server_shutdown'); } catch (err) { /* ignore */ } }
    saveStoreNow();
  } catch (err) { /* ignore */ }
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

module.exports = { server, wss, rooms, conns, store };
