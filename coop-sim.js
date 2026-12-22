'use strict';

/*
 * NEON PURGE — host-authoritative co-op adventure simulation.
 * Fixed-tick PvE simulation for a host + up to 8 friends (9 pilots).
 * The host owns movement, shooting, active powers, Purge Warhead, enemy AI, bosses, waves, XP, augments and level-ups.
 * Clients send 20 Hz inputs and receive snapshots at ~13.3 Hz.
 */

const TAU = Math.PI * 2;
const WORLD = { w: 2800, h: 1900 };
const TICK_HZ = 40;
const DT = 1 / TICK_HZ;
const SNAP_EVERY = 3; // ~13 snapshots per second; clients interpolate smoothly between them
const DASH_SPEED = 1720;
const DASH_TIME = 0.14;
const HEAL_AMOUNT = 30;
const MAX_PLAYERS = 9; // host + up to 8 friends
const PURGE_GOAL = 350; // shared team kills needed to arm the Purge Warhead
const NOVA_CD = 8;
const NOVA_DAMAGE = 70;
const NOVA_RADIUS = 250;
const WARD_CD = 14;
const WARD_TIME = 4.5;

// Global difficulty pass: enemies are tougher to kill and level-ups take far longer.
const ENEMY_HP_SCALE = 1.7;
const BOSS_HP_SCALE = 1.45;

const SLOT_COLORS = ['#4df5ff', '#ffc83d', '#c29bff', '#9cff7a', '#ff8a7a', '#ff6bd6', '#7aa7ff', '#ffe066', '#5ff2c8'];
const BOSS_CYCLE = ['boss', 'colossus', 'hive'];
const BOSS_WINDUP = { radial: 0.62, fan: 0.42, slam: 0.95, spiral: 0.78 };

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
const r1 = (v) => Math.round(v * 10) / 10;
const r2 = (v) => Math.round(v * 100) / 100;

const xpNeeded = (level) => Math.floor(30 + (level - 1) * 20 + Math.pow(level - 1, 1.55) * 2.8);

const ENEMY_TYPES = {
  grunt: { name: 'STALKER', radius: 13, hp: 26, speed: 142, damage: 9, xp: 3, score: 10, color: '#ff4d6d' },
  mite: { name: 'MITE', radius: 8, hp: 8, speed: 238, damage: 5, xp: 1, score: 5, color: '#ff9f43' },
  spitter: {
    name: 'SPITTER', radius: 16, hp: 38, speed: 106, damage: 8, xp: 5, score: 20, color: '#ffc83d',
    range: 360, fireEvery: 2.35, bulletSpeed: 275, bulletDamage: 9,
  },
  splitter: { name: 'SPLITTER', radius: 23, hp: 78, speed: 92, damage: 12, xp: 8, score: 30, color: '#ff3ec8' },
  brute: { name: 'BRUTE', radius: 34, hp: 185, speed: 68, damage: 20, xp: 16, score: 60, color: '#a67cff' },
  boss: {
    name: 'THE OVERSEER', radius: 86, hp: 1250, speed: 62, damage: 30, xp: 115, score: 650, color: '#ff335f',
    isBoss: true, bulletDamage: 11, bossKind: 'overseer', bossTitle: 'OMEGA-CLASS OVERSEER', attackKinds: ['radial', 'fan'],
  },
  colossus: {
    name: 'THE COLOSSUS', radius: 116, hp: 1950, speed: 46, damage: 38, xp: 165, score: 1000, color: '#ff8a3d',
    isBoss: true, bulletDamage: 13, bossKind: 'colossus', bossTitle: 'SIEGE-CLASS COLOSSUS', attackKinds: ['slam', 'fan'],
  },
  hive: {
    name: 'THE HIVE QUEEN', radius: 100, hp: 1650, speed: 68, damage: 34, xp: 150, score: 900, color: '#ff3ec8',
    isBoss: true, bulletDamage: 10, bossKind: 'hive', bossTitle: 'SWARM-CLASS HIVE QUEEN', attackKinds: ['spiral', 'radial'],
  },
};

// Augment Tree: each branch unlocks deeper tiers. Keep in sync with UPGRADES in game.js.
const UPGRADE_DEFS = {
  rapid: { max: 6, apply(p) { p.fireRate = Math.min(24, p.fireRate * 1.22); } },
  damage: { max: 6, apply(p) { p.damage *= 1.28; } },
  multi: { max: 4, requires: (up) => (up.rapid || 0) >= 1, apply(p) { p.projectiles += 1; } },
  pierce: { max: 3, requires: (up) => (up.damage || 0) >= 1, apply(p) { p.pierce += 1; } },
  crit: { max: 4, requires: (up) => (up.rapid || 0) >= 1 || (up.damage || 0) >= 1, apply(p) { p.critChance += 0.12; } },
  ricochet: { max: 2, requires: (up) => (up.pierce || 0) >= 1, apply(p) { p.bounce += 1; } },
  speed: { max: 4, apply(p) { p.speed = Math.min(500, p.speed * 1.12); } },
  dash: { max: 3, apply(p) { p.dashCd = Math.max(0.45, p.dashCd * 0.78); } },
  magnet: { max: 3, apply(p) { p.magnet += 55; p.xpGain += 0.1; } },
  coils: { max: 3, requires: (up) => (up.damage || 0) >= 1 || (up.speed || 0) >= 1, apply(p) { p.projSpeed *= 1.15; p.damage *= 1.08; } },
  vitality: { max: 5, apply(p) { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 35); } },
  adrenaline: { max: 3, requires: (up) => (up.vitality || 0) >= 1, apply(p) { p.adrenaline += 1; } },
  regen: { max: 3, requires: (up) => (up.vitality || 0) >= 1, apply(p) { p.regen += 1.2; } },
  bounty: { max: 4, apply(p) { p.scoreMult += 0.12; p.healBonus += 0.02; } },
  nova: { max: 4, requires: (up) => (up.dash || 0) >= 1, apply(p) { p.novaDamage *= 1.25; p.novaRadius += 22; p.novaCd = Math.max(3, p.novaCd * 0.94); } },
  ward: { max: 4, requires: (up) => (up.vitality || 0) >= 1, apply(p) { p.wardDuration += 0.6; p.wardCd = Math.max(6, p.wardCd * 0.92); } },
  charged: { max: 3, requires: (up) => (up.nova || 0) >= 1 || (up.ward || 0) >= 1, apply(p) { p.novaCd = Math.max(2.5, p.novaCd * 0.9); p.wardCd = Math.max(5, p.wardCd * 0.9); p.dashCd = Math.max(0.45, p.dashCd * 0.9); } },
  purge: { max: 3, requires: (up) => (up.charged || 0) >= 1, apply(p) { p.nukeGain += 0.2; } },
  overcharge: { max: 8, apply(p) { p.hp = p.maxHp; } },
};
const UPGRADE_IDS = Object.keys(UPGRADE_DEFS).filter((id) => id !== 'overcharge');

const FRAMES = {
  vanguard: { id: 'vanguard', apply(p) { p.xpGain += 0.1; } },
  striker: { id: 'striker', apply(p) { p.fireRate *= 1.15; p.speed *= 1.12; p.maxHp = Math.max(40, p.maxHp - 20); } },
  bulwark: { id: 'bulwark', apply(p) { p.maxHp += 40; p.damage *= 1.18; p.speed *= 0.92; } },
};

function weightedPick(pool) {
  let total = 0;
  for (const item of pool) total += item.w;
  let roll = Math.random() * total;
  for (const item of pool) {
    roll -= item.w;
    if (roll <= 0) return item.type;
  }
  return pool[pool.length - 1].type;
}

function segDist2(px, py, ax, ay, bx, by) {
  const abx = bx - ax;
  const aby = by - ay;
  const l2 = abx * abx + aby * aby || 1;
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / l2, 0, 1);
  const cx = ax + abx * t;
  const cy = ay + aby * t;
  const dx = px - cx;
  const dy = py - cy;
  return dx * dx + dy * dy;
}

