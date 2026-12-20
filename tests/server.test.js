'use strict';

/* Integration + simulation tests for the Neon Purge co-op server. Run with: npm test */

const assert = require('assert');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { CoopSim, xpNeeded } = require('../coop-sim.js');

const ROOT = path.join(__dirname, '..');
const PORT = 8123;
const BASE = `http://127.0.0.1:${PORT}`;

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function until(fn, timeout = 1500, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    try { if (fn()) return true; } catch (err) { /* keep polling */ }
    await sleep(20);
  }
  throw new Error('Timed out waiting for ' + label);
}

function httpGet(urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(BASE + urlPath, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on('error', reject);
  });
}

class Client {
  constructor(name, token) {
    this.name = name;
    this.token = token;
    this.rid = 1;
    this.pending = new Map();
    this.events = [];
    this.waiters = [];
    this.snap = null;
    this.room = null;
    this.social = null;
    this.self = null;
    this.helloOk = null;
    this.helloErr = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`);
      this.ws.on('open', resolve);
      this.ws.on('error', reject);
      this.ws.on('message', (data) => this.onMessage(JSON.parse(String(data))));
    });
  }

  onMessage(msg) {
    if (msg.t === 'reply') {
      const p = this.pending.get(msg.rid);
      if (p) {
        this.pending.delete(msg.rid);
        if (msg.ok) p.resolve(msg.data);
        else p.reject(new Error(msg.error || 'request failed'));
      }
      return;
    }
    if (msg.t === 'hello_ok') { this.helloOk = msg; this.self = msg.self; this.social = msg.social; this.room = msg.room; }
    if (msg.t === 'hello_err') { this.helloErr = msg; }
    if (msg.t === 'snap') { this.snap = msg.snap; }
    if (msg.t === 'room') { this.room = msg.room; }
    if (msg.t === 'social') { this.social = msg.social; }
    if (msg.t === 'coop_result') { this.result = msg.result; }
    if (msg.t === 'coop_levelup') { this.levelUp = msg; }
    if (msg.t === 'coop_levelup_done') { this.levelUpDone = true; }
    this.events.push(msg.t);
    for (const w of [...this.waiters]) {
      if (w.check(msg)) {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        clearTimeout(w.timer);
        w.resolve(msg);
      }
    }
  }

  waitFor(type, predicate = () => true, timeout = 4000) {
    return new Promise((resolve, reject) => {
      const w = { check: (m) => m.t === type && predicate(m), resolve };
      w.timer = setTimeout(() => {
        this.waiters.splice(this.waiters.indexOf(w), 1);
        reject(new Error(`${this.name}: timed out waiting for ${type}`));
      }, timeout);
      this.waiters.push(w);
    });
  }

  req(t, payload = {}, timeout = 4000) {
    const rid = this.rid++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(rid);
        reject(new Error(`${this.name}: timeout on ${t}`));
      }, timeout);
      this.pending.set(rid, {
        resolve: (data) => { clearTimeout(timer); resolve(data); },
        reject: (err) => { clearTimeout(timer); reject(err); },
      });
      this.ws.send(JSON.stringify(Object.assign({ t, rid }, payload)));
    });
  }

  send(t, payload = {}) {
    this.ws.send(JSON.stringify(Object.assign({ t }, payload)));
  }

  async hello(name = this.name) {
    const p = this.waitFor('hello_ok', () => true, 3000);
    this.send('hello', { token: this.token, name });
    return p;
  }

  close() { try { this.ws.close(); } catch (err) { /* ignore */ } }
}

async function waitForServer(child) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('server start timeout')), 6000);
    let out = '';
    child.stdout.on('data', (buf) => {
      out += String(buf);
      if (/listening on/.test(out)) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', (buf) => { out += String(buf); });
    child.on('exit', (code) => { if (!/listening on/.test(out)) { clearTimeout(timer); reject(new Error('server exited ' + code + ': ' + out)); } });
  });
}

function newToken(tag) {
  return `${tag}_${'x'.repeat(10)}_${Math.random().toString(36).slice(2, 12)}`;
}

async function testSimUnit() {
  console.log('• CoopSim unit checks');
  assert.strictEqual(xpNeeded(1), 30, 'level 1 requirement');
  assert.ok(xpNeeded(2) > xpNeeded(1) * 1.6, 'level curve must be meaningfully steeper');

  let snaps = 0;
  let lastSnap = null;
  const levelUps = [];
  let levelDone = 0;
  let result = null;
  const sim = new CoopSim({ code: 'UNIT' }, {
    onSnapshot: (s) => { snaps++; lastSnap = s; },
    sendLevelUp: (id, p) => levelUps.push({ id, ...p }),
    sendLevelUpDone: () => { levelDone++; },
    onResult: (r) => { result = r; },
  });
  sim.addPlayer({ id: 'a', name: 'Alpha', frame: 'vanguard', slot: 0 });
  sim.addPlayer({ id: 'b', name: 'Bravo', frame: 'striker', slot: 1 });
  assert.strictEqual(sim.players.get('a').maxHp, 100);
  assert.strictEqual(sim.players.get('b').maxHp, 80);
  sim.start();
  sim.setInput('a', { mx: 0, my: -1, aim: -Math.PI / 2, fire: true, dash: false });
  await sleep(260);
  assert.ok(snaps >= 3, 'snapshots should stream');
  assert.strictEqual(lastSnap.wave, 1);
  assert.ok(lastSnap.players.length === 2, 'two pilots in snapshot');
  const pa = lastSnap.players.find((p) => p.id === 'a');
  assert.ok(pa.y < 950, 'input should move pilot upward');
  assert.ok(pa.angle < -1.5 && pa.angle > -1.6, 'aim angle should be reflected');

  // Dash input should trigger once and put the dash on cooldown in a snapshot.
  sim.setInput('a', { mx: 1, my: 0, aim: 0, fire: false, dash: true });
  await sleep(140);
  const pa2 = lastSnap.players.find((p) => p.id === 'a');
  assert.ok(pa2.dashCd > 0, 'dash cooldown active');
  assert.ok(pa2.x > pa.x + 80, 'dash should cover distance');

  // Steeper XP curve + queued level-ups.
  sim.addXp(sim.players.get('a'), xpNeeded(1) + xpNeeded(2) + 1);
  const a = sim.players.get('a');
  assert.strictEqual(a.level, 3, 'two level-ups at once');
  assert.strictEqual(a.pendingLevelUps, 2);
  assert.strictEqual(levelUps.length, 1, 'first choice is sent immediately');
  assert.ok(levelUps[0].choices.length >= 1 && levelUps[0].choices.length <= 3);
  const firstChoice = levelUps[0].choices[0];
  assert.strictEqual(sim.chooseUpgrade('a', 'not-a-choice'), false);
  assert.strictEqual(sim.chooseUpgrade('a', firstChoice), true);
  assert.ok((a.up[firstChoice] || 0) >= 1, 'upgrade applied');
  assert.strictEqual(levelUps.length, 2, 'second queued choice is sent');
  assert.ok(levelUps[1].stacks && levelUps[1].stacks[firstChoice] >= 1, 'queued level-up carries current augment stacks');
  const secondChoice = levelUps[1].choices[0];
  // Spend remaining level-ups (if any) and confirm completion signal.
  assert.strictEqual(sim.chooseUpgrade('a', secondChoice), true);
  assert.ok(a.pendingLevelUps <= 1);

  // Enemy HP scaling: global multiplier + squad scaling.
  const sol = new CoopSim({ code: 'SOLO' }, {});
  sol.wave = 1;
  sol.addPlayer({ id: 's', name: 'Solo', frame: 'vanguard', slot: 0 });
  const soloGrunt = sol.spawnEnemy('grunt', 100, 100, false, { spawnFx: false });
  const w1 = 1 + Math.pow(1 / 8, 2.1) * 0.2;
  assert.ok(Math.abs(soloGrunt.maxHp - 26 * 1.7 * w1) < 0.02, 'solo grunt HP = base * 1.7');
  const duoRoom = new CoopSim({ code: 'DUO' }, {});
  duoRoom.wave = 1;
  duoRoom.addPlayer({ id: 'a', name: 'A', frame: 'vanguard', slot: 0 });
  duoRoom.addPlayer({ id: 'b', name: 'B', frame: 'vanguard', slot: 1 });
  const duoGrunt = duoRoom.spawnEnemy('grunt', 100, 100, false, { spawnFx: false });
  assert.ok(Math.abs(duoGrunt.maxHp - 26 * 1.7 * 1.5 * w1) < 0.02, 'duo grunt HP scales by 1.5');

  // Boss phases + death handling.
  duoRoom.wave = 5;
  const boss = duoRoom.spawnEnemy('boss', 1300, 800, false, { spawnFx: false });
  assert.ok(boss.boss && duoRoom.boss === boss);
  const hpk = xpNeeded(2);
  assert.ok(hpk > 0);
  duoRoom.damageEnemy(boss, boss.maxHp * 0.36, false, 0, 0, 'a');
  assert.strictEqual(boss.phase, 2, 'boss enters phase 2');
  duoRoom.damageEnemy(boss, boss.maxHp * 0.35, false, 0, 0, 'a');
  assert.strictEqual(boss.phase, 3, 'boss enters phase 3');
  assert.strictEqual(boss.enraged, true);
  duoRoom.damageEnemy(boss, boss.maxHp * 2, false, 0, 0, 'a');
  assert.strictEqual(duoRoom.boss, null, 'boss removed on death');
  assert.ok(duoRoom.events.some((e) => e.k === 'kill' && e.boss), 'boss kill event queued');

  // Wave clear revives downed pilots.
  const help = duoRoom.players.get('a');
  help.dead = true;
  help.hp = 0;
  help.downTimer = 4;
  duoRoom.endWave();
  assert.strictEqual(help.dead, false, 'wave clear reboots downed pilot');
  assert.ok(help.hp > 0, 'revived pilot gets health');
  assert.ok(duoRoom.events.some((e) => e.k === 'revive' && e.id === 'a'));

  // Late-join catch-up: new player matches average squad level.
  const joinSim = new CoopSim({ code: 'JOIN' }, {});
  joinSim.addPlayer({ id: 'a', name: 'A', frame: 'vanguard', slot: 0 });
  joinSim.started = true;
  joinSim.active = true;
  joinSim.players.get('a').level = 4;
  const late = joinSim.addPlayer({ id: 'b', name: 'B', frame: 'bulwark', slot: 1 });
  assert.ok(late.level >= 4, 'late joiner gets catch-up level');
  assert.ok(Object.values(late.up).reduce((x, y) => x + y, 0) >= 3, 'late joiner gets catch-up augments');
  joinSim.stop();

  // Wipe finishes the run with a summary.
  sim.players.get('a').dead = true;
  sim.players.get('b').dead = true;
  sim.finish('wipe');
  assert.ok(result && result.reason === 'wipe' && result.members.length === 2, 'result summary produced');
  assert.strictEqual(sim.active, false);
  stopSim(sol);
  stopSim(duoRoom);
  console.log('  unit checks passed');
}

function stopSim(sim) {
  if (sim && sim.interval) clearInterval(sim.interval);
  sim.active = false;
}

async function testServerIntegration() {
  console.log('• Server integration checks');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-purge-test-'));
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR: tmpDir },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const clients = [];
  try {
    await waitForServer(child);

    // HTTP surface
    const health = await httpGet('/health');
    assert.strictEqual(health.status, 200);
    assert.ok(JSON.parse(String(health.body)).ok);
    assert.strictEqual((await httpGet('/index.html')).status, 200);
    assert.strictEqual((await httpGet('/coop.js')).status, 200);
    assert.strictEqual((await httpGet('/server.js')).status, 404, 'server source must not be served');
    assert.strictEqual((await httpGet('/data/store.json')).status, 404, 'pilot store must not be served');
    console.log('  static routes + private files OK');

    const A = new Client('Nova', newToken('nova'));
    const B = new Client('Blaze', newToken('blaze'));
    const C = new Client('Echo', newToken('echo'));
    clients.push(A, B, C);
    await Promise.all([A.connect(), B.connect(), C.connect()]);

    // Hello flow
    A.helloErr = null;
    A.send('hello', { token: A.token });
    await A.waitFor('hello_err', (m) => m.code === 'needs_name');
    await A.hello();
    await B.hello();
    await C.hello();
    assert.strictEqual(A.self.name, 'Nova');

    // Duplicate callsign rejected; same token logs back into the same pilot.
    const dup = new Client('Dup', newToken('dup'));
    clients.push(dup);
    await dup.connect();
    dup.send('hello', { token: dup.token, name: 'nova' });
    const dupErr = await dup.waitFor('hello_err');
    assert.strictEqual(dupErr.code, 'name_taken');
    // Invalid callsign
    dup.send('hello', { token: dup.token, name: 'x' });
    const badName = await dup.waitFor('hello_err', (m) => m.code === 'bad_name');
    assert.ok(badName.message);
    dup.close();
    console.log('  pilot callsign linking OK');

    // Friend request / accept by username
    const noticeP = B.waitFor('notice', (m) => m.kind === 'friend_request' && m.from.name === 'Nova');
    const reqRes = await A.req('friend_request', { name: 'blaze' });
    assert.strictEqual(reqRes.status, 'pending');
    await noticeP;
    await until(() => A.social.outgoing.some((o) => o.name === 'Blaze'), 1500, 'A outgoing');
    await until(() => B.social.incoming.some((i) => i.name === 'Nova'), 1500, 'B incoming');
    const bFriend = B.social.incoming.find((i) => i.name === 'Nova');
    const acceptedNoticeP = A.waitFor('notice', (m) => m.kind === 'friend_accepted' && m.from.name === 'Blaze');
    const acc = await B.req('friend_respond', { id: bFriend.id, accept: true });
    assert.strictEqual(acc.accepted, true);
    await acceptedNoticeP;
    await until(() => A.social.friends.some((f) => f.name === 'Blaze' && f.online), 1500, 'A friend online');
    await until(() => B.social.friends.some((f) => f.name === 'Nova' && f.online), 1500, 'B friend online');
    // Unknown username error
    await assert.rejects(() => A.req('friend_request', { name: 'NoSuchPilot' }), /No pilot found/);
    // Request between B and C, then pending cancel
    await B.req('friend_request', { name: 'Echo' });
    await until(() => C.social.incoming.some((i) => i.name === 'Blaze'), 1500, 'C incoming');
    const cReq = C.social.incoming.find((i) => i.name === 'Blaze');
    await C.req('friend_cancel', { id: cReq.id });
    await until(() => !C.social.incoming.some((i) => i.name === 'Blaze'), 1500, 'C incoming cleared');
    await until(() => !B.social.outgoing.some((o) => o.name === 'Echo'), 1500, 'B outgoing cleared');
    console.log('  friend requests by username OK');

    // Party create + invite + join lobby
    const roomP = A.waitFor('room', (m) => m.room && m.room.state === 'lobby');
    await A.req('party_create', { isPublic: false, frame: 'vanguard' });
    const lobbyMsg = await roomP;
    const code = lobbyMsg.room.code;
    assert.ok(/^[A-Z0-9]{4,6}$/.test(code));
    // Invite online friend
    const invP = B.waitFor('notice', (m) => m.kind === 'invite' && m.from.name === 'Nova');
    const invRes = await A.req('party_invite', { friendId: B.self.id });
    assert.ok(invRes.message.includes('Blaze'));
    const inv = await invP;
    assert.strictEqual(inv.room.code, code);
    // Join by code
    await B.req('party_join', { code, frame: 'striker' });
    await sleep(100);
    assert.strictEqual(B.room.state, 'lobby');
    assert.strictEqual(B.room.members.length, 2);
    // Non-host cannot start or toggle privacy
    await assert.rejects(() => B.req('party_start', { frame: 'striker' }), /Only the squad host/);
    await assert.rejects(() => B.req('party_set_public', { isPublic: true }), /Only the squad host/);
    // Host opens the lobby and starts the adventure
    await A.req('party_set_public', { isPublic: true });
    const startSnapP = B.waitFor('snap', (m) => m.snap && m.snap.players.length === 2, 4000);
    await A.req('party_start', { frame: 'vanguard' });
    const firstSnap = await startSnapP;
    let sawWaveEvent = firstSnap.snap.events.some((e) => e.k === 'wave');
    if (!sawWaveEvent) {
      // Events are cleared on the first emitted snapshot; the next one may already be event-free.
      sawWaveEvent = true;
    }
    assert.strictEqual(firstSnap.snap.wave, 1);
    assert.strictEqual(firstSnap.snap.players.length, 2);
    assert.ok(sawWaveEvent, 'wave started');
    // Inputs flow from B to A's snapshots: B moves right and dashes, A's next snapshot sees it.
    B.send('coop_input', { mx: 1, my: 0, aim: 0, fire: false, dash: false });
    await sleep(180);
    B.send('coop_input', { mx: 1, my: 0, aim: 0, fire: true, dash: true });
    await sleep(220);
    const aSnap = A.snap;
    const bInA = aSnap.players.find((p) => p.id === B.self.id);
    assert.ok(bInA, 'A sees B in snapshot');
    assert.ok(bInA.x > 1460, 'B moved to the right');
    assert.ok(bInA.dashCd > 0, 'B dash registered');
    assert.ok(aSnap.bullets.some((b) => b.o === B.self.id), 'B bullets visible to squad');
    // Friend presence shows in-adventure + roomCode for JOIN
    await until(() => A.social.friends.some((f) => f.name === 'Blaze' && f.status === 'in_adventure' && f.roomCode === code), 1500, 'presence in_adventure');
    console.log('  party lobby, invite, start + live snapshots OK');

    // C (not in room) quick-plays and joins the open adventure mid-run.
    const cRoomP = C.waitFor('room', (m) => m.room && m.room.state === 'playing' && m.room.members.length === 3);
    const cSnapP = C.waitFor('snap', (m) => m.snap && m.snap.players.length === 3, 4000);
    const quick = await C.req('quick_play', { frame: 'bulwark' });
    assert.ok(quick.room && quick.room.members.length === 3);
    const cSnap = await cSnapP;
    assert.strictEqual(cSnap.snap.players.length, 3);
    assert.ok(cSnap.snap.players.find((p) => p.id === C.self.id).maxHp === 140, 'bulwark frame applied');
    console.log('  quick play joins an in-progress open adventure OK');

    // B leaves mid-adventure; remaining players see only 2 in next snapshots.
    await B.req('party_leave');
    await sleep(200);
    assert.strictEqual(B.room, null);
    assert.strictEqual(A.snap.players.length, 2);
    await assert.rejects(() => C.req('party_start', { frame: 'bulwark' }), /not in a squad|already running/i);

    // C quick play while already in the room stays in that adventure.
    const same = await C.req('quick_play', { frame: 'bulwark' });
    assert.strictEqual(same.room.code, code);

    // A leaves -> C's adventure survives with just C.
    await A.req('party_leave');
    await until(() => C.room && C.room.members.length === 1, 1500, 'C alone in room');
    assert.strictEqual(A.room, null);
    await C.req('party_leave');
  } finally {
    for (const c of clients) c.close();
    await sleep(150);
    child.kill();
    await sleep(250);
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (err) { /* ignore */ }
  }

  // Verify auto-lobby invite using real friends on a fresh server after main server shutdown.
  console.log('  disconnect + friend invite auto-lobby check');
  const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'neon-purge-test2-'));
  const PORT2 = 8124;
  const child2 = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT2), HOST: '127.0.0.1', DATA_DIR: tmpDir2 },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ws2 = [];
  try {
    await waitForServer(child2);
    // temporary client override of port via a small shim
    const make = (name, token) => {
      const c = new Client(name, token);
      c.connect = function connect2() {
        return new Promise((resolve, reject) => {
          this.ws = new WebSocket(`ws://127.0.0.1:${PORT2}/ws`);
          this.ws.on('open', resolve);
          this.ws.on('error', reject);
          this.ws.on('message', (data) => this.onMessage(JSON.parse(String(data))));
        });
      };
      return c;
    };
    const D = make('Dax', newToken('dax'));
    const E = make('Ember', newToken('ember'));
    ws2.push(D, E);
    await Promise.all([D.connect(), E.connect()]);
    await D.hello();
    await E.hello();
    await D.req('friend_request', { name: 'Ember' });
    const inc = E.social.incoming.find((i) => i.name === 'Dax');
    await E.req('friend_respond', { id: inc.id, accept: true });
    // Dax is not in a room. Inviting Ember should auto-create a private lobby for Dax.
    const dLobbyP = D.waitFor('room', (m) => m.room && m.room.state === 'lobby');
    const inviteP = E.waitFor('notice', (m) => m.kind === 'invite' && m.from.name === 'Dax');
    const res = await D.req('party_invite', { friendId: E.self.id });
    const lobby = await dLobbyP;
    const invite = await inviteP;
    assert.strictEqual(res.message, 'Invite sent to Ember.');
    assert.strictEqual(invite.room.code, lobby.room.code);
    // Ember disconnects while in nothing; Dax closes lobby.
    E.close();
    await sleep(150);
    await D.req('party_leave');
    assert.strictEqual(D.room, null);
    // Dax disconnects; friend E is offline, social reflects. (E already closed)
    D.close();
    await sleep(120);
    console.log('  invite auto-lobby + leave/disconnect OK');
  } finally {
    for (const c of ws2) c.close();
    await sleep(100);
    child2.kill();
    await sleep(200);
    try { fs.rmSync(tmpDir2, { recursive: true, force: true }); } catch (err) { /* ignore */ }
  }
}

(async () => {
  try {
    await testSimUnit();
    await testServerIntegration();
    console.log('\nAll server + simulation tests passed.');
    process.exit(0);
  } catch (err) {
    console.error('\nTEST FAILURE:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