class CoopSim {
  constructor(room, opts = {}) {
    this.room = room;
    this.opts = opts;
    this.players = new Map();
    this.enemies = [];
    this.boss = null;
    this.markers = [];
    this.pickups = [];
    this.bullets = [];
    this.ebullets = [];
    this.idSeq = 1;
    this.tickCount = 0;
    this.time = 0;
    this.active = false;
    this.started = false;
    this.ended = false;
    this.result = null;
    this.interval = null;
    this.events = [];
    this.purgeCharge = 0;
    this.purgeGoal = PURGE_GOAL;
    this.purging = false;

    this.wave = 0;
    this.waveActive = false;
    this.waveTimer = 0;
    this.intermission = 0;
    this.spawnQueue = [];
    this.spawnCursor = 0;
    this.waveTotalSpawns = 1;

    this.score = 0;
    this.kills = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.healPity = 0;
  }

  /* ───────────────────────────── Players ───────────────────────────── */

  freeSlot() {
    const taken = new Set([...this.players.values()].map((p) => p.slot));
    for (let i = 0; i < MAX_PLAYERS; i++) if (!taken.has(i)) return i;
    return 0;
  }

  createPlayer(member, slot) {
    const frameId = FRAMES[member.frame] ? member.frame : 'vanguard';
    const frame = FRAMES[frameId];
    const p = {
      id: member.id, name: String(member.name || 'PILOT').slice(0, 18), slot, frame: frameId,
      x: WORLD.w / 2, y: WORLD.h / 2, vx: 0, vy: 0, angle: 0, radius: 15,
      maxHp: 100, hp: 100, speed: 340, fireRate: 7.5, damage: 17, projSpeed: 1150,
      projectiles: 1, pierce: 0, critChance: 0.06, critMult: 2.2, bounce: 0,
      xpGain: 1, dashCd: 1.5, magnet: 135, adrenaline: 0, healBonus: 0, scoreMult: 1,
      novaCd: NOVA_CD, novaTimer: 0, novaDamage: NOVA_DAMAGE, novaRadius: NOVA_RADIUS,
      wardCd: WARD_CD, wardTimer: 0, wardTime: 0, wardDuration: WARD_TIME, regen: 0, nukeGain: 1,
      level: 1, xp: 0, xpNeed: xpNeeded(1), up: {},
      pendingLevelUps: 0, choosing: false, currentChoices: null,
      dashTimer: 0, dashTime: 0, dashX: 1, dashY: 0, invuln: 1.8, fireTimer: 0, recoil: 0,
      dead: false, downTimer: 0, knockX: 0, knockY: 0, kills: 0, overdrive: 0,
      input: { mx: 0, my: 0, aim: 0, fire: false, dash: false, nova: false, ward: false, nuke: false, lastAt: 0 },
    };
    frame.apply(p);
    p.hp = p.maxHp;
    return p;
  }

  placeInitial(p, slot) {
    const offsets = [
      { x: 0, y: -38 }, { x: 64, y: 28 }, { x: -64, y: 28 }, { x: 0, y: 98 },
    ];
    const o = offsets[slot] || offsets[0];
    p.x = WORLD.w / 2 + o.x;
    p.y = WORLD.h / 2 + o.y;
    p.angle = -Math.PI / 2;
  }

  addPlayer(member) {
    if (this.players.has(member.id)) return this.players.get(member.id);
    let slot = Number.isInteger(member.slot) ? member.slot : -1;
    if (slot < 0 || slot >= MAX_PLAYERS || [...this.players.values()].some((p) => p.slot === slot)) slot = this.freeSlot();
    const p = this.createPlayer(member, slot);

    if (this.started && this.players.size > 0) {
      // Late-join catch-up: match the squad's average level with automatic augments.
      const others = [...this.players.values()];
      const avg = Math.max(1, Math.round(others.reduce((s, q) => s + q.level, 0) / others.length));
      const targetLevel = clamp(avg, 1, 40);
      let guard = 0;
      while (p.level < targetLevel && guard < 80) {
        guard++;
        p.level += 1;
        const next = this.rollChoices(p, 1)[0] || 'overcharge';
        this.applyUpgrade(p, next);
      }
      p.hp = p.maxHp;
      p.xp = 0;
      p.xpNeed = xpNeeded(p.level);
      const alive = others.filter((q) => !q.dead);
      const anchor = alive.length ? alive[Math.floor(Math.random() * alive.length)] : { x: WORLD.w / 2, y: WORLD.h / 2 };
      const a = rand(0, TAU);
      p.x = clamp(anchor.x + Math.cos(a) * 76, 60, WORLD.w - 60);
      p.y = clamp(anchor.y + Math.sin(a) * 76, 60, WORLD.h - 60);
      p.angle = anchor.angle || 0;
      p.invuln = 2.6;
      this.events.push({ k: 'join', id: p.id, name: p.name, level: p.level });
    } else {
      this.placeInitial(p, slot);
    }
    this.players.set(p.id, p);
    return p;
  }

  removePlayer(pilotId) {
    const p = this.players.get(pilotId);
    if (!p) return;
    this.players.delete(pilotId);
    this.events.push({ k: 'leave', id: p.id, name: p.name });
    if (this.players.size === 0) {
      this.stop();
      return;
    }
    if (this.active) {
      const remaining = [...this.players.values()];
      if (remaining.every((q) => q.dead)) this.finish('wipe');
    }
  }

  setInput(pilotId, raw) {
    const p = this.players.get(pilotId);
    if (!p || p.dead || !raw || typeof raw !== 'object') return;
    const num = (v, fallback) => {
      const n = Number(v);
      return Number.isFinite(n) ? n : fallback;
    };
    let mx = clamp(num(raw.mx, 0), -1, 1);
    let my = clamp(num(raw.my, 0), -1, 1);
    const len = Math.hypot(mx, my);
    if (len > 1) { mx /= len; my /= len; }
    p.input.mx = mx;
    p.input.my = my;
    const a = num(raw.aim, p.input.aim);
    p.input.aim = Math.atan2(Math.sin(a), Math.cos(a));
    p.input.fire = !!raw.fire;
    if (raw.dash) p.input.dash = true;
    if (raw.nova) p.input.nova = true;
    if (raw.ward) p.input.ward = true;
    if (raw.nuke) p.input.nuke = true;
    p.input.lastAt = Date.now();
  }

  chooseUpgrade(pilotId, upgradeId) {
    const p = this.players.get(pilotId);
    if (!p || !p.choosing || !Array.isArray(p.currentChoices) || !p.currentChoices.includes(upgradeId)) return false;
    this.applyUpgrade(p, upgradeId);
    p.pendingLevelUps = Math.max(0, p.pendingLevelUps - 1);
    if (p.pendingLevelUps > 0) {
      this.sendLevelUp(p);
    } else {
      p.choosing = false;
      p.currentChoices = null;
      if (this.opts.sendLevelUpDone) this.opts.sendLevelUpDone(p.id);
    }
    return true;
  }

  rollChoices(p, count) {
    const pool = UPGRADE_IDS.filter((id) => {
      const def = UPGRADE_DEFS[id];
      if ((p.up[id] || 0) >= def.max) return false;
      return !def.requires || def.requires(p.up || {});
    });
    if (pool.length === 0) return ['overcharge'];
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = pool[i];
      pool[i] = pool[j];
      pool[j] = tmp;
    }
    return pool.slice(0, count);
  }

  applyUpgrade(p, id) {
    const def = UPGRADE_DEFS[id] || UPGRADE_DEFS.overcharge;
    def.apply(p);
    p.up[id] = (p.up[id] || 0) + 1;
  }

  sendLevelUp(p) {
    const choices = this.rollChoices(p, 3);
    p.currentChoices = choices;
    p.choosing = true;
    if (this.opts.sendLevelUp) {
      this.opts.sendLevelUp(p.id, {
        choices, level: p.level, queued: Math.max(0, p.pendingLevelUps - 1),
        stacks: Object.assign({}, p.up),
      });
    }
  }

  addXp(p, amount) {
    if (amount <= 0) return;
    p.xp += amount;
    let need = xpNeeded(p.level);
    while (p.xp >= need) {
      p.xp -= need;
      p.level += 1;
      p.pendingLevelUps += 1;
      need = xpNeeded(p.level);
    }
    p.xpNeed = need;
    if (p.pendingLevelUps > 0 && !p.choosing) this.sendLevelUp(p);
  }

  /* ───────────────────────────── Lifecycle ───────────────────────────── */

  start() {
    if (this.started) return;
    this.started = true;
    this.active = true;
    this.time = 0;
    this.tickCount = 0;
    this.beginWave(1);
    this.interval = setInterval(() => this.tick(), 1000 / TICK_HZ);
  }

  stop() {
    this.active = false;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    if (this.opts.onEmpty) this.opts.onEmpty();
  }

  finish(reason) {
    if (!this.active) return;
    this.active = false;
    this.ended = true;
    if (this.interval) {
      clearInterval(this.interval);
      this.interval = null;
    }
    this.result = {
      reason,
      code: this.room.code,
      wave: this.wave,
      score: this.score,
      kills: this.kills,
      elapsed: r1(this.time),
      members: [...this.players.values()].map((p) => ({
        id: p.id, name: p.name, slot: p.slot, frame: p.frame, level: p.level, kills: p.kills,
        upgrades: Object.values(p.up).reduce((a, b) => a + b, 0),
      })),
    };
    if (this.opts.onResult) this.opts.onResult(this.result);
  }

  tick() {
    if (!this.active) return;
    this.tickCount += 1;
    this.time += DT;

    if (this.combo > 0) {
      this.comboTimer -= DT;
      if (this.comboTimer <= 0) { this.combo = 0; this.comboTimer = 0; }
    }

    this.updatePlayers(DT);
    if (!this.active) return;
    this.updateWaves(DT);
    this.updateEnemies(DT);
    this.updateBoss(DT);
    this.updateBullets(DT);
    this.updateEnemyBullets(DT);
    this.updatePickups(DT);

    this.enemies = this.enemies.filter((e) => !e.dead);
    this.bullets = this.bullets.filter((b) => !b.dead);
    this.ebullets = this.ebullets.filter((b) => !b.dead);
    this.pickups = this.pickups.filter((p) => !p.dead);
    this.markers = this.markers.filter((m) => !m.done);
    if (this.boss && this.boss.dead) this.boss = null;

    if (!this.active) return;

    const list = [...this.players.values()];
    if (list.length > 0 && list.every((p) => p.dead)) {
      this.finish('wipe');
      return;
    }
    if (this.waveActive && this.spawnCursor >= this.spawnQueue.length && this.markers.length === 0 && this.enemies.length === 0 && !this.boss) {
      this.endWave();
    }
    if (this.tickCount % SNAP_EVERY === 0) this.emitSnapshot();
  }

  /* ───────────────────────────── Waves ───────────────────────────── */

  beginWave(n) {
    this.wave = n;
    this.waveActive = true;
    this.waveTimer = 0;
    this.spawnQueue = this.buildWave(n);
    this.spawnCursor = 0;
    this.waveTotalSpawns = Math.max(1, this.spawnQueue.length);
    const bossWave = n % 5 === 0;
    const bossType = bossWave ? BOSS_CYCLE[(Math.floor(n / 5) - 1) % BOSS_CYCLE.length] : null;
    this.events.push({ k: 'wave', n, boss: bossWave, bossType });
  }

  buildWave(wave) {
    const nPlayers = Math.max(1, this.players.size);
    const countScale = 1 + 0.55 * (nPlayers - 1);
    const entries = [];
    if (wave % 5 === 0) {
      const tier = wave / 5;
      const bossType = BOSS_CYCLE[(tier - 1) % BOSS_CYCLE.length];
      entries.push({ t: 2.0, type: bossType, elite: false });
      let adds = Math.round((3 + tier) * (1 + 0.25 * (nPlayers - 1)));
      if (tier >= 3) adds += 2;
      adds = Math.min(13, adds);
      for (let i = 0; i < adds; i++) {
        const addType = bossType === 'hive' ? (i % 2 === 0 ? 'mite' : 'grunt') : i % 3 === 2 ? 'spitter' : 'grunt';
        entries.push({ t: 5.6 + i * 1.75, type: addType, elite: false });
      }
      if (tier >= 2) entries.push({ t: 8.6, type: 'splitter', elite: false });
      if (tier >= 3) entries.push({ t: 12.0, type: 'brute', elite: false });
      if (tier >= 4) entries.push({ t: 15.0, type: 'spitter', elite: true });
      return entries;
    }

    const count = Math.min(56, Math.round((5 + wave * 1.65) * countScale));
    const interval = clamp(0.74 - wave * 0.024, 0.28, 0.74);
    let t = 1.3;
    for (let i = 0; i < count; i++) {
      const pool = [{ type: 'grunt', w: 10 }];
      if (wave >= 2) pool.push({ type: 'spitter', w: 2.2 + Math.min(3.5, wave * 0.12) });
      if (wave >= 3) pool.push({ type: 'splitter', w: 1.6 + Math.min(3, wave * 0.1) });
      if (wave >= 4) pool.push({ type: 'brute', w: 0.8 + Math.min(2.2, wave * 0.07) });
      if (wave >= 6) pool.push({ type: 'mite', w: 1.5 });
      const type = weightedPick(pool);
      const elite = wave >= 6 && Math.random() < Math.min(0.22, 0.03 + (wave - 6) * 0.015);
      entries.push({ t, type, elite });
      t += interval * rand(0.7, 1.3);
      if (i > 0 && i % 7 === 6) t += 0.8;
    }
    return entries;
  }

  updateWaves(dt) {
    if (!this.waveActive) {
      this.intermission -= dt;
      if (this.intermission <= 0) this.beginWave(this.wave + 1);
      return;
    }
    this.waveTimer += dt;
    while (this.spawnCursor < this.spawnQueue.length && this.spawnQueue[this.spawnCursor].t <= this.waveTimer) {
      const s = this.spawnQueue[this.spawnCursor++];
      const base = ENEMY_TYPES[s.type] || ENEMY_TYPES.grunt;
      const pos = this.findSpawnPos(base.radius, !!base.isBoss);
      const dur = base.isBoss ? 1.7 : 0.9;
      this.markers.push({ x: pos.x, y: pos.y, type: s.type, elite: !!s.elite, timer: dur, duration: dur, done: false });
    }
    for (const m of this.markers) {
      if (m.done) continue;
      m.timer -= dt;
      if (m.timer <= 0) {
        m.done = true;
        this.spawnEnemy(m.type, m.x, m.y, m.elite, { spawnFx: true });
      }
    }
  }

  endWave() {
    this.waveActive = false;
    const bonus = 40 + this.wave * 25;
    this.score += bonus;
    for (const p of this.players.values()) {
      if (p.dead) {
        const anchor = this.findAliveAnchor(p);
        const a = rand(0, TAU);
        p.x = clamp(anchor.x + Math.cos(a) * 56, 60, WORLD.w - 60);
        p.y = clamp(anchor.y + Math.sin(a) * 56, 60, WORLD.h - 60);
        p.hp = Math.round(p.maxHp * 0.65);
        p.dead = false;
        p.downTimer = 0;
        p.invuln = 2.0;
        p.knockX = 0; p.knockY = 0; p.vx = 0; p.vy = 0;
        this.events.push({ k: 'revive', id: p.id, x: p.x, y: p.y, wave: true });
      } else {
        const heal = Math.min(8, p.maxHp - p.hp);
        if (heal > 0.5) p.hp = Math.min(p.maxHp, p.hp + heal);
      }
    }
    this.intermission = 2.8;
    this.events.push({ k: 'clear', n: this.wave, bonus });
  }

  findAliveAnchor(excludeId) {
    const alive = [...this.players.values()].filter((q) => !q.dead && q.id !== excludeId);
    if (!alive.length) return { x: WORLD.w / 2, y: WORLD.h / 2 };
    return alive[Math.floor(Math.random() * alive.length)];
  }

  findSpawnPos(radius, isBoss) {
    const margin = radius + 56;
    const anchor = this.findAliveAnchor();
    for (let i = 0; i < 40; i++) {
      const a = rand(0, TAU);
      const d = isBoss ? rand(310, 450) : rand(350, 650);
      const x = clamp(anchor.x + Math.cos(a) * d, margin, WORLD.w - margin);
      const y = clamp(anchor.y + Math.sin(a) * d, margin, WORLD.h - margin);
      const realD = Math.hypot(x - anchor.x, y - anchor.y);
      if (realD > (isBoss ? 280 : 270) && (realD < 780 || i > 20)) return { x, y };
    }
    return {
      x: clamp(anchor.x + (Math.random() < 0.5 ? -1 : 1) * rand(360, 560), margin, WORLD.w - margin),
      y: clamp(anchor.y + (Math.random() < 0.5 ? -1 : 1) * rand(280, 480), margin, WORLD.h - margin),
    };
  }

  remainingCount() {
    const queued = Math.max(0, this.spawnQueue.length - this.spawnCursor);
    return queued + this.markers.filter((m) => !m.done).length + this.enemies.filter((e) => !e.dead).length + (this.boss && !this.boss.dead ? 1 : 0);
  }

  /* ───────────────────────────── Spawning ───────────────────────────── */

  spawnEnemy(type, x, y, elite = false, opts = {}) {
    const base = ENEMY_TYPES[type] || ENEMY_TYPES.grunt;
    const boss = !!base.isBoss;
    const nPlayers = Math.max(1, this.players.size);
    const wave = Math.max(1, this.wave);
    const tier = boss ? Math.max(1, Math.round(Math.max(5, wave) / 5)) : 0;
    const hpMulWave = boss ? 1 + (tier - 1) * 0.85 : 1 + (wave - 1) * 0.16 + Math.pow(wave / 8, 2.1) * 0.2;
    const dmgMul = Math.min(2.0, 1 + (wave - 1) * 0.028);
    const r = boss ? base.radius * (1 + (tier - 1) * 0.07) : base.radius * (elite ? 1.22 : 1);
    const teamHp = 1 + (nPlayers - 1) * (boss ? 0.62 : 0.5);
    const maxHp = boss
      ? base.hp * hpMulWave * BOSS_HP_SCALE * teamHp
      : base.hp * hpMulWave * (elite ? 2.1 : 1) * ENEMY_HP_SCALE * teamHp;
    const speedMul = boss ? 1 + (tier - 1) * 0.06 : 1 + Math.min(0.26, (wave - 1) * 0.012);
    const attackKinds = base.attackKinds || ['radial', 'fan'];

    const e = {
      id: this.idSeq++, type, x, y, r, hp: maxHp, maxHp,
      speed: base.speed * speedMul * (elite && !boss ? 0.92 : 1),
      damage: base.damage * dmgMul, bulletDamage: (base.bulletDamage || 0) * dmgMul,
      xp: base.xp * (elite ? 2.2 : 1) * (boss ? 1 + (tier - 1) * 0.5 : 1),
      score: base.score * (elite ? 2 : 1) * (boss ? Math.max(1, tier) : 1),
      color: base.color, elite: !!elite && !boss, boss, dead: false,
      age: 0, spawnAge: 0.4, angle: 0, wobble: rand(0, TAU), strafeDir: Math.random() < 0.5 ? -1 : 1,
      knockX: 0, knockY: 0, pushX: 0, pushY: 0,
      fireTimer: rand(0.8, 2.0), windup: 0, windupMax: 0.44,
      attackKinds, attackIndex: 0, nextKind: attackKinds[0], windupKind: attackKinds[0],
      attackTimer: 2.0, tier, phase: 1, enraged: false,
      bossKind: base.bossKind || null, bossTitle: base.bossTitle || '', bossName: base.name,
    };

    if (boss) {
      this.boss = e;
      e.spawnAge = 0.5;
    } else {
      this.enemies.push(e);
    }

    if (opts.spawnFx !== false) {
      this.events.push({
        k: 'spawn', x: r1(x), y: r1(y), c: e.elite ? '#ffd166' : base.color,
        r: r2(r), elite: e.elite, boss,
      });
    }
    return e;
  }

  /* ───────────────────────────── Player tick ───────────────────────────── */

  updatePlayers(dt) {
    const nowMs = Date.now();
    for (const p of this.players.values()) {
      if (p.dashTimer > 0) p.dashTimer = Math.max(0, p.dashTimer - dt);
      if (p.invuln > 0) p.invuln = Math.max(0, p.invuln - dt);
      if (p.fireTimer > 0) p.fireTimer = Math.max(0, p.fireTimer - dt);
      if (p.overdrive > 0) p.overdrive = Math.max(0, p.overdrive - dt);
      if (p.novaTimer > 0) p.novaTimer = Math.max(0, p.novaTimer - dt);
      if (p.wardTimer > 0) p.wardTimer = Math.max(0, p.wardTimer - dt);
      if (p.wardTime > 0) p.wardTime = Math.max(0, p.wardTime - dt);
      p.recoil *= Math.exp(-11 * dt);
      p.knockX *= Math.exp(-8.5 * dt);
      p.knockY *= Math.exp(-8.5 * dt);

      if (p.dead) {
        p.vx = 0; p.vy = 0;
        p.input.nova = false; p.input.ward = false; p.input.nuke = false; p.input.dash = false;
        p.downTimer -= dt;
        if (p.downTimer <= 0) {
          const alive = [...this.players.values()].filter((q) => q.id !== p.id && !q.dead);
          if (alive.length) {
            const anchor = alive[Math.floor(Math.random() * alive.length)];
            const a = rand(0, TAU);
            p.x = clamp(anchor.x + Math.cos(a) * 68, 60, WORLD.w - 60);
            p.y = clamp(anchor.y + Math.sin(a) * 68, 60, WORLD.h - 60);
            p.hp = Math.round(p.maxHp * 0.6);
            p.dead = false;
            p.downTimer = 0;
            p.invuln = 1.8;
            p.angle = anchor.angle || 0;
            p.knockX = 0; p.knockY = 0; p.vx = 0; p.vy = 0;
            this.events.push({ k: 'revive', id: p.id, x: p.x, y: p.y });
          }
        }
        continue;
      }

      const stale = nowMs - p.input.lastAt > 1200;
      const mx = stale ? 0 : p.input.mx;
      const my = stale ? 0 : p.input.my;
      const firing = !stale && p.input.fire;
      p.angle = p.input.aim;

      if (p.regen > 0 && p.hp < p.maxHp) p.hp = Math.min(p.maxHp, p.hp + p.regen * dt);

      if (p.input.dash) {
        p.input.dash = false;
        if (!stale && p.dashTimer <= 0 && p.dashTime <= 0) {
          let dx = mx, dy = my;
          if (!dx && !dy) { dx = Math.cos(p.angle); dy = Math.sin(p.angle); }
          const l = Math.hypot(dx, dy) || 1;
          p.dashX = dx / l; p.dashY = dy / l;
          p.dashTime = DASH_TIME;
          p.dashTimer = p.dashCd;
          p.invuln = Math.max(p.invuln, 0.26);
          this.events.push({ k: 'dash', id: p.id, x: r1(p.x), y: r1(p.y), a: r2(p.angle) });
        }
      }
      if (p.input.nova) {
        p.input.nova = false;
        if (!stale && p.novaTimer <= 0) this.castNova(p);
      }
      if (p.input.ward) {
        p.input.ward = false;
        if (!stale && p.wardTimer <= 0) this.castWard(p);
      }
      if (p.input.nuke) {
        p.input.nuke = false;
        if (!stale) this.activatePurge(p.id);
      }

      const lowHp = p.hp / p.maxHp <= 0.45;
      let speedMul = 1;
      if (p.overdrive > 0) speedMul *= 1.16;
      if (lowHp && p.adrenaline) speedMul *= 1 + p.adrenaline * 0.06;

      if (p.dashTime > 0) {
        p.dashTime -= dt;
        p.vx = p.dashX * DASH_SPEED;
        p.vy = p.dashY * DASH_SPEED;
        p.x += (p.vx + p.knockX) * dt;
        p.y += (p.vy + p.knockY) * dt;
        if (p.dashTime <= 0) { p.vx *= 0.32; p.vy *= 0.32; }
      } else {
        const tvx = mx * p.speed * speedMul;
        const tvy = my * p.speed * speedMul;
        const sway = 1 - Math.exp(-18 * dt);
        p.vx += (tvx - p.vx) * sway;
        p.vy += (tvy - p.vy) * sway;
        p.x += (p.vx + p.knockX) * dt;
        p.y += (p.vy + p.knockY) * dt;
      }

      const pad = 16 + p.radius;
      p.x = clamp(p.x, pad, WORLD.w - pad);
      p.y = clamp(p.y, pad, WORLD.h - pad);

      if (firing && p.fireTimer <= 0) this.shoot(p, lowHp);
    }
  }

  castNova(p) {
    p.novaTimer = p.novaCd;
    const radius = p.novaRadius;
    const dmg = p.novaDamage;
    this.events.push({ k: 'nova', id: p.id, x: r1(p.x), y: r1(p.y), r: Math.round(radius), c: SLOT_COLORS[p.slot] || '#4df5ff' });
    const hit = (e) => {
      if (!e || e.dead) return;
      const dx = e.x - p.x;
      const dy = e.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      if (d - e.r > radius) return;
      this.damageEnemy(e, dmg, false, dx / d, dy / d, p.id, e.x, e.y);
    };
    for (const e of [...this.enemies]) hit(e);
    if (this.boss && !this.boss.dead) hit(this.boss);
    let cleared = 0;
    for (const b of this.ebullets) {
      if (b.dead) continue;
      const dx = b.x - p.x;
      const dy = b.y - p.y;
      if (dx * dx + dy * dy <= radius * radius) { b.dead = true; cleared += 1; }
    }
    if (cleared > 0) this.events.push({ k: 'novaClear', x: r1(p.x), y: r1(p.y), n: cleared });
  }

  castWard(p) {
    p.wardTimer = p.wardCd;
    p.wardTime = p.wardDuration;
    this.events.push({ k: 'ward', id: p.id, x: r1(p.x), y: r1(p.y), t: r2(p.wardDuration) });
  }

  activatePurge(pilotId) {
    if (!this.active || !this.waveActive || this.purgeCharge < this.purgeGoal) return false;
    this.purgeCharge = 0;
    const caster = this.players.get(pilotId);
    this.events.push({
      k: 'nuke', id: pilotId || null,
      x: r1(caster ? caster.x : WORLD.w / 2), y: r1(caster ? caster.y : WORLD.h / 2),
    });
    this.purging = true;
    this.spawnQueue = [];
    this.spawnCursor = 0;
    this.markers.length = 0;
    const targets = [...this.enemies];
    if (this.boss && !this.boss.dead) targets.push(this.boss);
    for (const e of targets) if (!e.dead) this.killEnemy(e, pilotId);
    this.enemies = [];
    this.ebullets.length = 0;
    this.purging = false;
    if (this.waveActive) {
      this.endWave();
      this.intermission = Math.min(this.intermission, 1.25);
    }
    return true;
  }

  shoot(p, lowHp) {
    let rate = p.fireRate;
    if (p.overdrive > 0) rate *= 1.4;
    if (lowHp && p.adrenaline) rate *= 1 + p.adrenaline * 0.14;
    p.fireTimer = 1 / Math.min(34, rate);

    const n = p.projectiles;
    const spacing = 0.085;
    for (let i = 0; i < n; i++) {
      const offset = (i - (n - 1) / 2) * spacing;
      const a = p.angle + offset + rand(-0.018, 0.018);
      const crit = Math.random() < p.critChance;
      const sp = p.projSpeed * rand(0.965, 1.035);
      const c = Math.cos(a);
      const s = Math.sin(a);
      this.bullets.push({
        id: this.idSeq++, o: p.id, x: p.x + c * (p.radius + 8), y: p.y + s * (p.radius + 8),
        vx: c * sp, vy: s * sp,
        damage: p.damage * (crit ? p.critMult : 1), crit,
        r: crit ? 4.8 : 4.1, life: 1.08, pierce: p.pierce, bounce: p.bounce,
        hit: [], color: crit ? '#ffd166' : SLOT_COLORS[p.slot] || '#4df5ff', dead: false,
      });
    }
    p.recoil = Math.min(5.5, p.recoil + 1.9);
  }

  /* ───────────────────────────── Enemy AI ───────────────────────────── */

  nearestAlivePlayer(x, y) {
    let best = null;
    let bd = Infinity;
    for (const p of this.players.values()) {
      if (p.dead) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const d2 = dx * dx + dy * dy;
      if (d2 < bd) { bd = d2; best = p; }
    }
    if (!best) return null;
    return { p: best, d: Math.sqrt(bd) };
  }

  separateEnemies() {
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) { es[i].pushX = 0; es[i].pushY = 0; }
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (a.dead) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (b.dead) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r;
        if (Math.abs(dx) > min || Math.abs(dy) > min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let nx = 1, ny = 0, overlap = min;
        if (d2 > 0) {
          const d = Math.sqrt(d2);
          nx = dx / d; ny = dy / d; overlap = min - d;
        }
        a.pushX -= nx * overlap; a.pushY -= ny * overlap;
        b.pushX += nx * overlap; b.pushY += ny * overlap;
      }
    }
  }

  updateEnemies(dt) {
    this.separateEnemies();
    const es = this.enemies;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (e.dead) continue;
      e.age += dt;
      if (e.spawnAge < 1) e.spawnAge = Math.min(1, e.spawnAge + dt * 4.8);
      e.knockX *= Math.exp(-8 * dt);
      e.knockY *= Math.exp(-8 * dt);

      const tgt = this.nearestAlivePlayer(e.x, e.y);
      if (!tgt) { e.pushX = 0; e.pushY = 0; continue; }
      const target = tgt.p;
      const dx = target.x - e.x;
      const dy = target.y - e.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;
      let mvx = 0;
      let mvy = 0;

      if (e.type === 'spitter') {
        const def = ENEMY_TYPES.spitter;
        let radial = 0;
        if (dist > def.range + 55) radial = 1;
        else if (dist < def.range - 100) radial = -1;
        if (radial !== 0) {
          mvx = nx * radial; mvy = ny * radial;
        } else {
          mvx = -ny * e.strafeDir; mvy = nx * e.strafeDir;
        }
        const edge = 130;
        if (e.x < edge) mvx += (edge - e.x) / edge;
        if (e.x > WORLD.w - edge) mvx -= (e.x - (WORLD.w - edge)) / edge;
        if (e.y < edge) mvy += (edge - e.y) / edge;
        if (e.y > WORLD.h - edge) mvy -= (e.y - (WORLD.h - edge)) / edge;
        const ml = Math.hypot(mvx, mvy) || 1;
        mvx /= ml; mvy /= ml;
        e.angle = Math.atan2(dy, dx);

        if (e.windup > 0) {
          e.windup -= dt;
          if (e.windup <= 0) {
            e.windup = 0;
            this.fireSpitter(e, target);
          }
        } else {
          e.fireTimer -= dt;
          if (e.fireTimer <= 0 && dist < 680) {
            e.windup = 0.44;
            e.windupMax = 0.44;
            e.fireTimer = def.fireEvery * rand(0.82, 1.15) * Math.max(0.58, 1 - this.wave * 0.016);
          }
        }
        const ms = e.speed * (e.windup > 0 ? 0.35 : 1) * (e.spawnAge < 1 ? 0.35 + e.spawnAge * 0.65 : 1);
        e.x += (mvx * ms + e.knockX + clamp(e.pushX, -30, 30) * 6) * dt;
        e.y += (mvy * ms + e.knockY + clamp(e.pushY, -30, 30) * 6) * dt;
      } else {
        let wob = 0;
        if (e.type === 'grunt') wob = Math.sin(e.age * 3.6 + e.wobble) * 0.16;
        else if (e.type === 'mite') wob = Math.sin(e.age * 8 + e.wobble) * 0.34;
        else if (e.type === 'splitter') wob = Math.sin(e.age * 3.1 + e.wobble) * 0.12;
        mvx = nx - ny * wob;
        mvy = ny + nx * wob;
        const ml = Math.hypot(mvx, mvy) || 1;
        mvx /= ml; mvy /= ml;
        e.angle = Math.atan2(mvy, mvx);
        const ms = e.speed * (e.spawnAge < 1 ? 0.35 + e.spawnAge * 0.65 : 1);
        e.x += (mvx * ms + e.knockX + clamp(e.pushX, -30, 30) * 6) * dt;
        e.y += (mvy * ms + e.knockY + clamp(e.pushY, -30, 30) * 6) * dt;
      }

      const wallPad = e.r + 18;
      e.x = clamp(e.x, wallPad, WORLD.w - wallPad);
      e.y = clamp(e.y, wallPad, WORLD.h - wallPad);

      // Contact damage against every living pilot.
      const touch = e.r + 12.3;
      for (const p of this.players.values()) {
        if (p.dead) continue;
        const pdx = p.x - e.x;
        const pdy = p.y - e.y;
        const pd = Math.hypot(pdx, pdy) || 1;
        if (pd < touch) {
          const ux = pdx / pd;
          const uy = pdy / pd;
          const overlap = Math.min(12, touch - pd);
          e.knockX -= ux * overlap * 26;
          e.knockY -= uy * overlap * 26;
          this.hurtPlayer(p, e.damage, e.x, e.y);
        }
      }
    }
  }

  fireSpitter(e, target) {
    const speed = (ENEMY_TYPES.spitter.bulletSpeed + Math.min(130, this.wave * 7)) * (e.elite ? 1.12 : 1);
    const baseAng = target ? Math.atan2(target.y - e.y, target.x - e.x) : e.angle;
    const angles = e.elite ? [-0.16, 0, 0.16] : [0];
    const muzzle = e.r + 12;
    for (const off of angles) {
      const a = baseAng + off;
      this.ebullets.push({
        x: e.x + Math.cos(a) * muzzle, y: e.y + Math.sin(a) * muzzle,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r: 5.5,
        damage: e.bulletDamage, color: e.elite ? '#ffd166' : '#ffb020', life: 6.5, dead: false,
      });
    }
  }

  /* ───────────────────────────── Boss AI ───────────────────────────── */

  updateBoss(dt) {
    const e = this.boss;
    if (!e || e.dead) return;
    e.age += dt;
    if (e.spawnAge < 1) e.spawnAge = Math.min(1, e.spawnAge + dt * 4.8);
    const tgt = this.nearestAlivePlayer(e.x, e.y);
    if (!tgt) return;
    const target = tgt.p;
    const dx = target.x - e.x;
    const dy = target.y - e.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;
    e.angle = Math.atan2(dy, dx);

    let mvx = 0;
    let mvy = 0;
    if (dist > 250) {
      mvx = nx; mvy = ny;
    } else if (dist < 170) {
      mvx = -nx; mvy = -ny;
    } else {
      mvx = -ny * e.strafeDir * 0.7;
      mvy = nx * e.strafeDir * 0.7;
    }
    if (Math.random() < 0.12 * dt) e.strafeDir *= -1;
    const edge = 190;
    if (e.x < edge) mvx += (edge - e.x) / edge;
    if (e.x > WORLD.w - edge) mvx -= (e.x - (WORLD.w - edge)) / edge;
    if (e.y < edge) mvy += (edge - e.y) / edge;
    if (e.y > WORLD.h - edge) mvy -= (e.y - (WORLD.h - edge)) / edge;
    const ml = Math.hypot(mvx, mvy) || 1;
    mvx /= ml; mvy /= ml;

    if (e.windup > 0) {
      e.windup -= dt;
      if (e.windup <= 0) {
        e.windup = 0;
        this.bossAttack(e, e.windupKind, target);
        e.attackIndex = (e.attackIndex + 1) % e.attackKinds.length;
        e.nextKind = e.attackKinds[e.attackIndex];
        e.attackTimer = (e.enraged ? 0.82 : 1.25) + (e.windupKind === 'slam' ? 0.25 : 0);
      }
    } else {
      e.attackTimer -= dt;
      if (e.attackTimer <= 0) {
        e.windupKind = e.nextKind;
        e.windup = BOSS_WINDUP[e.windupKind] || 0.62;
        e.windupMax = e.windup;
      }
    }

    const enragedMul = e.enraged ? 1.3 : 1;
    const speedMul = e.windup > 0 ? 0.22 : 1;
    e.x += mvx * e.speed * enragedMul * speedMul * dt;
    e.y += mvy * e.speed * enragedMul * speedMul * dt;
    e.x = clamp(e.x, 150, WORLD.w - 150);
    e.y = clamp(e.y, 150, WORLD.h - 150);

    for (const p of this.players.values()) {
      if (p.dead) continue;
      const pdx = p.x - e.x;
      const pdy = p.y - e.y;
      const pd = Math.hypot(pdx, pdy) || 1;
      if (pd < e.r + 12.3) this.hurtPlayer(p, e.damage, e.x, e.y);
    }
  }

  bossAttack(e, kind, target) {
    const tier = e.tier || 1;
    const add = (x, y, a, speed, r, color) => {
      this.ebullets.push({
        x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, r, color,
        damage: e.bulletDamage, life: 6.5, dead: false,
      });
    };
    const kindColor = e.bossKind === 'colossus' ? '#ff8a3d' : e.bossKind === 'hive' ? '#ff3ec8' : '#ff4d6d';

    if (kind === 'radial') {
      const count = 12 + Math.min(10, tier * 2) + (e.enraged ? 2 : 0);
      const speed = 200 + Math.min(90, tier * 12);
      const off = rand(0, TAU);
      for (let i = 0; i < count; i++) {
        const a = off + (i * TAU) / count;
        add(e.x + Math.cos(a) * e.r * 0.72, e.y + Math.sin(a) * e.r * 0.72, a, speed, 6.5, kindColor);
      }
    } else if (kind === 'fan') {
      const count = e.enraged ? 7 : 5;
      const spread = 0.15;
      const speed = 300 + Math.min(90, tier * 14);
      const sx = e.x + Math.cos(e.angle) * e.r * 0.8;
      const sy = e.y + Math.sin(e.angle) * e.r * 0.8;
      for (let i = 0; i < count; i++) {
        add(sx, sy, e.angle + (i - (count - 1) / 2) * spread, speed, 6, '#ff8a45');
      }
    } else if (kind === 'slam') {
      const ring = 12 + Math.min(6, tier * 2);
      const speed = 165 + Math.min(50, tier * 8);
      const off = rand(0, TAU);
      for (let i = 0; i < ring; i++) {
        const a = off + (i * TAU) / ring;
        add(e.x + Math.cos(a) * e.r * 0.6, e.y + Math.sin(a) * e.r * 0.6, a, speed, 8, '#ff8a3d');
      }
      if (target) {
        const aim = Math.atan2(target.y - e.y, target.x - e.x);
        for (let i = 0; i < 5; i++) {
          add(e.x, e.y, aim + (i - 2) * 0.12, 305, 6, '#ffb03d');
        }
      }
    } else if (kind === 'spiral') {
      const arms = 6 + Math.min(4, tier);
      const rings = e.enraged ? 3 : 2;
      for (let ring = 0; ring < rings; ring++) {
        const speed = 165 + ring * 38;
        const off = rand(0, TAU) + ring * 0.32;
        for (let i = 0; i < arms; i++) {
          const a = off + (i * TAU) / arms;
          add(e.x + Math.cos(a) * e.r * 0.66, e.y + Math.sin(a) * e.r * 0.66, a, speed, 5.8, ring % 2 ? '#ff3ec8' : '#8cff6b');
        }
      }
    }
    this.events.push({ k: 'bossShoot', x: r1(e.x), y: r1(e.y), kind });
  }

  bossSummon(e, types) {
    const n = types.length;
    const baseA = rand(0, TAU);
    for (let i = 0; i < n; i++) {
      const a = baseA + (i / n) * TAU;
      const rr = e.r + 90 + rand(0, 34);
      const x = clamp(e.x + Math.cos(a) * rr, 70, WORLD.w - 70);
      const y = clamp(e.y + Math.sin(a) * rr, 70, WORLD.h - 70);
      const add = this.spawnEnemy(types[i], x, y, false, { spawnFx: true });
      if (add) {
        add.knockX = Math.cos(a) * 240;
        add.knockY = Math.sin(a) * 240;
      }
    }
  }

  bossPhase(e, phase) {
    e.phase = phase;
    let adds;
    if (phase === 2) {
      adds = e.tier >= 2 ? ['grunt', 'grunt', 'spitter'] : ['grunt', 'grunt', 'grunt'];
    } else {
      e.enraged = true;
      adds = e.tier >= 2 ? ['spitter', 'spitter', 'grunt', 'grunt'] : ['spitter', 'grunt', 'grunt'];
    }
    if (this.players.size >= 3) adds = adds.concat(['mite', 'mite']);
    this.bossSummon(e, adds);
    this.events.push({ k: 'bossPhase', x: r1(e.x), y: r1(e.y), r: r2(e.r), phase });
  }

  /* ───────────────────────────── Combat ───────────────────────────── */

  damageEnemy(e, amount, crit, dirx, diry, ownerId, hitX, hitY) {
    if (e.dead) return;
    e.hp -= amount;
    if (!e.boss) {
      const kf = e.type === 'brute' ? 30 : e.type === 'splitter' ? 65 : e.elite ? 65 : 115;
      e.knockX += (dirx || 0) * kf;
      e.knockY += (diry || 0) * kf;
    }
    if (e.hp <= 0) {
      this.killEnemy(e, ownerId);
      return;
    }
    if (e.boss) {
      const frac = e.hp / e.maxHp;
      if (e.phase === 1 && frac <= 0.66) this.bossPhase(e, 2);
      else if (e.phase === 2 && frac <= 0.33) this.bossPhase(e, 3);
    }
  }

  killEnemy(e, ownerId) {
    if (e.dead) return;
    e.dead = true;
    this.kills += 1;
    this.combo += 1;
    this.comboTimer = 3.2;
    const mult = 1 + Math.min(this.combo, 20) * 0.05;
    const killer = this.players.get(ownerId);
    const gained = Math.round(e.score * mult * (killer ? killer.scoreMult || 1 : 1));
    this.score += gained;
    if (killer) killer.kills += 1;
    this.purgeCharge = Math.min(this.purgeGoal, this.purgeCharge + (killer ? (killer.nukeGain || 1) : 1));

    this.events.push({
      k: 'kill', x: r1(e.x), y: r1(e.y), r: r2(e.r), c: e.color, boss: !!e.boss,
      elite: !!e.elite, s: gained,
    });

    // Shared XP — tuned down for bigger squads so level-ups stay earned.
    const squadScale = 1 / (1 + 0.5 * Math.max(0, this.players.size - 1));
    for (const p of this.players.values()) {
      this.addXp(p, e.xp * p.xpGain * squadScale);
    }

    // Heal drops.
    if (e.boss) {
      this.spawnHeal(e.x, e.y);
      this.spawnHeal(e.x, e.y);
    } else {
      const bonusChance = killer ? killer.healBonus || 0 : 0;
      const chance = e.type === 'brute' ? 0.3 : e.elite ? 0.22 : 0.045 + bonusChance;
      this.healPity += chance;
      if (this.healPity >= 1) {
        this.healPity -= 1;
        this.spawnHeal(e.x, e.y);
      }
    }

    if (e.type === 'splitter' && !e.boss && !this.purging) {
      const n = e.elite ? 4 : 3;
      const baseA = rand(0, TAU);
      for (let k = 0; k < n; k++) {
        const a = baseA + (k * TAU) / n;
        const mx = clamp(e.x + Math.cos(a) * 36, 66, WORLD.w - 66);
        const my = clamp(e.y + Math.sin(a) * 36, 66, WORLD.h - 66);
        const m = this.spawnEnemy('mite', mx, my, false, { spawnFx: false });
        if (m) {
          m.knockX = Math.cos(a) * 290;
          m.knockY = Math.sin(a) * 290;
          m.spawnAge = 0.35;
        }
      }
    }

    if (e.boss) {
      this.boss = null;
      this.ebullets.length = 0;
    }
  }

  spawnHeal(x, y) {
    if (this.pickups.length >= 24) return;
    const a = rand(0, TAU);
    this.pickups.push({
      id: this.idSeq++, x: clamp(x + Math.cos(a) * 10, 34, WORLD.w - 34), y: clamp(y + Math.sin(a) * 10, 34, WORLD.h - 34),
      dead: false,
    });
  }

  hurtPlayer(p, amount, sx, sy) {
    if (p.dead || p.invuln > 0 || p.dashTime > 0) return;
    if (p.wardTime > 0) {
      if (!p.wardBlockAt || this.time - p.wardBlockAt > 0.16) {
        p.wardBlockAt = this.time;
        this.events.push({ k: 'block', id: p.id, x: r1(p.x), y: r1(p.y) });
      }
      return;
    }
    p.hp -= amount;
    p.invuln = 0.85;
    const a = Math.atan2(p.y - sy, p.x - sx);
    p.knockX += Math.cos(a) * 430;
    p.knockY += Math.sin(a) * 430;
    if (p.hp <= 0) {
      p.hp = 0;
      p.dead = true;
      p.downTimer = 6;
      p.vx = 0; p.vy = 0; p.dashTime = 0;
      p.knockX = 0; p.knockY = 0;
      p.wardTime = 0;
      p.input.fire = false;
      p.input.dash = false;
      p.input.nova = false;
      p.input.ward = false;
      p.input.nuke = false;
      this.events.push({ k: 'down', id: p.id, x: r1(p.x), y: r1(p.y) });
    } else {
      this.events.push({
        k: 'hurt', id: p.id, x: r1(p.x), y: r1(p.y), amt: Math.max(1, Math.round(amount)),
        sx: r1(sx), sy: r1(sy),
      });
    }
  }

  updateBullets(dt) {
    const bs = this.bullets;
    for (let bi = 0; bi < bs.length; bi++) {
      const b = bs[bi];
      if (b.dead) continue;
      const oldX = b.x;
      const oldY = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) { b.dead = true; continue; }

      const wall = 6;
      if (b.x < wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.x = wall; b.vx = Math.abs(b.vx); }
        else { b.dead = true; continue; }
      } else if (b.x > WORLD.w - wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.x = WORLD.w - wall; b.vx = -Math.abs(b.vx); }
        else { b.dead = true; continue; }
      }
      if (b.y < wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.y = wall; b.vy = Math.abs(b.vy); }
        else { b.dead = true; continue; }
      } else if (b.y > WORLD.h - wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.y = WORLD.h - wall; b.vy = -Math.abs(b.vy); }
        else { b.dead = true; continue; }
      }

      const sp = Math.hypot(b.vx, b.vy) || 1;
      const nx = b.vx / sp;
      const ny = b.vy / sp;

      const enemyCount = this.enemies.length;
      for (let ei = 0; ei < enemyCount; ei++) {
        const e = this.enemies[ei];
        if (e.dead) continue;
        const rr = e.r + b.r;
        if (segDist2(e.x, e.y, oldX, oldY, b.x, b.y) > rr * rr) continue;
        if (b.hit.includes(e.id)) continue;
        b.hit.push(e.id);
        this.damageEnemy(e, b.damage, b.crit, nx, ny, b.o, b.x, b.y);
        if (b.pierce > 0) { b.pierce -= 1; b.damage *= 0.82; }
        else { b.dead = true; break; }
      }
      if (b.dead) continue;

      const boss = this.boss;
      if (boss && !boss.dead) {
        const rr = boss.r + b.r;
        if (segDist2(boss.x, boss.y, oldX, oldY, b.x, b.y) <= rr * rr && !b.hit.includes(boss.id)) {
          b.hit.push(boss.id);
          this.damageEnemy(boss, b.damage, b.crit, nx, ny, b.o, b.x, b.y);
          if (b.pierce > 0) { b.pierce -= 1; b.damage *= 0.82; }
          else b.dead = true;
        }
      }
    }
  }

  updateEnemyBullets(dt) {
    const arr = this.ebullets;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (b.dead) continue;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < 4 || b.x > WORLD.w - 4 || b.y < 4 || b.y > WORLD.h - 4) {
        b.dead = true;
        continue;
      }
      for (const p of this.players.values()) {
        if (p.dead || p.invuln > 0 || p.dashTime > 0) continue;
        const dx = p.x - b.x;
        const dy = p.y - b.y;
        const rr = b.r + p.radius * 0.75;
        if (dx * dx + dy * dy < rr * rr) {
          b.dead = true;
          this.hurtPlayer(p, b.damage, b.x - b.vx * 0.12, b.y - b.vy * 0.12);
          break;
        }
      }
    }
  }

  updatePickups(dt) {
    for (const pk of this.pickups) {
      if (pk.dead) continue;
      for (const p of this.players.values()) {
        if (p.dead) continue;
        if (p.hp >= p.maxHp - 0.5) continue;
        const rr = p.radius + 17;
        const dx = p.x - pk.x;
        const dy = p.y - pk.y;
        if (dx * dx + dy * dy < rr * rr) {
          const before = p.hp;
          p.hp = Math.min(p.maxHp, p.hp + HEAL_AMOUNT);
          const gained = Math.max(1, Math.round(p.hp - before));
          pk.dead = true;
          this.events.push({ k: 'heal', id: p.id, amount: gained });
          break;
        }
      }
    }
  }

  /* ───────────────────────────── Snapshot ───────────────────────────── */

  serializeBoss() {
    const e = this.boss;
    if (!e || e.dead) return null;
    return {
      id: e.id, type: e.type, x: r1(e.x), y: r1(e.y), angle: r2(e.angle), r: r2(e.r),
      hp: Math.max(0, r1(e.hp)), maxHp: Math.round(e.maxHp), tier: e.tier, phase: e.phase,
      enraged: e.enraged, windup: r2(Math.max(0, e.windup)), windupMax: r2(e.windupMax),
      windupKind: e.windupKind, age: r2(e.age),
    };
  }

  serializePlayer(p) {
    return {
      id: p.id, name: p.name, slot: p.slot, frame: p.frame,
      x: r1(p.x), y: r1(p.y), angle: r2(p.angle), vx: r1(p.vx), vy: r1(p.vy),
      hp: Math.max(0, r1(p.hp)), maxHp: Math.round(p.maxHp), level: p.level, xp: r1(p.xp),
      xpNeed: p.xpNeed, dead: p.dead, downTimer: r2(Math.max(0, p.downTimer)),
      dashTimer: r2(p.dashTimer), dashCd: r2(p.dashCd), dashTime: r3(p.dashTime),
      invuln: r2(p.invuln), kills: p.kills,
      novaTimer: r2(p.novaTimer), novaCd: r2(p.novaCd),
      wardTimer: r2(p.wardTimer), wardCd: r2(p.wardCd), wardTime: r2(p.wardTime), wardDuration: r2(p.wardDuration),
      regen: r2(p.regen || 0), nukeGain: r2(p.nukeGain || 1), up: Object.assign({}, p.up),
    };
  }

  emitSnapshot() {
    if (!this.active) return;
    const now = Date.now();
    const snap = {
      t: 'snap', r: this.room.code, tick: this.tickCount, serverNow: now,
      time: r2(this.time), elapsed: r2(this.time),
      wave: this.wave, waveActive: this.waveActive, intermission: r2(Math.max(0, this.intermission)),
      remaining: this.remainingCount(), waveTotal: this.waveTotalSpawns,
      score: this.score, kills: this.kills, combo: this.combo, comboTimer: r2(Math.max(0, this.comboTimer)),
      purgeCharge: r1(this.purgeCharge), purgeGoal: this.purgeGoal, purgeReady: this.purgeCharge >= this.purgeGoal,
      boss: this.serializeBoss(),
      players: [...this.players.values()].map((p) => this.serializePlayer(p)),
      enemies: this.enemies.filter((e) => !e.dead).map((e) => ({
        id: e.id, type: e.type, x: r1(e.x), y: r1(e.y), angle: r2(e.angle), r: r2(e.r),
        hp: Math.max(0, r1(e.hp)), maxHp: Math.round(e.maxHp), elite: e.elite,
        windup: r2(Math.max(0, e.windup)), windupMax: r2(e.windupMax), age: r2(e.age),
      })),
      markers: this.markers.filter((m) => !m.done).map((m) => ({
        x: r1(m.x), y: r1(m.y), type: m.type, elite: m.elite, timer: r2(m.timer), duration: m.duration,
      })),
      pickups: this.pickups.filter((p) => !p.dead).map((p) => ({ id: p.id, x: r1(p.x), y: r1(p.y) })),
      bullets: this.bullets.filter((b) => !b.dead).map((b) => ({
        id: b.id, o: b.o, x: r1(b.x), y: r1(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy),
        crit: b.crit, color: b.color,
      })),
      ebullets: this.ebullets.filter((b) => !b.dead).map((b) => ({
        x: r1(b.x), y: r1(b.y), vx: Math.round(b.vx), vy: Math.round(b.vy), r: b.r, color: b.color,
      })),
      events: this.events,
    };
    this.events = [];
    if (this.opts.onSnapshot) this.opts.onSnapshot(snap);
  }
}

function r3(v) {
  return Math.round(v * 1000) / 1000;
}

const COOP_SIM_API = {
  CoopSim,
  WORLD,
  MAX_PLAYERS,
  ENEMY_TYPES,
  UPGRADE_DEFS,
  SLOT_COLORS,
  ENEMY_HP_SCALE,
  BOSS_HP_SCALE,
  PURGE_GOAL,
  NOVA_CD,
  NOVA_DAMAGE,
  NOVA_RADIUS,
  WARD_CD,
  WARD_TIME,
  xpNeeded,
};

// Shared by Node tests and the browser host (window.NeonCoopSim).
if (typeof module !== 'undefined' && module.exports) module.exports = COOP_SIM_API;
if (typeof window !== 'undefined') window.NeonCoopSim = COOP_SIM_API;
