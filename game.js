/* ═══════════════════════════════════════════════════════════════════════════
   NEON PURGE: a 2D top-down arena shooter
   Pure Canvas 2D + Web Audio. No build step, no dependencies.
   ═══════════════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  /* ───────────────────────────── Constants & helpers ───────────────────────────── */

  const TAU = Math.PI * 2;
  const WORLD = { w: 2800, h: 1900 };
  const CAMERA_MARGIN = 54;
  const DASH_SPEED = 1720;
  const DASH_TIME = 0.14;
  const HEAL_AMOUNT = 28;
  const PURGE_GOAL = 350; // kills/charge needed to arm the Purge Warhead
  const NOVA_CD = 8;
  const NOVA_DAMAGE = 70;
  const NOVA_RADIUS = 250;
  const WARD_CD = 14;
  const WARD_TIME = 4.5;
  // Difficulty pass: sturdier enemies and a slower level-up curve (also mirrored in coop-sim.js).
  const ENEMY_HP_SCALE = 1.7;
  const BOSS_HP_SCALE = 1.45;
  const COOP_SLOT_COLORS = ['#3df5ff', '#ffc83d', '#c29bff', '#9cff7a', '#ff8a7a', '#ff6bd6', '#7aa7ff', '#ffe066', '#5ff2c8'];
  const COOP_INPUT_INTERVAL = 1 / 20;
  const COOP_INTERP_DELAY = 140;
  const STORAGE_BEST = 'neonpurge.best.v2';
  const STORAGE_MUTE = 'neonpurge.muted.v1';
  const STORAGE_SETTINGS = 'neonpurge.settings.v1';
  const STORAGE_DAILY = 'neonpurge.daily.v1';
  const STORAGE_CAMPAIGN = 'neonpurge.campaign.v1';
  const DEFAULT_SETTINGS = {
    input: 'auto', difficulty: 'pilot', assist: 'auto', leftHanded: false, stickSize: 'md',
    shake: 'full', damageNumbers: true, volume: 80, frame: 'vanguard',
  };
  const STICK_SIZES = { sm: 0.84, md: 1, lg: 1.18 };

  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a));
  const pick = (arr) => arr[(Math.random() * arr.length) | 0];
  const mod = (n, m) => ((n % m) + m) % m;
  const pad = (n, len = 2) => String(n).padStart(len, '0');
  const formatTime = (sec) => {
    const s = Math.max(0, Math.floor(sec));
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  };
  const padScore = (n) => String(Math.max(0, Math.floor(n))).padStart(7, '0');
  const formatScore = (n) => Math.max(0, Math.floor(n)).toLocaleString('en-US');
  const xpNeeded = (level) => Math.floor(30 + (level - 1) * 20 + Math.pow(level - 1, 1.55) * 2.8);
  const easeOutBack = (x) => {
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
  };
  const stripTags = (html) => html.replace(/<[^>]*>/g, '');
  const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];
  const roman = (n) => ROMAN[Math.max(0, Math.min(ROMAN.length - 1, Math.floor(n) - 1))] || String(n);

  const rgbCache = new Map();
  function hexToRgb(hex) {
    let v = rgbCache.get(hex);
    if (!v) {
      let h = hex.replace('#', '');
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      const num = parseInt(h, 16);
      v = [(num >> 16) & 255, (num >> 8) & 255, num & 255];
      rgbCache.set(hex, v);
    }
    return v;
  }
  function hexA(hex, alpha) {
    const c = hexToRgb(hex);
    return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
  }
  // Deterministic hash for planet surface details, weather and decals (no per-frame allocations).
  function hash01(n) {
    const x = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return x - Math.floor(x);
  }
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
  function shuffle(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = (Math.random() * (i + 1)) | 0;
      const t = arr[i];
      arr[i] = arr[j];
      arr[j] = t;
    }
    return arr;
  }

  /* ───────────────────────────── Storage ───────────────────────────── */

  function loadBest() {
    try {
      const v = parseInt(localStorage.getItem(STORAGE_BEST) || '0', 10);
      return Number.isFinite(v) && v > 0 ? v : 0;
    } catch (err) {
      return 0;
    }
  }
  function saveBest(v) {
    try {
      localStorage.setItem(STORAGE_BEST, String(Math.floor(v)));
    } catch (err) {
      /* storage unavailable, no problem */
    }
  }
  function loadMuted() {
    try {
      return localStorage.getItem(STORAGE_MUTE) === '1';
    } catch (err) {
      return false;
    }
  }
  function saveMuted(v) {
    try {
      localStorage.setItem(STORAGE_MUTE, v ? '1' : '0');
    } catch (err) {
      /* ignore */
    }
  }
  function loadSettings() {
    const out = { ...DEFAULT_SETTINGS };
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_SETTINGS) || '{}');
      if (raw && typeof raw === 'object') {
        if (['auto', 'touch', 'desktop'].includes(raw.input)) out.input = raw.input;
        if (['recruit', 'pilot', 'nightmare'].includes(raw.difficulty)) out.difficulty = raw.difficulty;
        if (['auto', 'always', 'off'].includes(raw.assist)) out.assist = raw.assist;
        if (typeof raw.leftHanded === 'boolean') out.leftHanded = raw.leftHanded;
        if (['sm', 'md', 'lg'].includes(raw.stickSize)) out.stickSize = raw.stickSize;
        if (['full', 'low', 'off'].includes(raw.shake)) out.shake = raw.shake;
        if (typeof raw.damageNumbers === 'boolean') out.damageNumbers = raw.damageNumbers;
        if (Number.isFinite(raw.volume)) out.volume = clamp(Math.round(raw.volume), 0, 100);
        if (['vanguard', 'striker', 'bulwark'].includes(raw.frame)) out.frame = raw.frame;
      }
    } catch (err) { /* defaults */ }
    return out;
  }
  function saveSettings() {
    try {
      localStorage.setItem(STORAGE_SETTINGS, JSON.stringify(settings));
    } catch (err) { /* ignore */ }
  }
  function todayKey() {
    const d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  }
  function loadDailyProgress() {
    const date = todayKey();
    const seed = [...date].reduce((a, c) => ((a * 31) + c.charCodeAt(0)) >>> 0, 7);
    const defIndex = seed % DAILY_DEFS.length;
    let data = null;
    try {
      data = JSON.parse(localStorage.getItem(STORAGE_DAILY) || 'null');
    } catch (err) { /* ignore */ }
    if (!data || data.date !== date || data.defIndex !== defIndex) {
      data = { date, defIndex, progress: 0, claimed: false };
      try { localStorage.setItem(STORAGE_DAILY, JSON.stringify(data)); } catch (err) { /* ignore */ }
    }
    return data;
  }
  function saveDailyProgress() {
    try {
      localStorage.setItem(STORAGE_DAILY, JSON.stringify(daily));
    } catch (err) { /* ignore */ }
  }

  function defaultCampaign() {
    return {
      credits: 0,
      upgrades: { hull: 0, cannon: 0, rapid: 0, engine: 0, phase: 0, salvage: 0 },
      planet: 1,
      progress: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      totalKills: 0,
      rating: 1000,
      wins: 0,
      losses: 0,
    };
  }
  function sanitizeCampaign(raw) {
    const out = defaultCampaign();
    if (!raw || typeof raw !== 'object') return out;
    out.credits = Math.max(0, Math.min(1e9, Math.round(Number(raw.credits) || 0)));
    const u = raw.upgrades && typeof raw.upgrades === 'object' ? raw.upgrades : {};
    for (const def of SHIP_UPGRADES) out.upgrades[def.id] = clamp(Math.round(Number(u[def.id]) || 0), 0, def.max);
    out.planet = clamp(Math.round(Number(raw.planet) || 1), 1, PLANETS.length);
    const pr = raw.progress && typeof raw.progress === 'object' ? raw.progress : {};
    for (const p of PLANETS) out.progress[p.id] = clamp(Math.round(Number(pr[p.id]) || 0), 0, 5);
    out.totalKills = Math.max(0, Math.min(1e9, Math.round(Number(raw.totalKills) || 0)));
    out.rating = clamp(Math.round(Number(raw.rating) || 1000), 100, 9000);
    out.wins = Math.max(0, Math.round(Number(raw.wins) || 0));
    out.losses = Math.max(0, Math.round(Number(raw.losses) || 0));
    return out;
  }
  function loadCampaign() {
    try {
      return sanitizeCampaign(JSON.parse(localStorage.getItem(STORAGE_CAMPAIGN) || 'null'));
    } catch (err) {
      return defaultCampaign();
    }
  }
  function campaignSavePayload(c = campaign) {
    return {
      credits: Math.round(c.credits),
      upgrades: { ...c.upgrades },
      planet: c.planet,
      progress: { ...c.progress },
      totalKills: c.totalKills || 0,
    };
  }
  function saveCampaignLocal() {
    try {
      localStorage.setItem(STORAGE_CAMPAIGN, JSON.stringify({
        ...campaignSavePayload(),
        rating: campaign.rating,
        wins: campaign.wins,
        losses: campaign.losses,
      }));
    } catch (err) { /* ignore */ }
  }

  /* ───────────────────────────── Game data ───────────────────────────── */

  const ENEMY_TYPES = {
    grunt: {
      name: 'STALKER', radius: 13, hp: 26, speed: 142, damage: 9, xp: 3, score: 10, color: '#ff4d6d',
    },
    mite: {
      name: 'MITE', radius: 8, hp: 8, speed: 238, damage: 5, xp: 1, score: 5, color: '#ff9f43',
    },
    spitter: {
      name: 'SPITTER', radius: 16, hp: 38, speed: 106, damage: 8, xp: 5, score: 20, color: '#ffc83d',
      range: 360, fireEvery: 2.35, bulletSpeed: 275, bulletDamage: 9,
    },
    splitter: {
      name: 'SPLITTER', radius: 23, hp: 78, speed: 92, damage: 12, xp: 8, score: 30, color: '#ff3ec8',
    },
    brute: {
      name: 'BRUTE', radius: 34, hp: 185, speed: 68, damage: 20, xp: 16, score: 60, color: '#a67cff',
    },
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
  const BOSS_CYCLE = ['boss', 'colossus', 'hive'];
  const BOSS_WINDUP = { radial: 0.62, fan: 0.42, slam: 0.95, spiral: 0.78 };

  const FRAMES = {
    vanguard: {
      id: 'vanguard', name: 'VANGUARD', color: '#3df5ff', desc: 'Balanced · +10% XP',
      apply(p) { p.xpGain += 0.1; },
    },
    striker: {
      id: 'striker', name: 'STRIKER', color: '#ffc83d', desc: '+15% fire rate · +12% speed · -20 HP',
      apply(p) { p.fireRate *= 1.15; p.speed *= 1.12; p.maxHp = Math.max(40, p.maxHp - 20); p.hp = p.maxHp; },
    },
    bulwark: {
      id: 'bulwark', name: 'JUGGERNAUT', color: '#b48cff', desc: '+40 HP · +18% damage · -8% speed',
      apply(p) { p.maxHp += 40; p.hp = p.maxHp; p.damage *= 1.18; p.speed *= 0.92; },
    },
  };

  const DIFFICULTIES = {
    recruit: {
      label: 'RECRUIT', enemyHp: 0.82, enemyDmg: 0.7, enemySpeed: 0.94, count: 0.86, scoreMult: 0.85,
      desc: 'Endless: softer hostiles and thinner waves.',
    },
    pilot: {
      label: 'PILOT', enemyHp: 1, enemyDmg: 1, enemySpeed: 1, count: 1, scoreMult: 1,
      desc: 'Endless: standard difficulty.',
    },
    nightmare: {
      label: 'NIGHTMARE', enemyHp: 1.28, enemyDmg: 1.25, enemySpeed: 1.08, count: 1.18, scoreMult: 1.5,
      desc: 'Endless: tougher, faster, denser waves. Score x1.5.',
    },
  };

  // ── Augment Tree ──────────────────────────────────────────────────────────
  // Each branch unlocks deeper tiers. The same IDs/requirements live in coop-sim.js.
  const AUGMENT_BRANCHES = [
    { id: 'assault', name: 'ASSAULT', code: 'A-01', color: '#ff5c7a', hint: 'Projectile dominance' },
    { id: 'survival', name: 'SURVIVAL', code: 'S-02', color: '#b6ff5c', hint: 'Endurance & recovery' },
    { id: 'mobility', name: 'MOBILITY', code: 'M-03', color: '#8f7bff', hint: 'Speed & kinetic flow' },
    { id: 'protocol', name: 'PROTOCOL', code: 'P-04', color: '#ffd23f', hint: 'Pulse, Aegis & Purge' },
  ];

  const UPGRADES = [
    // ASSAULT
    {
      id: 'rapid', name: 'RAPID FIRE', tag: 'FIREPOWER', branch: 'assault', tier: 1, color: '#3df5ff', max: 6,
      desc: 'Fire <b>22% faster</b>. More lead downrange, fewer chances to breathe.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 5 7 7-7 7"/><path d="m13 5 7 7-7 7"/></svg>',
      apply(p) { p.fireRate = Math.min(24, p.fireRate * 1.22); },
    },
    {
      id: 'damage', name: 'HEAVY ROUNDS', tag: 'FIREPOWER', branch: 'assault', tier: 1, color: '#ff9a5c', max: 6,
      desc: 'Bullets hit <b>28% harder</b>. Bigger holes, faster clears.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c2.6 2 4.2 4.4 4.2 7.4V21H7.8V9.4C7.8 6.4 9.4 4 12 2Z"/><path d="M7.8 14h8.4"/></svg>',
      apply(p) { p.damage *= 1.28; },
    },
    {
      id: 'multi', name: 'SPLIT SHOT', tag: 'FIREPOWER', branch: 'assault', tier: 2, color: '#3df5ff', max: 4,
      requires: (up) => (up.rapid || 0) >= 1, reqText: 'RAPID FIRE',
      desc: 'Fire <b>+1 projectile</b> per shot in a widening fan.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h5"/><path d="m8 12 6-6M8 12l6 6"/><path d="M14 6h3M16 12h5M14 18h3"/><circle cx="20" cy="6" r="1.6"/><circle cx="20" cy="18" r="1.6"/></svg>',
      apply(p) { p.projectiles += 1; },
    },
    {
      id: 'pierce', name: 'PIERCING ROUNDS', tag: 'FIREPOWER', branch: 'assault', tier: 2, color: '#6e9bff', max: 3,
      requires: (up) => (up.damage || 0) >= 1, reqText: 'HEAVY ROUNDS',
      desc: 'Shots punch through <b>+1 enemy</b> before stopping.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h16"/><path d="m14 7 5 5-5 5"/><path d="M7 5v14M11 5v14"/></svg>',
      apply(p) { p.pierce += 1; },
    },
    {
      id: 'crit', name: 'WEAK POINT', tag: 'PRECISION', branch: 'assault', tier: 2, color: '#ffc83d', max: 4,
      requires: (up) => (up.rapid || 0) >= 1 || (up.damage || 0) >= 1, reqText: 'RAPID FIRE / HEAVY ROUNDS',
      desc: 'Gain <b>+12% critical chance</b>. Critical hits deal ×2.2 damage.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.2"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/></svg>',
      apply(p) { p.critChance += 0.12; },
    },
    {
      id: 'ricochet', name: 'RICOCHET', tag: 'FIREPOWER', branch: 'assault', tier: 3, color: '#6e9bff', max: 2,
      requires: (up) => (up.pierce || 0) >= 1, reqText: 'PIERCING ROUNDS',
      desc: 'Shots <b>bounce off arena walls +1 time</b>, hunting around corners.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 19 8 8l6 9 5-8"/><path d="M16 5h5v5"/></svg>',
      apply(p) { p.bounce += 1; },
    },
    // SURVIVAL
    {
      id: 'vitality', name: 'NANO REPAIR', tag: 'SURVIVAL', branch: 'survival', tier: 1, color: '#7dffb0', max: 5,
      desc: 'Gain <b>+25 max integrity</b> and instantly repair 35 HP.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21s-7-4.5-7-10a4 4 0 0 1 7-2.5A4 4 0 0 1 19 11c0 5.5-7 10-7 10Z"/><path d="M12 9v6M9 12h6"/></svg>',
      apply(p) { p.maxHp += 25; p.hp = Math.min(p.maxHp, p.hp + 35); },
    },
    {
      id: 'bounty', name: 'BOUNTY HUNTER', tag: 'UTILITY', branch: 'survival', tier: 1, color: '#ffd166', max: 4,
      desc: 'Gain <b>+12% score</b> and <b>+2% heal drop chance</b> per tier.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M12 7.5v9M9.2 10.2c0-1.4 1.2-2.2 2.8-2.2s2.8.9 2.8 2.1c0 3.3-5.6 1.3-5.6 4.5 0 1.3 1.3 2.1 2.9 2.1s2.8-.8 2.8-2.2"/></svg>',
      apply(p) { p.scoreMult += 0.12; p.healBonus += 0.02; },
    },
    {
      id: 'adrenaline', name: 'ADRENALINE', tag: 'SURVIVAL', branch: 'survival', tier: 2, color: '#ff7b6b', max: 3,
      requires: (up) => (up.vitality || 0) >= 1, reqText: 'NANO REPAIR',
      desc: 'Below <b>45% integrity</b>: fire <b>+14% faster</b> and move <b>+6% faster</b> per tier.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h4l2.2-6 4 12 2.3-6H21"/><path d="M17 4.5 19.5 7 17 9.5"/></svg>',
      apply(p) { p.adrenaline = (p.adrenaline || 0) + 1; },
    },
    {
      id: 'regen', name: 'NANOWEAVE', tag: 'SURVIVAL', branch: 'survival', tier: 2, color: '#7dffb0', max: 3,
      requires: (up) => (up.vitality || 0) >= 1, reqText: 'NANO REPAIR',
      desc: 'Regenerate <b>+1.2 integrity/s</b> while alive. Stacks with repairs.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12a8 8 0 0 1 14.2-4.8"/><path d="M18 3v5h-5"/><path d="M20 12a8 8 0 0 1-14.2 4.8"/><path d="M6 21v-5h5"/></svg>',
      apply(p) { p.regen = (p.regen || 0) + 1.2; },
    },
    // MOBILITY
    {
      id: 'speed', name: 'AFTERBURNER', tag: 'MOBILITY', branch: 'mobility', tier: 1, color: '#b48cff', max: 4,
      desc: 'Move <b>12% faster</b>. Outrun everything that wants you dead.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h10a3 3 0 1 0-3-3"/><path d="M3 12h16a3 3 0 1 1-3 3"/><path d="M3 17h7"/></svg>',
      apply(p) { p.speed = Math.min(500, p.speed * 1.12); },
    },
    {
      id: 'dash', name: 'PHASE ENGINE', tag: 'MOBILITY', branch: 'mobility', tier: 1, color: '#b48cff', max: 3,
      desc: 'Phase Dash recharges <b>22% faster</b> and phases through danger.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 5 13h6l-1 9 8-12h-6l1-8Z"/></svg>',
      apply(p) { p.dashCd = Math.max(0.45, p.dashCd * 0.78); },
    },
    {
      id: 'magnet', name: 'MAGNETIC CORE', tag: 'UTILITY', branch: 'mobility', tier: 1, color: '#8cff6b', max: 3,
      desc: 'Pull shards from <b>+55 further away</b> and gain +10% XP.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4v8a6 6 0 0 0 12 0V4h-4v8a2 2 0 0 1-4 0V4H6Z"/><path d="M6 8h4M14 8h4"/></svg>',
      apply(p) { p.magnet += 55; p.xpGain += 0.1; },
    },
    {
      id: 'coils', name: 'RAILGUN COILS', tag: 'MOBILITY', branch: 'mobility', tier: 2, color: '#5d8cff', max: 3,
      requires: (up) => (up.damage || 0) >= 1 || (up.speed || 0) >= 1, reqText: 'HEAVY ROUNDS / AFTERBURNER',
      desc: 'Shots travel <b>15% faster</b> and hit <b>+8% harder</b>.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6c4.5-2.6 8.5 2.6 13 0 2-.8 5-.5 5-.5"/><path d="M3 12c4.5-2.6 8.5 2.6 13 0 2-.8 5-.5 5-.5"/><path d="M3 18c4.5-2.6 8.5 2.6 13 0 2-.8 5-.5 5-.5"/></svg>',
      apply(p) { p.projSpeed *= 1.15; p.damage *= 1.08; },
    },
    // PROTOCOL
    {
      id: 'nova', name: 'PULSE AMPLIFIER', tag: 'PROTOCOL', branch: 'protocol', tier: 2, color: '#ff45d8', max: 4,
      requires: (up) => (up.dash || 0) >= 1, reqText: 'PHASE ENGINE',
      desc: 'Pulse Nova: <b>+25% damage</b>, <b>+22 radius</b>, <b>6% faster recharge</b>.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3"/></svg>',
      apply(p) { p.novaDamage *= 1.25; p.novaRadius += 22; p.novaCd = Math.max(3, p.novaCd * 0.94); },
    },
    {
      id: 'ward', name: 'AEGIS CAPACITOR', tag: 'PROTOCOL', branch: 'protocol', tier: 2, color: '#b6ff5c', max: 4,
      requires: (up) => (up.vitality || 0) >= 1, reqText: 'NANO REPAIR',
      desc: 'Aegis Ward lasts <b>+0.6s</b> and recharges <b>8% faster</b>.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5.5v6.3c0 4.6 3.2 8.2 8 10.2 4.8-2 8-5.6 8-10.2V5.5L12 2Z"/><path d="m8.8 12 2.2 2.2 4.4-4.4"/></svg>',
      apply(p) { p.wardDuration += 0.6; p.wardCd = Math.max(6, p.wardCd * 0.92); },
    },
    {
      id: 'charged', name: 'OVERCLOCK CELL', tag: 'PROTOCOL', branch: 'protocol', tier: 3, color: '#ffd23f', max: 3,
      requires: (up) => (up.nova || 0) >= 1 || (up.ward || 0) >= 1, reqText: 'PULSE AMPLIFIER / AEGIS CAPACITOR',
      desc: 'All active abilities recharge <b>10% faster</b>.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8"/><path d="M13 6.5 8.8 12.4h3.3L11 17.5l4.2-5.9h-3.3l1.1-5.1Z"/></svg>',
      apply(p) { p.novaCd = Math.max(2.5, p.novaCd * 0.9); p.wardCd = Math.max(5, p.wardCd * 0.9); p.dashCd = Math.max(0.45, p.dashCd * 0.9); },
    },
    {
      id: 'purge', name: 'FISSION CORE', tag: 'PROTOCOL', branch: 'protocol', tier: 4, color: '#ff7a2f', max: 3,
      requires: (up) => (up.charged || 0) >= 1, reqText: 'OVERCLOCK CELL',
      desc: 'Every kill charges the <b>Purge Warhead +20% faster</b>. Fire it at 350 charge.',
      icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M12 2v5.5M12 16.5V22M2 12h5.5M16.5 12H22"/><circle cx="12" cy="12" r="8.2"/><path d="M12 3.8 8.8 9.4M15.2 14.6l5.6 3.2M8.8 14.6 3.2 17.8M15.2 9.4l5.6-3.2"/></svg>',
      apply(p) { p.nukeGain = (p.nukeGain || 1) + 0.2; },
    },
  ];

  function upgradeUnlocked(u, owned) {
    return !u || !u.requires || !!u.requires(owned || {});
  }

  // Endless-play fallback once every standard augment is fully stacked.
  const OVERCHARGE = {
    id: 'overcharge', name: 'OVERCHARGE', tag: 'PROTOCOL', color: '#ffc83d', max: 8,
    desc: 'All systems maxed. <b>Repair all integrity</b> and bank +500 score.',
    icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8L12 2Z"/></svg>',
    apply(p) { p.hp = p.maxHp; awardScore(500); },
  };

  const MISSION_POOL = [
    {
      id: 'kill', title: 'EXTERMINATOR', color: '#ff7188',
      desc: (g) => `Destroy ${g} hostiles`,
      goal: (tier) => Math.min(64, 16 + tier * 4),
      reward: (tier, wave) => ({ type: 'score', amount: 280 + wave * 30 + tier * 130 }),
    },
    {
      id: 'crit', title: 'WEAK POINT', color: '#ffc83d',
      desc: (g) => `Land ${g} critical hits`,
      goal: (tier) => Math.min(34, 10 + tier * 3),
      reward: (tier, wave) => ({ type: 'overdrive', amount: 8, bonus: 120 + wave * 15 }),
    },
    {
      id: 'dash', title: 'PHASE RUNNER', color: '#3df5ff',
      desc: (g) => `Phase Dash ${g} times`,
      goal: (tier) => Math.min(12, 4 + tier),
      reward: (tier, wave) => ({ type: 'xp', amount: 16 + tier * 8, bonus: 100 + wave * 12 }),
    },
    {
      id: 'xp', title: 'CORE HARVESTER', color: '#8cff6b',
      desc: (g) => `Collect ${g} XP cores`,
      goal: (tier) => Math.min(52, 14 + tier * 4),
      reward: (tier, wave) => ({ type: 'heal', amount: 30, bonus: 220 + wave * 24 + tier * 90 }),
    },
    {
      id: 'combo', title: 'CHAIN REACTION', color: '#ff9a5c',
      desc: (g) => `Reach a ${g} kill chain`,
      goal: (tier) => Math.min(22, 7 + tier * 2),
      reward: (tier, wave) => ({ type: 'score', amount: 400 + wave * 36 + tier * 150 }),
    },
    {
      id: 'flawless', title: 'UNTOUCHED', color: '#b48cff',
      desc: () => 'Clear a wave without taking damage',
      goal: () => 1,
      reward: (tier, wave) => ({ type: 'heal', amount: 35, bonus: 350 + wave * 35 + tier * 140 }),
    },
    {
      id: 'bossDamage', title: 'GIANT BREAKER', color: '#ff4d6d',
      desc: (g) => `Deal ${g} damage to giant bosses`,
      goal: (tier) => 320 + tier * 170,
      reward: (tier, wave) => ({ type: 'score', amount: 650 + wave * 40 + tier * 220 }),
    },
    {
      id: 'wave', title: 'DEEP RUN', color: '#5d8cff',
      desc: (g) => `Reach wave ${pad(g)}`,
      goal: (tier, wave) => Math.max(2, wave + 2),
      reward: (tier, wave) => ({ type: 'overdrive', amount: 9, bonus: 260 + wave * 28 + tier * 120 }),
    },
  ];

  const DAILY_DEFS = [
    { id: 'kills', title: 'PURGE ORDER', event: 'kill', goal: 45, desc: (g) => `Destroy ${g} hostiles today`, reward: '+1,000 score · full repair · overdrive' },
    { id: 'score', title: 'SCORE DIRECTIVE', event: 'score', goal: 7500, desc: (g) => `Earn ${formatScore(g)} score today`, reward: '+1,000 score · full repair · overdrive' },
    { id: 'wave', title: 'DEEP RUN', event: 'wave', goal: 6, desc: (g) => `Reach Wave ${g} today`, reward: '+1,000 score · full repair · overdrive' },
    { id: 'contracts', title: 'CONTRACT HUNTER', event: 'contract', goal: 5, desc: (g) => `Complete ${g} contracts today`, reward: '+1,000 score · full repair · overdrive' },
  ];

  /* ───────────────────────────── Planets & ship progression ───────────────────────────── */

  const PLANETS = [
    {
      id: 1, slug: 'kelvar', name: 'KELVAR-9', subtitle: 'Scorched Frontier',
      color: '#ff9a4d', glow: '#ffd166', accent: '#ff3d1f', threat: 4, hazard: 'MAGMA STORMS', atmo: 'TOXIC ASH',
      boss: 'colossus', desc: 'Rust deserts and broken salvage yards split by rivers of fire. A brutal place to learn the guns.',
      env: {
        groundA: 'rgba(96,34,16,.38)', groundB: 'rgba(20,10,20,.56)', grid: 'rgba(255,170,90,.07)',
        edge: '#ff9a4d', accent: '#ffd166', hot: '#ff5a2a', decal: 'lava', weather: 'ember',
      },
    },
    {
      id: 2, slug: 'cryon', name: 'CRYON-4', subtitle: 'Frozen Relay',
      color: '#3df5ff', glow: '#9bf8ff', accent: '#4d7dff', threat: 3, hazard: 'CRYO QUAKES', atmo: 'ABSOLUTE ZERO',
      boss: 'boss', desc: 'A frozen comms array entombed in ancient ice, guarded by defense machines waking beneath the frost.',
      env: {
        groundA: 'rgba(24,76,118,.34)', groundB: 'rgba(5,14,32,.62)', grid: 'rgba(130,235,255,.085)',
        edge: '#3df5ff', accent: '#c6fdff', hot: '#5d8cff', decal: 'ice', weather: 'snow',
      },
    },
    {
      id: 3, slug: 'verdant', name: 'VERDANT-7', subtitle: 'Hive Overgrowth',
      color: '#8cff6b', glow: '#b7ff9e', accent: '#ff3ec8', threat: 4, hazard: 'HIVE SPORES', atmo: 'BIOHAZARD',
      boss: 'hive', desc: 'A jungle relay consumed by living hive mass. Every vine is a nerve, every spore a hunter.',
      env: {
        groundA: 'rgba(23,76,44,.36)', groundB: 'rgba(7,16,18,.62)', grid: 'rgba(140,255,120,.07)',
        edge: '#8cff6b', accent: '#b7ff9e', hot: '#ff3ec8', decal: 'hive', weather: 'spores',
      },
    },
    {
      id: 4, slug: 'pyra', name: 'PYRA PRIME', subtitle: 'Cinder Forge',
      color: '#ff4d6d', glow: '#ff9a5c', accent: '#ffd23f', threat: 5, hazard: 'SOLAR FLARES', atmo: 'MOLTEN',
      boss: 'colossus', desc: 'An active forge world split by magma oceans and siege-grade foundries. The heat alone kills the careless.',
      env: {
        groundA: 'rgba(96,16,30,.42)', groundB: 'rgba(17,6,16,.64)', grid: 'rgba(255,120,100,.075)',
        edge: '#ff4d6d', accent: '#ffd23f', hot: '#ff7a2e', decal: 'lava', weather: 'ember',
      },
    },
    {
      id: 5, slug: 'nexus', name: 'NEXUS ZERO', subtitle: 'Machine Throne',
      color: '#b48cff', glow: '#d9c7ff', accent: '#2ef6ff', threat: 5, hazard: 'GRID COLLAPSE', atmo: 'DATA STORM',
      boss: 'hive', desc: 'The machine throne at the heart of the swarm. A world-sized intellect watches every pilot who enters.',
      env: {
        groundA: 'rgba(64,32,116,.38)', groundB: 'rgba(9,5,24,.64)', grid: 'rgba(180,150,255,.085)',
        edge: '#b48cff', accent: '#2ef6ff', hot: '#ff2bd6', decal: 'circuits', weather: 'data',
      },
    },
  ];
  const planetById = (id) => PLANETS[clamp((id | 0) - 1, 0, PLANETS.length - 1)];

  const SHIP_UPGRADES = [
    { id: 'hull', name: 'HULL PLATING', tag: 'SURVIVAL', color: '#7dffb0', baseCost: 55, max: 12, desc: '+15 max integrity per tier.' },
    { id: 'cannon', name: 'PLASMA CANNON', tag: 'FIREPOWER', color: '#ff9a5c', baseCost: 65, max: 12, desc: '+7% shot damage per tier.' },
    { id: 'rapid', name: 'RAPID LOADER', tag: 'FIREPOWER', color: '#3df5ff', baseCost: 65, max: 10, desc: '+4.5% fire rate per tier.' },
    { id: 'engine', name: 'ION ENGINE', tag: 'MOBILITY', color: '#b48cff', baseCost: 50, max: 8, desc: '+3.5% move speed per tier.' },
    { id: 'phase', name: 'PHASE COILS', tag: 'MOBILITY', color: '#6e9bff', baseCost: 65, max: 6, desc: '-4% Phase Dash cooldown per tier.' },
    { id: 'salvage', name: 'SALVAGE RIG', tag: 'UTILITY', color: '#ffd166', baseCost: 80, max: 6, desc: '+8% credits from planet kills per tier.' },
  ];
  const POWER_WEIGHTS = { hull: 8, cannon: 12, rapid: 12, engine: 8, phase: 8, salvage: 6 };
  const RANKED_STAKES = [50, 150, 400];
  const DUEL_RADIUS = 286;
  const DUEL_TIME = 45;

  const BOT_PILOTS = [
    { id: 'bot-rook-7', pilot_name: 'Rook-7', rating: 860, power: 156, frame: 'vanguard', planet: 1, level: 4, is_bot: true, upgrades: { hull: 2, cannon: 2, rapid: 1, engine: 1, phase: 0, salvage: 0 } },
    { id: 'bot-mira-vex', pilot_name: 'Mira Vex', rating: 940, power: 191, frame: 'striker', planet: 1, level: 5, is_bot: true, upgrades: { hull: 1, cannon: 2, rapid: 2, engine: 2, phase: 0, salvage: 0 } },
    { id: 'bot-bolt-12', pilot_name: 'Bolt-12', rating: 1010, power: 212, frame: 'striker', planet: 2, level: 2, is_bot: true, upgrades: { hull: 2, cannon: 3, rapid: 3, engine: 2, phase: 1, salvage: 0 } },
    { id: 'bot-warden-k', pilot_name: 'Warden K', rating: 1075, power: 218, frame: 'bulwark', planet: 2, level: 4, is_bot: true, upgrades: { hull: 4, cannon: 3, rapid: 2, engine: 1, phase: 1, salvage: 0 } },
    { id: 'bot-nyx', pilot_name: 'Nyx', rating: 1150, power: 274, frame: 'vanguard', planet: 3, level: 2, is_bot: true, upgrades: { hull: 4, cannon: 4, rapid: 4, engine: 3, phase: 2, salvage: 1 } },
    { id: 'bot-forge', pilot_name: 'Forge', rating: 1230, power: 274, frame: 'bulwark', planet: 3, level: 5, is_bot: true, upgrades: { hull: 5, cannon: 5, rapid: 3, engine: 2, phase: 2, salvage: 1 } },
    { id: 'bot-vanta', pilot_name: 'Vanta', rating: 1320, power: 326, frame: 'striker', planet: 4, level: 3, is_bot: true, upgrades: { hull: 4, cannon: 6, rapid: 5, engine: 4, phase: 3, salvage: 1 } },
    { id: 'bot-overlord-zero', pilot_name: 'Overlord Zero', rating: 1420, power: 380, frame: 'vanguard', planet: 5, level: 2, is_bot: true, upgrades: { hull: 6, cannon: 7, rapid: 6, engine: 4, phase: 4, salvage: 2 } },
  ];

  const WAVE_FLAVOR = [
    'CLEAR THE ZONE', 'MORE HOSTILES INBOUND', 'KEEP MOVING', 'HOLD THE LINE',
    'THREAT LEVEL RISING', 'THEY JUST KEEP COMING', 'STAY SHARP, PILOT',
  ];

  /* ───────────────────────────── DOM references ───────────────────────────── */

  const $ = (id) => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');

  const ui = {
    hud: $('hud'),
    hudHp: $('hud-hp'), hudHpMax: $('hud-hp-max'), hpTrack: $('hp-track'), hpFill: $('hp-fill'),
    hudLevel: $('hud-level'), xpFill: $('xp-fill'), hudXp: $('hud-xp'),
    hudWave: $('hud-wave'), hudRemaining: $('hud-remaining'), combo: $('combo'), comboMult: $('combo-mult'), comboCount: $('combo-count'),
    btnMute: $('btn-mute'), iconSoundOn: $('icon-sound-on'), iconSoundOff: $('icon-sound-off'), btnPause: $('btn-pause'),
    hudScore: $('hud-score'), hudTime: $('hud-time'), hudBest: $('hud-best'),
    bossBar: $('boss-bar'), bossTier: $('boss-tier'), bossName: $('boss-name'), bossPhase: $('boss-phase'), bossFill: $('boss-fill'),
    coopRoster: $('coop-roster'),
    pauseTitle: $('pause-title'), pauseSub: $('screen-pause') ? $('screen-pause').querySelector('.overlay-sub') : null,
    dashMeter: $('dash-meter'), dashRing: $('dash-ring'), dashStatus: $('dash-status'),
    abilityNova: $('ability-nova'), abilityNovaRing: $('ability-nova-ring'), abilityNovaStatus: $('ability-nova-status'),
    abilityWard: $('ability-ward'), abilityWardRing: $('ability-ward-ring'), abilityWardStatus: $('ability-ward-status'),
    abilityNuke: $('ability-nuke'), abilityNukeRing: $('ability-nuke-ring'), abilityNukeStatus: $('ability-nuke-status'),
    touchDashStatus: $('touch-dash-status'),
    btnNovaTouch: $('btn-nova-touch'), touchNovaRing: $('touch-nova-ring'), touchNovaStatus: $('touch-nova-status'),
    btnWardTouch: $('btn-ward-touch'), touchWardRing: $('touch-ward-ring'), touchWardStatus: $('touch-ward-status'),
    btnNukeTouch: $('btn-nuke-touch'), touchNukeRing: $('touch-nuke-ring'), touchNukeStatus: $('touch-nuke-status'),
    btnTreePause: $('btn-tree-pause'), btnTreeLevelup: $('btn-tree-levelup'), screenTree: $('screen-tree'),
    treeBoard: $('tree-board'), treePowers: $('tree-powers'), treeSub: $('tree-sub'), treeNote: $('tree-note'),
    btnTreeClose: $('btn-tree-close'),
    btnOptionsHud: $('btn-options-hud'), buffChip: $('buff-chip'), buffTimer: $('buff-timer'),
    missionPanel: $('mission-panel'), missionList: $('mission-list'), missionCount: $('mission-count'),
    missionTicker: $('mission-ticker'), tickerTag: $('ticker-tag'), tickerTitle: $('ticker-title'), tickerProg: $('ticker-prog'), tickerFill: $('ticker-fill'),
    toasts: $('toasts'), mobileNote: $('mobile-note'), mobileNoteKicker: $('mobile-note-kicker'), mobileNoteTitle: $('mobile-note-title'),
    pauseContractsList: $('pause-contracts-list'), pauseContractsCount: $('pause-contracts-count'),
    touchControls: $('touch-controls'), btnDashTouch: $('btn-dash-touch'), touchDashRing: $('touch-dash-ring'),
    banner: $('banner'), bannerKicker: $('banner-kicker'), bannerTitle: $('banner-title'), bannerSub: $('banner-sub'),
    screenMenu: $('screen-menu'), menuBest: $('menu-best'), btnStart: $('btn-start'), btnOptionsMenu: $('btn-options-menu'),
    frameOptions: $('frame-options'), dailyTitle: $('daily-title'), dailyDesc: $('daily-desc'), dailyProg: $('daily-prog'),
    dailyFill: $('daily-fill'), dailyState: $('daily-state'), menuDaily: $('menu-daily'),
    screenLevelup: $('screen-levelup'), levelupSub: $('levelup-sub'), levelupQueue: $('levelup-queue'), upgradeCards: $('upgrade-cards'),
    screenPause: $('screen-pause'), btnResume: $('btn-resume'), btnOptionsPause: $('btn-options-pause'), btnRestartPause: $('btn-restart-pause'), btnQuit: $('btn-quit'),
    screenGameover: $('screen-gameover'), gameoverSub: $('gameover-sub'), goScore: $('go-score'), goBestBadge: $('go-best-badge'),
    goWave: $('go-wave'), goKills: $('go-kills'), goTime: $('go-time'), goLevel: $('go-level'), goCombo: $('go-combo'),
    goContracts: $('go-contracts'), goDaily: $('go-daily'), btnRetry: $('btn-retry'), btnShare: $('btn-share'), btnMenu: $('btn-menu'),
    screenOptions: $('screen-options'), optInput: $('opt-input'), optInputDesc: $('opt-input-desc'), optDifficulty: $('opt-difficulty'), optDifficultyDesc: $('opt-difficulty-desc'),
    optAssist: $('opt-assist'), optStickSize: $('opt-sticksize'), optShake: $('opt-shake'), optVolume: $('opt-volume'), optVolumeVal: $('opt-volume-val'),
    optLeftHanded: $('opt-lefthanded'), optDamage: $('opt-damage'), btnOptionsBack: $('btn-options-back'), btnOptionsReset: $('btn-options-reset'),
    pauseInfoTitle: $('pause-info-title'), pauseControls: $('pause-controls'), controlsHint: $('hud-controls-hint'),
    accountDot: $('account-dot'), accountKicker: $('account-kicker'), accountName: $('account-name'), btnAccount: $('btn-account'),
    btnModeCoop: $('btn-mode-coop'), btnModePlanets: $('btn-mode-planets'), btnModeRanked: $('btn-mode-ranked'), btnModeEndless: $('btn-mode-endless'), btnLeaderboardMenu: $('btn-leaderboard-menu'),
    modeCoopSub: $('mode-coop-sub'), modePlanetsSub: $('mode-planets-sub'), modeRankedSub: $('mode-ranked-sub'), modeEndlessSub: $('mode-endless-sub'),
    screenCoop: $('screen-coop'),
    campaignPanel: $('campaign-panel'), campaignPanelPlanet: $('campaign-panel-planet'), campaignPanelLevel: $('campaign-panel-level'),
    campaignPanelWave: $('campaign-panel-wave'), campaignPanelEarned: $('campaign-panel-earned'), campaignPanelBank: $('campaign-panel-bank'), campaignPanelFill: $('campaign-panel-fill'),
    screenAccount: $('screen-account'), accountTitle: $('account-title'), accountSub: $('account-sub'), accountForms: $('account-forms'), accountSigned: $('account-signed'),
    tabSignin: $('tab-signin'), tabSignup: $('tab-signup'), accountForm: $('account-form'), fieldPilot: $('field-pilot'), accName: $('acc-name'), accEmail: $('acc-email'), accPassword: $('acc-password'),
    accountError: $('account-error'), btnAccountSubmit: $('btn-account-submit'), btnAccountClose: $('btn-account-close'), accountPilot: $('account-pilot'), accountSyncNote: $('account-sync-note'),
    btnAccountSignout: $('btn-account-signout'), btnAccountDone: $('btn-account-done'),
    screenPlanets: $('screen-planets'), btnPlanetsBack: $('btn-planets-back'), planetsCredits: $('planets-credits'), btnPlanetsAccount: $('btn-planets-account'),
    planetOrbs: $('planet-orbs'), planetInfo: $('planet-info'), planetLevels: $('planet-levels'), btnPlanetLaunch: $('btn-planet-launch'), planetHint: $('planet-hint'),
    shipBayTitle: $('ship-bay-title'), shipPower: $('ship-power'), shipStats: $('ship-stats'), shipUpgradeList: $('ship-upgrade-list'),
    screenRanked: $('screen-ranked'), btnRankedBack: $('btn-ranked-back'), rankedCredits: $('ranked-credits'), btnRankedAccount: $('btn-ranked-account'),
    rankedRating: $('ranked-rating'), rankedRecord: $('ranked-record'), rankedRankTitle: $('ranked-rank-title'), stakeOptions: $('stake-options'), stakeDesc: $('stake-desc'),
    rankedShip: $('ranked-ship'), btnRankedFight: $('btn-ranked-fight'), rankedGuestNote: $('ranked-guest-note'), btnRankedFullboard: $('btn-ranked-fullboard'), rankedMiniBoard: $('ranked-mini-board'),
    screenLeaderboard: $('screen-leaderboard'), btnLeaderboardClose: $('btn-leaderboard-close'), leaderboardList: $('leaderboard-list'), leaderboardNote: $('leaderboard-note'),
    screenResult: $('screen-result'), resultKicker: $('result-kicker'), resultTitle: $('result-title'), resultSub: $('result-sub'), resultStats: $('result-stats'), resultNote: $('result-note'), resultActions: $('result-actions'),
  };

  const overlayEls = {
    menu: ui.screenMenu,
    levelup: ui.screenLevelup,
    pause: ui.screenPause,
    gameover: ui.screenGameover,
    options: ui.screenOptions,
    account: ui.screenAccount,
    planets: ui.screenPlanets,
    ranked: ui.screenRanked,
    leaderboard: ui.screenLeaderboard,
    result: ui.screenResult,
    coop: ui.screenCoop,
    tree: ui.screenTree,
  };

  const DEFAULT_HUD_HINT = ui.controlsHint ? ui.controlsHint.innerHTML : '';
  const RANKED_HUD_HINT = '<span><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> MOVE</span><span><kbd>AUTO</kbd> AIM + FIRE</span><span><kbd>SPACE</kbd> PHASE DASH</span>';
  const DEFAULT_PAUSE_HINT = ui.pauseControls ? ui.pauseControls.innerHTML : '';
  const RANKED_PAUSE_HINT = '<span class="desktop-only"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> Move</span><span class="desktop-only"><kbd>AUTO</kbd> Aim + fire</span><span class="desktop-only"><kbd>SPACE</kbd> Phase dash</span><span class="desktop-only"><kbd>M</kbd> Mute</span><span class="touch-only"><kbd>L-STICK</kbd> Move</span><span class="touch-only"><kbd>DASH</kbd> Phase dash</span>';

  /* ───────────────────────────── Sound engine ───────────────────────────── */

  const Sound = (() => {
    let actx = null;
    let master = null;
    let sfxBus = null;
    let musicBus = null;
    let noiseBuf = null;
    let muted = false;
    let volume = 1;
    let musicTimer = null;
    let nextStepTime = 0;
    let stepIndex = 0;
    let musicBusy = false;
    const MASTER_VOL = 0.55;
    const STEP_DUR = 60 / 112 / 4; // 16th note at 112 BPM
    const lastAt = Object.create(null);

    const BASS_ROOTS = [55, 55, 43.65, 49.0]; // A1 A1 F1 G1
    const ARP_NOTES = [
      [220.0, 261.63, 329.63, 392.0, 329.63, 261.63, 329.63, 392.0],
      [220.0, 261.63, 329.63, 440.0, 329.63, 261.63, 329.63, 440.0],
      [174.61, 220.0, 261.63, 349.23, 261.63, 220.0, 261.63, 349.23],
      [196.0, 246.94, 293.66, 392.0, 293.66, 246.94, 293.66, 392.0],
    ];

    function init() {
      if (actx) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        actx = new AC();
        master = actx.createGain();
        master.gain.value = muted ? 0 : MASTER_VOL * volume;
        master.connect(actx.destination);

        sfxBus = actx.createGain();
        sfxBus.gain.value = 0.9;
        sfxBus.connect(master);

        musicBus = actx.createGain();
        musicBus.gain.value = 0.5;
        musicBus.connect(master);

        noiseBuf = actx.createBuffer(1, actx.sampleRate, actx.sampleRate);
        const data = noiseBuf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

        nextStepTime = actx.currentTime + 0.12;
        musicTimer = window.setInterval(scheduleMusic, 110);
      } catch (err) {
        actx = null;
      }
    }

    function resume() {
      if (!actx) return;
      if (actx.state === 'suspended') {
        try {
          const p = actx.resume();
          if (p && p.catch) p.catch(() => {});
        } catch (err) { /* ignore */ }
      }
      if (nextStepTime < actx.currentTime - 0.05) nextStepTime = actx.currentTime + 0.06;
    }

    function setMuted(m) {
      muted = !!m;
      if (actx && master) {
        const t = actx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setTargetAtTime(muted ? 0 : MASTER_VOL * volume, t, 0.02);
      }
    }
    function setVolume(v) {
      volume = clamp(Number(v) || 0, 0, 1);
      if (actx && master) {
        const t = actx.currentTime;
        master.gain.cancelScheduledValues(t);
        master.gain.setTargetAtTime(muted ? 0 : MASTER_VOL * volume, t, 0.02);
      }
    }
    const isMuted = () => muted;

    function ready(name, gap) {
      const t = performance.now() / 1000;
      if (lastAt[name] !== undefined && t - lastAt[name] < gap) return false;
      lastAt[name] = t;
      return true;
    }

    function tone(type, f0, f1, dur, vol, when = 0, bus = null, attack = 0.008) {
      if (!actx) return;
      const t = actx.currentTime + when;
      const osc = actx.createOscillator();
      const gain = actx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, f0), t);
      if (f1 !== f0) osc.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      osc.connect(gain);
      gain.connect(bus || sfxBus);
      osc.start(t);
      osc.stop(t + dur + 0.04);
    }

    function noise(opts) {
      if (!actx) return;
      const {
        dur = 0.1, vol = 0.05, f0 = 1200, f1 = null, q = 1, type = 'bandpass', when = 0, bus = null,
      } = opts;
      const t = actx.currentTime + when;
      const src = actx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const flt = actx.createBiquadFilter();
      flt.type = type;
      flt.frequency.setValueAtTime(Math.max(20, f0), t);
      if (f1 !== null) flt.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      flt.Q.value = q;
      const gain = actx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      src.connect(flt);
      flt.connect(gain);
      gain.connect(bus || sfxBus);
      src.start(t, Math.random() * 0.45);
      src.stop(t + dur + 0.04);
    }

    /* ── moody little synth loop ── */
    function scheduleMusic() {
      if (!actx || actx.state !== 'running' || musicBusy) return;
      musicBusy = true;
      try {
        if (nextStepTime < actx.currentTime - 0.1) nextStepTime = actx.currentTime + 0.06;
        const horizon = actx.currentTime + 0.32;
        let guard = 0;
        while (nextStepTime < horizon && guard < 12) {
          scheduleStep(stepIndex, nextStepTime);
          nextStepTime += STEP_DUR;
          stepIndex = (stepIndex + 1) % 64;
          guard++;
        }
      } finally {
        musicBusy = false;
      }
    }

    function scheduleStep(i, t) {
      const bar = Math.floor(i / 16) % 4;
      const s = i % 16;
      const when = Math.max(0, t - actx.currentTime);
      const root = BASS_ROOTS[bar];
      const arp = ARP_NOTES[bar];

      // bass pulse on 8ths
      if (s % 2 === 0) {
        const f = root * (s % 8 === 4 ? 1.5 : 1);
        tone('triangle', f, f, 0.2, 0.055, when, musicBus, 0.02);
        tone('sine', f * 0.5, f * 0.5, 0.22, 0.04, when, musicBus, 0.02);
      }
      // kick on the floor
      if (s % 4 === 0) {
        tone('sine', 132, 44, 0.15, 0.07, when, musicBus, 0.004);
      }
      // soft clap on 2 & 4
      if (s === 4 || s === 12) {
        noise({ dur: 0.08, vol: 0.028, f0: 1700, q: 0.8, type: 'bandpass', when, bus: musicBus });
      }
      // ticking hats on offbeats
      if (s % 4 === 2) {
        noise({ dur: 0.025, vol: 0.014, f0: 7800, q: 0.7, type: 'highpass', when, bus: musicBus });
      }
      // arpeggio
      const note = arp[Math.floor(s / 2) % 8];
      const arpOct = s % 8 >= 4 ? 2 : 1;
      tone('triangle', note * arpOct, note * arpOct, 0.14, s % 2 === 0 ? 0.026 : 0.016, when, musicBus, 0.01);
      if (s === 0) {
        // airy pad swell each bar
        tone('sine', root * 4, root * 4, 0.9, 0.02, when, musicBus, 0.25);
        tone('sine', root * 5, root * 5, 0.9, 0.015, when, musicBus, 0.25);
      }
    }

    function play(name) {
      if (!actx || actx.state !== 'running' || muted) return;
      switch (name) {
        case 'shoot': {
          const p = 700 + Math.random() * 180;
          tone('square', p, 190, 0.055, 0.022, 0, null, 0.003);
          tone('triangle', p * 1.5, 260, 0.04, 0.016, 0, null, 0.003);
          noise({ dur: 0.035, vol: 0.012, f0: 2300, f1: 900, q: 0.9 });
          break;
        }
        case 'hit': {
          if (!ready('hit', 0.035)) return;
          tone('triangle', 300, 115, 0.045, 0.032, 0, null, 0.003);
          noise({ dur: 0.028, vol: 0.018, f0: 1700, q: 1.2 });
          break;
        }
        case 'crit': {
          if (!ready('crit', 0.04)) return;
          tone('square', 1280, 620, 0.055, 0.032, 0, null, 0.003);
          tone('triangle', 1850, 930, 0.045, 0.02, 0, null, 0.003);
          break;
        }
        case 'kill': {
          if (!ready('kill', 0.045)) return;
          noise({ dur: 0.24, vol: 0.085, f0: 950, f1: 160, q: 0.7, type: 'lowpass' });
          tone('sine', 155, 42, 0.24, 0.105, 0, null, 0.004);
          break;
        }
        case 'bigKill': {
          if (!ready('bigKill', 0.05)) return;
          noise({ dur: 0.42, vol: 0.14, f0: 1250, f1: 120, q: 0.7, type: 'lowpass' });
          tone('sine', 118, 34, 0.42, 0.14, 0, null, 0.004);
          tone('sawtooth', 220, 55, 0.24, 0.035, 0.02);
          break;
        }
        case 'bossDie': {
          noise({ dur: 0.95, vol: 0.2, f0: 1700, f1: 70, q: 0.6, type: 'lowpass' });
          tone('sine', 150, 26, 0.95, 0.2, 0, null, 0.005);
          tone('sawtooth', 320, 45, 0.55, 0.06, 0.02);
          tone('triangle', 523.25, 523.25, 0.35, 0.045, 0.16);
          tone('triangle', 783.99, 783.99, 0.35, 0.04, 0.25);
          tone('triangle', 1046.5, 1046.5, 0.5, 0.04, 0.34);
          break;
        }
        case 'hurt': {
          tone('sawtooth', 210, 52, 0.28, 0.115, 0, null, 0.004);
          noise({ dur: 0.22, vol: 0.055, f0: 750, f1: 220, q: 0.8, type: 'lowpass' });
          break;
        }
        case 'dash': {
          tone('sine', 230, 920, 0.17, 0.065, 0, null, 0.01);
          noise({ dur: 0.17, vol: 0.045, f0: 600, f1: 2500, q: 0.9 });
          break;
        }
        case 'nova': {
          tone('sawtooth', 620, 110, 0.42, 0.075, 0, null, 0.008);
          tone('sine', 140, 42, 0.5, 0.14, 0, null, 0.006);
          tone('triangle', 1240, 320, 0.28, 0.035, 0.02, null, 0.02);
          noise({ dur: 0.48, vol: 0.11, f0: 2600, f1: 180, q: 0.7, type: 'lowpass' });
          break;
        }
        case 'ward': {
          tone('sine', 300, 660, 0.24, 0.065, 0, null, 0.01);
          tone('triangle', 660, 1320, 0.38, 0.045, 0.09, null, 0.01);
          noise({ dur: 0.34, vol: 0.028, f0: 3800, f1: 6200, q: 0.8, type: 'highpass' });
          break;
        }
        case 'block': {
          if (!ready('block', 0.07)) return;
          tone('square', 1080, 620, 0.07, 0.028, 0, null, 0.004);
          noise({ dur: 0.06, vol: 0.02, f0: 4200, q: 1.2, type: 'highpass' });
          break;
        }
        case 'purge': {
          noise({ dur: 1.55, vol: 0.25, f0: 2400, f1: 45, q: 0.55, type: 'lowpass' });
          tone('sine', 96, 20, 1.35, 0.24, 0, null, 0.004);
          tone('sawtooth', 330, 36, 0.85, 0.09, 0.02, null, 0.01);
          tone('triangle', 392, 392, 0.62, 0.04, 0.28, null, 0.05);
          tone('triangle', 587.33, 587.33, 0.7, 0.036, 0.42, null, 0.05);
          tone('triangle', 880, 880, 0.85, 0.032, 0.58, null, 0.05);
          noise({ dur: 0.5, vol: 0.08, f0: 900, f1: 140, q: 0.7, type: 'lowpass', when: 0.18 });
          break;
        }
        case 'xp': {
          if (!ready('xp', 0.038)) return;
          tone('sine', 880 + Math.random() * 140, 1340 + Math.random() * 120, 0.05, 0.018, 0, null, 0.003);
          break;
        }
        case 'heal': {
          tone('sine', 520, 760, 0.14, 0.05, 0, null, 0.008);
          tone('sine', 780, 1080, 0.2, 0.045, 0.08, null, 0.008);
          noise({ dur: 0.2, vol: 0.016, f0: 4000, q: 0.7, type: 'highpass', when: 0.02 });
          break;
        }
        case 'levelup': {
          const notes = [523.25, 659.25, 783.99, 1046.5];
          notes.forEach((f, i) => tone('triangle', f, f, 0.3, 0.06, i * 0.075, null, 0.012));
          tone('sine', 130.81, 130.81, 0.5, 0.07, 0, null, 0.02);
          break;
        }
        case 'upgrade': {
          tone('square', 700, 1050, 0.07, 0.042, 0, null, 0.004);
          tone('triangle', 1050, 1400, 0.1, 0.035, 0.055, null, 0.004);
          noise({ dur: 0.12, vol: 0.022, f0: 3200, f1: 5200, q: 0.8, when: 0.03 });
          break;
        }
        case 'ui': {
          tone('square', 520, 760, 0.045, 0.022, 0, null, 0.003);
          break;
        }
        case 'start': {
          tone('sawtooth', 110, 440, 0.34, 0.05, 0, null, 0.05);
          tone('square', 440, 880, 0.24, 0.026, 0.16, null, 0.02);
          noise({ dur: 0.42, vol: 0.04, f0: 380, f1: 3200, q: 0.8, when: 0.03 });
          break;
        }
        case 'wave': {
          tone('sawtooth', 98, 196, 0.28, 0.045, 0, null, 0.02);
          tone('triangle', 196, 392, 0.34, 0.03, 0.08, null, 0.02);
          noise({ dur: 0.22, vol: 0.02, f0: 500, f1: 1600, q: 0.8 });
          break;
        }
        case 'waveClear': {
          const notes = [392, 523.25, 659.25];
          notes.forEach((f, i) => tone('triangle', f, f, 0.22, 0.046, i * 0.07, null, 0.01));
          tone('sine', 130.81, 130.81, 0.3, 0.05, 0, null, 0.015);
          break;
        }
        case 'boss': {
          tone('sawtooth', 146.83, 138.59, 0.34, 0.06, 0, null, 0.01);
          tone('sawtooth', 146.83, 138.59, 0.34, 0.06, 0.4, null, 0.01);
          tone('sine', 55, 52, 0.85, 0.11, 0, null, 0.02);
          noise({ dur: 0.45, vol: 0.045, f0: 700, f1: 250, q: 0.8, type: 'lowpass' });
          break;
        }
        case 'bossShoot': {
          if (!ready('bossShoot', 0.08)) return;
          tone('sine', 95, 42, 0.3, 0.1, 0, null, 0.006);
          noise({ dur: 0.24, vol: 0.07, f0: 800, f1: 200, q: 0.8, type: 'lowpass' });
          break;
        }
        case 'bossPhase': {
          tone('sawtooth', 185, 90, 0.48, 0.075, 0, null, 0.008);
          noise({ dur: 0.52, vol: 0.11, f0: 1100, f1: 100, q: 0.7, type: 'lowpass' });
          tone('sine', 72, 34, 0.52, 0.12, 0, null, 0.008);
          break;
        }
        case 'enemyShoot': {
          if (!ready('enemyShoot', 0.045)) return;
          tone('triangle', 330, 155, 0.09, 0.028, 0, null, 0.004);
          noise({ dur: 0.05, vol: 0.016, f0: 900, q: 1.1 });
          break;
        }
        case 'gameover': {
          const notes = [392.0, 329.63, 261.63, 196.0, 130.81];
          notes.forEach((f, i) => {
            tone('sawtooth', f, f * 0.97, 0.32, 0.05, i * 0.17, null, 0.02);
            tone('triangle', f, f * 0.97, 0.3, 0.03, i * 0.17, null, 0.02);
          });
          tone('sine', 65.41, 32.7, 1.05, 0.11, 0, null, 0.02);
          noise({ dur: 0.8, vol: 0.075, f0: 650, f1: 80, q: 0.7, type: 'lowpass' });
          break;
        }
        default:
          break;
      }
    }

    return { init, resume, setMuted, setVolume, isMuted, play };
  })();

  /* ───────────────────────────── Canvas & view ───────────────────────────── */

  const view = { w: 1, h: 1, dpr: 1, zoom: 1, worldW: 1, worldH: 1 };
  const camera = { x: 0, y: 0 };
  const mouse = { x: 640, y: 360, down: false, inside: true, overUI: false, initialized: false, recentAt: 0 };
  const input = { keys: new Set() };
  const touch = { moveX: 0, moveY: 0, aimX: 0, aimY: 0, aiming: false, pointers: { move: null, aim: null } };
  const stickResetters = [];
  let inputMode = 'desktop';
  let settings = loadSettings();
  let daily = loadDailyProgress();
  let optionsReturn = 'menu';
  let treeReturn = 'pause';
  let campaign = loadCampaign();
  let online = { available: false, user: null, profile: null, syncedAt: 0 };
  let selectedPlanet = campaign.planet;
  let selectedLevel = clamp((campaign.progress[selectedPlanet] || 0) + 1, 1, 5);
  let rankedStake = 50;
  let leaderboardSort = 'power';
  let leaderboardRows = [];
  let leaderboardNote = '';
  let accountReturn = 'menu';
  let accountMode = 'signin';
  let syncTimer = 0;
  let pendingSync = false;
  let lastResult = null;

  const glowCache = new Map();
  function getGlow(color) {
    let c = glowCache.get(color);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const g = c.getContext('2d');
    const grad = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, hexA(color, 0.92));
    grad.addColorStop(0.32, hexA(color, 0.48));
    grad.addColorStop(0.68, hexA(color, 0.12));
    grad.addColorStop(1, hexA(color, 0));
    g.fillStyle = grad;
    g.fillRect(0, 0, 64, 64);
    glowCache.set(color, c);
    return c;
  }
  function drawGlow(x, y, radius, color, alpha = 1) {
    const s = getGlow(color);
    ctx.globalAlpha = alpha;
    ctx.drawImage(s, x - radius, y - radius, radius * 2, radius * 2);
    ctx.globalAlpha = 1;
  }

  /* ───────────────────────────── Runtime state ───────────────────────────── */

  let game;
  let player;
  let nextEntityId = 1;
  let bestScore = loadBest();
  let menuTime = 0;
  let bannerTimer = 0;
  let mobileNoteTimer = 0;
  let lastFrame = performance.now();
  const hudCache = {};
  let coop = createCoopState();
  let coopNetBound = false;

  const dust = [];
  for (let i = 0; i < 120; i++) {
    dust.push({
      x: rand(0, WORLD.w), y: rand(0, WORLD.h), s: rand(0.8, 2.0), a: rand(0.12, 0.34),
      v: rand(4, 15), ph: rand(0, TAU),
    });
  }

  function createEmptyGame() {
    return {
      state: 'menu',
      mode: 'endless', planet: 0, level: 0, totalWaves: 0, waveTotalSpawns: 1, creditsEarned: 0, levelEnding: 0, duel: null,
      wave: 0, waveActive: false, waveTimer: 0, intermission: 0,
      spawnQueue: [], spawnCursor: 0, spawnMarkers: [],
      enemies: [], bullets: [], enemyBullets: [], pickups: [], particles: [], floaters: [], shockwaves: [], ghosts: [],
      score: 0, kills: 0, elapsed: 0, combo: 0, comboTimer: 0, maxCombo: 0,
      shake: 0, damageFlash: 0, healFlash: 0, hitstop: 0, crosshairPulse: 0,
      boss: null, pendingLevelUps: 0, healPity: 0, levelChoices: [],
      missions: [], missionsCompleted: 0, missionsIssued: 0, waveDamaged: false,
      purgeCharge: 0, purgeGoal: PURGE_GOAL, purgeFlash: 0, purgeRings: 0, purging: false,
    };
  }

  function createPlayer() {
    return {
      x: WORLD.w / 2, y: WORLD.h / 2, vx: 0, vy: 0, radius: 15, angle: 0,
      hp: 100, maxHp: 100, speed: 340, fireRate: 7.5, damage: 17, projSpeed: 1150,
      projectiles: 1, pierce: 0, critChance: 0.06, critMult: 2.2, bounce: 0,
      magnet: 135, xpGain: 1, dashCd: 1.5, dashTimer: 0, dashTime: 0, dashX: 1, dashY: 0,
      invuln: 0, fireTimer: 0, recoil: 0, level: 1, xp: 0, up: {},
      novaCd: NOVA_CD, novaTimer: 0, novaDamage: NOVA_DAMAGE, novaRadius: NOVA_RADIUS,
      wardCd: WARD_CD, wardTimer: 0, wardTime: 0, wardDuration: WARD_TIME, regen: 0, nukeGain: 1, wardBlockAt: -1,
      knockX: 0, knockY: 0, moveX: 0, moveY: 0, dead: false, thrusterAcc: 0, ghostAcc: 0,
      scoreMult: 1, healBonus: 0, adrenaline: 0, overdrive: 0, creditMult: 1,
    };
  }

  function shipPower(upgrades = campaign.upgrades) {
    let power = 100;
    for (const def of SHIP_UPGRADES) power += (upgrades[def.id] || 0) * (POWER_WEIGHTS[def.id] || 0);
    return power;
  }

  function shipUpgradeCost(def, currentLevel) {
    return Math.round(def.baseCost * Math.pow(1.55, currentLevel));
  }

  function roundTo(n, digits = 2) {
    const m = Math.pow(10, digits);
    return Math.round(n * m) / m;
  }

  function buildShipSnapshot(frameId = settings.frame, upgrades = campaign.upgrades) {
    const p = createPlayer();
    (FRAMES[frameId] || FRAMES.vanguard).apply(p);
    const up = {};
    for (const def of SHIP_UPGRADES) up[def.id] = clamp(Math.round(Number(upgrades && upgrades[def.id]) || 0), 0, def.max);
    const maxHp = Math.round(p.maxHp + up.hull * 15);
    const damage = roundTo(p.damage * (1 + 0.07 * up.cannon), 2);
    const fireRate = roundTo(p.fireRate * (1 + 0.045 * up.rapid), 2);
    const speed = Math.round(p.speed * (1 + 0.035 * up.engine));
    const dashCd = roundTo(Math.max(0.55, p.dashCd * (1 - 0.04 * up.phase)), 2);
    return {
      frame: (FRAMES[frameId] || FRAMES.vanguard).id,
      maxHp, damage, fireRate, projSpeed: 1150, speed, dashCd,
      critChance: roundTo(p.critChance, 3), critMult: p.critMult, xpGain: roundTo(p.xpGain, 2),
      projectiles: 1, pierce: 0, bounce: 0, power: shipPower(up), upgrades: up,
    };
  }

  function applyShipSnapshot(p, ship) {
    if (!ship) return;
    p.maxHp = ship.maxHp;
    p.hp = ship.maxHp;
    p.damage = ship.damage;
    p.fireRate = ship.fireRate;
    p.speed = ship.speed;
    p.dashCd = ship.dashCd;
    p.critChance = ship.critChance;
    p.critMult = ship.critMult;
    p.xpGain = ship.xpGain;
    p.creditMult = 1 + 0.08 * ((ship.upgrades && ship.upgrades.salvage) || 0);
  }

  function detectInputMode() {
    if (settings.input === 'touch' || settings.input === 'desktop') return settings.input;
    const mm = window.matchMedia ? window.matchMedia.bind(window) : null;
    const coarse = mm ? mm('(pointer: coarse)').matches : false;
    const noHover = mm ? mm('(hover: none)').matches : false;
    const hasTouch = (navigator.maxTouchPoints || 0) > 0 || 'ontouchstart' in window;
    const uaMobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    if (hasTouch && coarse && noHover) return 'touch';
    if (hasTouch && uaMobile && (coarse || window.innerWidth <= 1024)) return 'touch';
    return 'desktop';
  }
  function autoAimEnabled() {
    // Aim assist is a Ranked-only rule. Planets and Endless use manual aim.
    return !!game && game.mode === 'ranked';
  }
  function resetAllSticks() {
    for (const reset of stickResetters) reset();
  }
  function setInputProfile(mode) {
    const changed = mode !== inputMode || document.body.dataset.input !== mode;
    inputMode = mode;
    document.body.dataset.input = mode;
    if (changed) resetAllSticks();
    return changed;
  }
  function viewW() { return view.worldW || view.w; }
  function viewH() { return view.worldH || view.h; }

  function cameraPadX() {
    const z = view.zoom || 1;
    return Math.max(0, Math.min(viewW() * 0.3, 110 / z));
  }
  function cameraPadY() {
    const z = view.zoom || 1;
    return Math.max(0, Math.min(viewH() * 0.34, 200 / z));
  }
  function clampCamX(x) {
    const w = viewW();
    const min = -cameraPadX();
    const max = WORLD.w - w + cameraPadX();
    if (min > max) return (WORLD.w - w) / 2;
    return clamp(x, min, max);
  }
  function clampCamY(y) {
    const h = viewH();
    const min = -cameraPadY();
    const max = WORLD.h - h + cameraPadY();
    if (min > max) return (WORLD.h - h) / 2;
    return clamp(y, min, max);
  }
  function cameraTargetFor(p) {
    if (game && game.mode === 'ranked' && game.duel) {
      const cx = clampCamX(game.duel.cx - viewW() / 2);
      const cy = clampCamY(game.duel.cy - viewH() / 2);
      return { x: cx, y: cy };
    }
    let lookX = Math.cos(p.angle) * 34;
    let lookY = Math.sin(p.angle) * 34;
    // During a boss fight, keep both the pilot and the giant boss in frame.
    // The shift is capped by screen size so the pilot never slides under the HUD.
    if (game && game.boss && !game.boss.dead && (game.state === 'playing' || (game.mode === 'coop' && game.state === 'paused'))) {
      const dx = game.boss.x - p.x;
      const dy = game.boss.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const shiftCap = Math.min(viewW() * 0.18, viewH() * 0.14, 190);
      const shift = Math.min(shiftCap, d * 0.55);
      lookX = (dx / d) * shift;
      lookY = (dy / d) * shift;
    }
    return {
      x: clampCamX(p.x + lookX - viewW() / 2),
      y: clampCamY(p.y + lookY - viewH() / 2),
    };
  }
  function resetCamera() {
    const t = cameraTargetFor(player);
    camera.x = t.x;
    camera.y = t.y;
  }

  function resize() {
    view.w = Math.max(1, window.innerWidth);
    view.h = Math.max(1, window.innerHeight);
    view.dpr = Math.min(2, window.devicePixelRatio || 1);
    setInputProfile(detectInputMode());
    document.body.classList.toggle('compact-ui', inputMode === 'touch' || view.w <= 600);
    view.zoom = inputMode === 'touch' ? clamp(Math.min(view.w, view.h) / 720, 0.64, 1) : 1;
    view.worldW = view.w / view.zoom;
    view.worldH = view.h / view.zoom;
    canvas.width = Math.round(view.w * view.dpr);
    canvas.height = Math.round(view.h * view.dpr);
    canvas.style.width = view.w + 'px';
    canvas.style.height = view.h + 'px';
    if (!mouse.initialized) {
      mouse.x = view.w * 0.65;
      mouse.y = view.h * 0.52;
      mouse.initialized = true;
    }
    resetCamera();
  }

  /* ───────────────────────────── Effects helpers ───────────────────────────── */

  function addParticle(p) {
    if (game.particles.length > 700) game.particles.splice(0, 30);
    game.particles.push(p);
  }

  function emit(x, y, count, color, opts = {}) {
    const speed = opts.speed || [60, 300];
    const life = opts.life || [0.22, 0.5];
    const size = opts.size || [1.1, 2.6];
    const spread = opts.spread === undefined ? TAU : opts.spread;
    const baseAngle = opts.angle === undefined ? 0 : opts.angle;
    const drag = opts.drag === undefined ? 2.8 : opts.drag;
    const dotChance = opts.dotChance || 0;
    for (let i = 0; i < count; i++) {
      const a = spread >= TAU ? rand(0, TAU) : baseAngle + rand(-spread / 2, spread / 2);
      const sp = rand(speed[0], speed[1]);
      const l = rand(life[0], life[1]);
      addParticle({
        x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp,
        life: l, maxLife: l, size: rand(size[0], size[1]), color, drag,
        dot: Math.random() < dotChance,
      });
    }
  }

  function addShockwave(x, y, maxR, life, color, width = 3) {
    if (game.shockwaves.length > 48) game.shockwaves.shift();
    game.shockwaves.push({ x, y, maxR, life, maxLife: life, color, width });
  }

  function addFloater(x, y, text, color = '#e8f8ff', size = 13, opts = {}) {
    if (game.floaters.length > 80) game.floaters.shift();
    const life = opts.life || 0.65;
    game.floaters.push({
      x: x + rand(-5, 5), y, vx: opts.vx === undefined ? rand(-12, 12) : opts.vx,
      vy: opts.vy === undefined ? -52 : opts.vy, life, maxLife: life, text, color, size,
    });
  }

  function addShake(amount) {
    const mult = settings.shake === 'off' ? 0 : settings.shake === 'low' ? 0.4 : 1;
    game.shake = Math.min(22, Math.max(game.shake, amount * mult));
  }

  function haptic(pattern) {
    if (inputMode !== 'touch') return;
    try {
      if (navigator.vibrate) navigator.vibrate(pattern);
    } catch (err) { /* ignore */ }
  }

  /* ───────────────────────────── Toasts & notices ───────────────────────────── */

  function compactUiActive() {
    return document.body.classList.contains('compact-ui') || inputMode === 'touch' || window.innerWidth <= 600;
  }

  function showMobileNote(kicker, title, accent = '#3df5ff') {
    const el = ui.mobileNote;
    if (!el) return;
    window.clearTimeout(mobileNoteTimer);
    el.style.setProperty('--note-accent', accent);
    ui.mobileNoteKicker.textContent = kicker || '';
    ui.mobileNoteTitle.textContent = title || '';
    el.hidden = false;
    el.classList.remove('show');
    void el.offsetWidth;
    el.classList.add('show');
    mobileNoteTimer = window.setTimeout(() => {
      el.classList.remove('show');
      mobileNoteTimer = window.setTimeout(() => { el.hidden = true; }, 260);
    }, 1700);
  }

  function showToast(kicker, title, detail, accent = '#3df5ff', duration = 2800) {
    if (compactUiActive()) {
      showMobileNote(kicker, title, accent);
      return;
    }
    if (!ui.toasts) return;
    while (ui.toasts.children.length >= 3) ui.toasts.firstElementChild.remove();
    const el = document.createElement('div');
    el.className = 'toast';
    el.style.setProperty('--toast-accent', accent);
    el.innerHTML = `<span class="toast-kicker"></span><strong class="toast-title"></strong><p class="toast-detail"></p>`;
    el.children[0].textContent = kicker || '';
    el.children[1].textContent = title || '';
    el.children[2].textContent = detail || '';
    ui.toasts.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    window.setTimeout(() => {
      el.classList.remove('show');
      window.setTimeout(() => el.remove(), 350);
    }, duration);
  }

  function explodeVisual(x, y, color, radius, count, shake) {
    emit(x, y, count, color, {
      speed: [80, 150 + radius * 11], life: [0.25, 0.68], size: [1.2, 3.2], drag: 2.5, dotChance: 0.2,
    });
    emit(x, y, Math.ceil(count * 0.28), '#ffffff', {
      speed: [60, 100 + radius * 7], life: [0.12, 0.3], size: [1, 2.2], drag: 3.5, dotChance: 0.4,
    });
    addShockwave(x, y, Math.max(40, radius * 3.4), 0.38, color, radius > 28 ? 4 : 2.6);
    addShockwave(x, y, Math.max(26, radius * 2.0), 0.26, '#ffffff', radius > 28 ? 2.6 : 1.8);
    addShake(shake);
  }

  /* ───────────────────────────── Active power visuals ───────────────────────────── */

  function novaVisual(x, y, radius, color) {
    const col = color || '#3df5ff';
    addShockwave(x, y, radius * 1.15, 0.52, '#ff45d8', 7);
    addShockwave(x, y, radius * 0.82, 0.42, col, 4.5);
    addShockwave(x, y, radius * 0.44, 0.3, '#ffffff', 2.6);
    emit(x, y, 46, '#ff45d8', { speed: [180, radius * 2.4], life: [0.25, 0.62], size: [1.4, 3.1], drag: 3.2, dotChance: 0.36 });
    emit(x, y, 26, col, { speed: [100, radius * 1.7], life: [0.2, 0.5], size: [1.1, 2.5], drag: 3.5, dotChance: 0.26 });
    Sound.play('nova');
  }

  function wardVisual(x, y) {
    addShockwave(x, y, 92, 0.44, '#b6ff5c', 4.5);
    addShockwave(x, y, 58, 0.36, '#3df5ff', 2.6);
    emit(x, y, 20, '#b6ff5c', { speed: [40, 220], life: [0.2, 0.5], size: [1, 2.4], drag: 3.6, dotChance: 0.32 });
    Sound.play('ward');
  }

  function purgeVisual(x, y) {
    game.purgeFlash = 1;
    addShockwave(x, y, 1650, 1.45, '#ffd23f', 18);
    addShockwave(x, y, 1220, 1.25, '#ff45d8', 12);
    addShockwave(x, y, 860, 1.05, '#3df5ff', 8);
    addShockwave(x, y, 480, 0.78, '#ffffff', 6);
    emit(x, y, 150, '#ffd23f', { speed: [200, 1600], life: [0.4, 1.15], size: [1.6, 4.1], drag: 1.8, dotChance: 0.32 });
    emit(x, y, 90, '#ff45d8', { speed: [120, 980], life: [0.35, 0.95], size: [1.4, 3.4], drag: 2.1, dotChance: 0.35 });
    emit(x, y, 64, '#3df5ff', { speed: [100, 760], life: [0.3, 0.85], size: [1.2, 3], drag: 2.3, dotChance: 0.3 });
    addShake(24);
    Sound.play('purge');
    haptic(70);
  }

  /* ───────────────────────────── Contracts, daily & scoring ───────────────────────────── */

  let missionRefs = [];

  function rewardLabel(reward) {
    switch (reward.type) {
      case 'heal': return `Repair ${reward.amount} HP · +${formatScore(reward.bonus)} score`;
      case 'xp': return `+${reward.amount} XP · +${formatScore(reward.bonus)} score`;
      case 'overdrive': return `${reward.amount}s Overdrive · +${formatScore(reward.bonus)} score`;
      default: return `+${formatScore(reward.amount)} score`;
    }
  }

  function getDailyDef() {
    return DAILY_DEFS[daily.defIndex] || DAILY_DEFS[0];
  }

  function renderDailyUI() {
    const def = getDailyDef();
    const prog = Math.min(daily.progress, def.goal);
    const pct = clamp(daily.progress / def.goal, 0, 1) * 100;
    ui.dailyTitle.textContent = def.title;
    ui.dailyDesc.textContent = def.claimed ? `${def.desc(def.goal)}. Cache claimed, come back tomorrow.` : `${def.desc(def.goal)} · ${def.reward}`;
    ui.dailyProg.textContent = `${formatScore(prog)} / ${formatScore(def.goal)}`;
    ui.dailyFill.style.width = pct.toFixed(1) + '%';
    ui.dailyState.textContent = daily.claimed ? 'CLAIMED' : 'ACTIVE';
    ui.menuDaily.classList.toggle('claimed', daily.claimed);
  }

  function progressDaily(event, amount) {
    if (!daily || daily.claimed) return;
    const def = getDailyDef();
    if (def.event !== event) return;
    if (event === 'wave') daily.progress = Math.max(daily.progress, amount);
    else daily.progress += amount;
    const completedNow = daily.progress >= def.goal;
    daily.progress = Math.min(def.goal, daily.progress);
    if (completedNow) daily.claimed = true;
    saveDailyProgress();
    renderDailyUI();
    if (completedNow && game && game.state !== 'menu') {
      awardScore(1000);
      player.hp = player.maxHp;
      player.overdrive = Math.max(player.overdrive || 0, 8);
      game.healFlash = 1;
      addShockwave(player.x, player.y, 180, 0.55, '#ffd166', 4);
      emit(player.x, player.y, 28, '#ffd166', { speed: [80, 380], life: [0.3, 0.7], size: [1.3, 3], dotChance: 0.3 });
      showToast('DAILY DIRECTIVE COMPLETE', def.title, '+1,000 score · full repair · 8s Overdrive', '#ffd166', 3800);
      Sound.play('levelup');
    }
  }

  function awardScore(amount) {
    const value = Math.max(0, Math.round(amount || 0));
    if (!value) return;
    game.score += value;
    if (game.state !== 'menu') progressDaily('score', value);
  }

  function pickMissionDef(excludeId) {
    const taken = new Set(game.missions.map((m) => m.id));
    if (excludeId) taken.add(excludeId);
    let pool = MISSION_POOL.filter((d) => !taken.has(d.id));
    if (!pool.length) pool = MISSION_POOL.filter((d) => d.id !== excludeId);
    return pick(pool.length ? pool : MISSION_POOL);
  }

  function issueMission(def) {
    const tier = 1 + Math.floor((game.missionsCompleted || 0) / 3);
    const goal = Math.max(1, Math.round(def.goal(tier, game.wave)));
    const reward = def.reward(tier, game.wave);
    let progress = 0;
    if (def.id === 'wave') progress = Math.min(goal, Math.max(0, game.wave));
    else if (def.id === 'combo') progress = Math.min(goal, game.combo || 0);
    return {
      id: def.id, title: def.title, color: def.color, desc: def.desc(goal),
      goal, progress, reward, completed: false, replaceTimer: 0,
    };
  }

  function initMissions() {
    game.missions = [];
    game.missionsCompleted = 0;
    game.missionsIssued = 0;
    for (let i = 0; i < 3; i++) {
      game.missions.push(issueMission(pickMissionDef()));
      game.missionsIssued++;
    }
    buildMissionDom();
  }

  function buildMissionDom() {
    ui.missionList.innerHTML = game.missions.map((m, i) => (
      `<div class="mission-item" data-index="${i}" style="--m-color:${m.color}">` +
      `<div class="mission-top"><span class="mission-title">${m.title}</span><span class="mission-prog" data-role="prog">0/${m.goal}</span></div>` +
      `<i class="mission-bar"><b data-role="fill"></b></i>` +
      `<span class="mission-reward">${rewardLabel(m.reward)}</span>` +
      `</div>`
    )).join('');
    missionRefs = Array.from(ui.missionList.children).map((el) => ({
      el,
      prog: el.querySelector('[data-role="prog"]'),
      fill: el.querySelector('[data-role="fill"]'),
    }));
    syncMissionHud(true);
  }

  function syncMissionHud(force = false) {
    if (!ui.missionPanel) return;
    const total = game.missions.length || 3;
    const activeCount = game.missions.filter((m) => !m.completed).length;
    const doneText = `DONE ${game.missionsCompleted || 0}`;
    if (force || hudCache.missionDone !== doneText) {
      hudCache.missionDone = doneText;
      ui.missionCount.textContent = doneText;
    }
    for (let i = 0; i < missionRefs.length; i++) {
      const m = game.missions[i];
      const ref = missionRefs[i];
      if (!m || !ref) continue;
      const pct = clamp(m.progress / m.goal, 0, 1) * 100;
      const progText = m.completed ? 'CLEAR' : `${Math.floor(Math.min(m.progress, m.goal))}/${m.goal}`;
      if (ref.prog.textContent !== progText) ref.prog.textContent = progText;
      const w = pct.toFixed(0) + '%';
      if (ref.fill.style.width !== w) ref.fill.style.width = w;
      const done = m.completed;
      if (ref.el.classList.contains('done') !== done) ref.el.classList.toggle('done', done);
    }
    // Mobile ticker always shows the next unfinished contract.
    let focusIdx = game.missions.findIndex((m) => m && !m.completed);
    if (focusIdx === -1) focusIdx = 0;
    const fm = game.missions[focusIdx];
    if (fm) {
      const tag = game.missions.every((m) => m.completed) ? 'REDEPLOYING' : `CONTRACT ${focusIdx + 1}/${total}`;
      const prog = fm.completed ? 'CLEAR' : `${Math.floor(Math.min(fm.progress, fm.goal))}/${fm.goal}`;
      const pct = (fm.completed ? 100 : clamp(fm.progress / fm.goal, 0, 1) * 100).toFixed(1) + '%';
      if (force || hudCache.tickerTag !== tag) { hudCache.tickerTag = tag; ui.tickerTag.textContent = tag; }
      if (force || hudCache.tickerTitle !== fm.title) {
        hudCache.tickerTitle = fm.title;
        ui.tickerTitle.textContent = fm.title;
        ui.tickerTitle.style.color = fm.color;
      }
      if (force || hudCache.tickerProg !== prog) { hudCache.tickerProg = prog; ui.tickerProg.textContent = prog; }
      if (force || hudCache.tickerFill !== pct) { hudCache.tickerFill = pct; ui.tickerFill.style.width = pct; ui.tickerFill.style.background = fm.color; }
    }
  }

  function grantMissionReward(reward) {
    switch (reward.type) {
      case 'heal':
        player.hp = Math.min(player.maxHp, player.hp + reward.amount);
        game.healFlash = 0.9;
        emit(player.x, player.y, 16, '#8cff6b', { speed: [60, 280], life: [0.25, 0.55], size: [1.2, 2.5], dotChance: 0.35 });
        if (reward.bonus) awardScore(reward.bonus);
        break;
      case 'xp':
        if (reward.bonus) awardScore(reward.bonus);
        addXp(reward.amount);
        break;
      case 'overdrive':
        player.overdrive = Math.max(player.overdrive || 0, reward.amount);
        addShockwave(player.x, player.y, 100, 0.35, '#ffd166', 2.6);
        emit(player.x, player.y, 12, '#ffd166', { speed: [60, 260], life: [0.2, 0.45], size: [1.1, 2.4], dotChance: 0.3 });
        if (reward.bonus) awardScore(reward.bonus);
        break;
      default:
        awardScore(reward.amount);
        break;
    }
  }

  function completeMission(m) {
    if (!m || m.completed) return;
    m.completed = true;
    m.progress = m.goal;
    m.replaceTimer = 2.1;
    game.missionsCompleted += 1;
    grantMissionReward(m.reward);
    if (!compactUiActive()) addFloater(player.x, player.y - 48, `CONTRACT CLEAR · ${m.title}`, '#ffd166', 16, { life: 1.2, vy: -44, vx: 0 });
    showToast('CONTRACT COMPLETE', m.title, rewardLabel(m.reward), '#ffd166', 3200);
    haptic([18, 35, 24]);
    Sound.play('upgrade');
    progressDaily('contract', 1);
    syncMissionHud(true);
  }

  function trackMission(event, amount = 1, opts = {}) {
    if (!game || !game.missions || !game.missions.length) return;
    for (const m of game.missions) {
      if (!m || m.completed || m.id !== event) continue;
      if (opts.set) m.progress = Math.max(m.progress, amount);
      else m.progress += amount;
      m.progress = Math.min(m.goal, m.progress);
      if (m.progress >= m.goal) completeMission(m);
    }
  }

  function updateMissions(dt) {
    let rebuilt = false;
    for (let i = 0; i < game.missions.length; i++) {
      const m = game.missions[i];
      if (!m || !m.completed) continue;
      m.replaceTimer -= dt;
      if (m.replaceTimer <= 0) {
        const next = issueMission(pickMissionDef(m.id));
        game.missions[i] = next;
        game.missionsIssued += 1;
        rebuilt = true;
        showToast('NEW CONTRACT', next.title, next.desc, next.color, 2600);
        Sound.play('ui');
      }
    }
    if (rebuilt) buildMissionDom();
  }

  function applyFrameToPlayer(p) {
    const frame = FRAMES[settings.frame] || FRAMES.vanguard;
    frame.apply(p);
  }

  /* ───────────────────────────── Waves ───────────────────────────── */

  function planetWaveCount(level) {
    return level >= 5 ? 3 : level >= 3 ? 4 : 3;
  }

  function campaignHpMultiplier(boss) {
    const levelBase = [0.85, 1.12, 1.42, 1.78, 2.1][clamp(game.level - 1, 0, 4)];
    const planetBase = 1 + (game.planet - 1) * 0.52;
    const tiers = (campaign.upgrades.cannon || 0) + (campaign.upgrades.rapid || 0);
    const runLevel = player ? Math.max(0, player.level - 1) : 0;
    const powerScale = 1 + 0.045 * tiers + 0.022 * Math.min(20, runLevel);
    return levelBase * planetBase * powerScale * (boss ? 0.86 : 1);
  }

  function campaignHitDmgMultiplier() {
    return 1 + (game.planet - 1) * 0.045 + (game.level - 1) * 0.018;
  }

  function buildCampaignWave(wave) {
    const planet = game.planet;
    const level = game.level;
    const total = game.totalWaves;
    const pinfo = planetById(planet);
    if (level === 5 && wave === total) {
      const entries = [{ t: 1.55, type: pinfo.boss, elite: false }];
      const adds = 2 + Math.min(4, planet);
      for (let i = 0; i < adds; i++) {
        entries.push({ t: 5.0 + i * 1.7, type: i % 2 === 0 ? 'grunt' : 'mite', elite: false });
      }
      return entries;
    }
    const count = clamp(4 + level + wave * 2 + (planet - 1), 4, 23);
    const interval = clamp(0.78 - level * 0.055 - planet * 0.015, 0.36, 0.76);
    const pool = [{ type: 'grunt', w: 10 }, { type: 'mite', w: 1.5 + level * 0.3 }];
    if (level >= 2) pool.push({ type: 'spitter', w: 1.6 + planet * 0.2 });
    if (level >= 3) pool.push({ type: 'splitter', w: 1.4 + planet * 0.15 });
    if (level >= 4) pool.push({ type: 'brute', w: 0.7 + planet * 0.1 });
    const entries = [];
    let t = 0.95;
    for (let i = 0; i < count; i++) {
      const elite = level >= 3 && i > 0 && Math.random() < 0.03 * level + 0.015 * (planet - 1);
      entries.push({ t, type: weightedPick(pool), elite });
      t += interval * rand(0.72, 1.28);
      if (i > 0 && i % 6 === 5) t += 0.8;
    }
    return entries;
  }

  function campaignCreditValue(enemy) {
    const baseCr = { grunt: 4, mite: 2, spitter: 6, splitter: 8, brute: 16, boss: 140, colossus: 140, hive: 140 }[enemy.type] || 4;
    const levelMul = 1 + (game.level - 1) * 0.15;
    const planetMul = 1 + (game.planet - 1) * 0.6;
    const special = enemy.boss ? 1 : enemy.elite ? 2.2 : 1;
    return Math.max(1, Math.round(baseCr * levelMul * planetMul * special * (player.creditMult || 1)));
  }

  function awardCredits(amount, x, y, big = false) {
    if (game.mode !== 'planet' || amount <= 0) return;
    campaign.credits += amount;
    game.creditsEarned += amount;
    if (big) addFloater(x, y - 24, `+${amount} CR`, '#ffd166', 15, { life: 0.9, vy: -46 });
    saveCampaignLocal();
    queueCloudSync();
  }

  function buildWave(wave) {
    const entries = [];
    if (wave % 5 === 0) {
      const tier = wave / 5;
      const bossType = BOSS_CYCLE[(tier - 1) % BOSS_CYCLE.length];
      entries.push({ t: 1.7, type: bossType, elite: false });
      const adds = 3 + tier;
      for (let i = 0; i < adds; i++) {
        const addType = bossType === 'hive' ? (i % 2 === 0 ? 'mite' : 'grunt') : i % 3 === 2 ? 'spitter' : 'grunt';
        entries.push({ t: 5.4 + i * 1.75, type: addType, elite: false });
      }
      if (tier >= 2) entries.push({ t: 8.5, type: 'splitter', elite: false });
      if (tier >= 3) entries.push({ t: 12.0, type: 'brute', elite: false });
      if (tier >= 4) entries.push({ t: 15.0, type: 'spitter', elite: true });
      return entries;
    }

    const diff = DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot;
    const count = Math.min(46, Math.round((5 + wave * 1.65) * diff.count));
    const interval = clamp(0.74 - wave * 0.024, 0.3, 0.74);
    let t = 1.05;
    for (let i = 0; i < count; i++) {
      const pool = [{ type: 'grunt', w: 10 }];
      if (wave >= 2) pool.push({ type: 'spitter', w: 2.2 + Math.min(3.5, wave * 0.12) });
      if (wave >= 3) pool.push({ type: 'splitter', w: 1.6 + Math.min(3, wave * 0.1) });
      if (wave >= 4) pool.push({ type: 'brute', w: 0.8 + Math.min(2.2, wave * 0.07) });
      if (wave >= 6) pool.push({ type: 'mite', w: 1.5 });
      const type = weightedPick(pool);
      const elite = wave >= 7 && Math.random() < Math.min(0.2, 0.03 + (wave - 7) * 0.012);
      entries.push({ t, type, elite });
      t += interval * rand(0.7, 1.3);
      if (i > 0 && i % 6 === 5) t += 0.9;
    }
    return entries;
  }

  function enemiesRemaining() {
    let n = (game.spawnQueue.length - game.spawnCursor) + game.spawnMarkers.length;
    for (const e of game.enemies) if (!e.dead) n++;
    return n;
  }

  function beginWave() {
    game.wave += 1;
    game.waveActive = true;
    game.waveTimer = 0;
    game.waveDamaged = false;
    game.spawnQueue = game.mode === 'planet' ? buildCampaignWave(game.wave) : buildWave(game.wave);
    game.waveTotalSpawns = Math.max(1, game.spawnQueue.length);
    game.spawnCursor = 0;

    trackMission('wave', game.wave, { set: true });
    progressDaily('wave', game.wave);

    if (game.mode === 'planet') {
      const pinfo = planetById(game.planet);
      const total = game.totalWaves;
      const bossWave = game.level === 5 && game.wave === total;
      if (bossWave) {
        const bossDef = ENEMY_TYPES[pinfo.boss] || ENEMY_TYPES.boss;
        showBanner({
          kicker: `// WARNING · ${pinfo.name} // FINAL LEVEL`,
          title: `${bossDef.name.replace(/^THE /, '')} INBOUND`,
          sub: 'DESTROY THE PLANET BOSS TO UNLOCK THE NEXT WORLD',
          accent: pinfo.color, variant: 'danger', duration: 2600,
        });
        Sound.play('boss');
      } else {
        const sub = game.wave === 1
          ? (inputMode === 'touch' ? 'LEFT STICK MOVE · RIGHT STICK AIM · DASH' : 'WASD MOVE · MOUSE AIM · HOLD TO FIRE · SPACE DASH')
          : pick(WAVE_FLAVOR);
        showBanner({
          kicker: `// ${pinfo.name} // LEVEL ${game.level}`,
          title: `WAVE ${game.wave} / ${total}`,
          sub,
          accent: pinfo.color, duration: 2000,
        });
        Sound.play('wave');
      }
      return;
    }

    if (game.wave % 5 === 0) {
      const tier = game.wave / 5;
      const bossType = BOSS_CYCLE[(tier - 1) % BOSS_CYCLE.length];
      const bossDef = ENEMY_TYPES[bossType] || ENEMY_TYPES.boss;
      showBanner({
        kicker: `// WARNING · ${bossDef.bossTitle || 'MASSIVE SIGNATURE'}`,
        title: `${bossDef.name.replace(/^THE /, '')} INBOUND`,
        sub: `GIANT BOSS WAVE ${pad(game.wave)} · TIER ${roman(tier)} · SURVIVE THE BARRAGE`,
        accent: bossDef.color, variant: 'danger', duration: 2600,
      });
      Sound.play('boss');
    } else {
      const sub = game.wave === 1
        ? (inputMode === 'touch' ? 'LEFT STICK MOVE · RIGHT STICK AIM + FIRE · DASH' : 'WASD MOVE · MOUSE AIM · HOLD TO FIRE · SPACE DASH')
        : pick(WAVE_FLAVOR);
      showBanner({
        kicker: '// HOSTILE SIGNAL DETECTED',
        title: `WAVE ${pad(game.wave)}`,
        sub,
        accent: '#3df5ff', duration: 2300,
      });
      Sound.play('wave');
    }
  }

  function endWave() {
    game.waveActive = false;

    if (game.mode === 'planet') {
      const pinfo = planetById(game.planet);
      const last = game.wave >= game.totalWaves;
      const bonus = last ? 80 + game.level * 45 + game.planet * 30 : 30 + game.level * 10 + game.planet * 6;
      awardScore(bonus);
      const heal = Math.min(10, player.maxHp - player.hp);
      if (heal > 0.5) {
        player.hp = Math.min(player.maxHp, player.hp + heal);
        addFloater(player.x, player.y - 28, `+${Math.round(heal)} HP`, '#7dffb0', 14, { life: 0.85, vy: -52 });
      }
      for (const p of game.pickups) if (p.kind === 'xp') p.forced = true;
      if (last) {
        const clearBonus = Math.round((70 + game.level * 34) * (1 + (game.planet - 1) * 0.6));
        awardCredits(clearBonus, player.x, player.y, true);
        for (const p of game.pickups) if (p.kind === 'xp') p.forced = true;
        game.levelEnding = 1.15;
        showBanner({
          kicker: `// ${pinfo.name} // MISSION COMPLETE`,
          title: game.level === 5 ? 'PLANET CLEARED' : 'LEVEL CLEAR',
          sub: `+${clearBonus} CREDIT BONUS`,
          accent: '#ffd166', variant: 'clear', duration: 1500,
        });
      } else {
        game.intermission = 1.8;
        showBanner({
          kicker: `// ${pinfo.name} // LEVEL ${game.level}`,
          title: `WAVE ${game.wave} / ${game.totalWaves} CLEAR`,
          sub: 'NEXT WAVE INCOMING',
          accent: '#8cff6b', variant: 'clear', duration: 1600,
        });
      }
      Sound.play('waveClear');
      return;
    }

    const diff = DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot;
    const bonus = Math.round((40 + game.wave * 25) * diff.scoreMult);
    awardScore(bonus);
    if (!game.waveDamaged) trackMission('flawless', 1);
    const heal = Math.min(8, player.maxHp - player.hp);
    if (heal > 0.5) {
      player.hp = Math.min(player.maxHp, player.hp + heal);
      addFloater(player.x, player.y - 28, `+${Math.round(heal)} HP`, '#7dffb0', 14, { life: 0.85, vy: -52 });
    }
    game.intermission = 2.8;
    for (const p of game.pickups) if (p.kind === 'xp') p.forced = true;
    showBanner({
      kicker: '// SECTOR CLEARED',
      title: `WAVE ${pad(game.wave)} CLEAR`,
      sub: `+${bonus} BONUS · NEXT WAVE INCOMING`,
      accent: '#8cff6b', variant: 'clear', duration: 1800,
    });
    Sound.play('waveClear');
  }

  function findSpawnPos(radius, isBoss) {
    const margin = radius + 52;
    for (let i = 0; i < 42; i++) {
      const a = rand(0, TAU);
      const d = isBoss ? rand(310, 440) : rand(340, 640);
      const x = clamp(player.x + Math.cos(a) * d, margin, WORLD.w - margin);
      const y = clamp(player.y + Math.sin(a) * d, margin, WORLD.h - margin);
      const realD = Math.hypot(x - player.x, y - player.y);
      if (realD > (isBoss ? 280 : 270) && (realD < 760 || i > 22)) return { x, y };
    }
    return {
      x: clamp(player.x + (Math.random() < 0.5 ? -1 : 1) * rand(340, 520), margin, WORLD.w - margin),
      y: clamp(player.y + (Math.random() < 0.5 ? -1 : 1) * rand(260, 460), margin, WORLD.h - margin),
    };
  }

  function createSpawnMarker(type, elite) {
    const base = ENEMY_TYPES[type];
    const pos = findSpawnPos(base.radius, !!base.isBoss);
    const dur = base.isBoss ? 1.85 : 0.9;
    game.spawnMarkers.push({ x: pos.x, y: pos.y, type, elite, timer: dur, duration: dur });
  }

  function updateWaves(dt) {
    if (!game.waveActive) {
      game.intermission -= dt;
      if (game.intermission <= 0) beginWave();
      return;
    }
    game.waveTimer += dt;
    while (game.spawnCursor < game.spawnQueue.length && game.spawnQueue[game.spawnCursor].t <= game.waveTimer) {
      const s = game.spawnQueue[game.spawnCursor++];
      createSpawnMarker(s.type, s.elite);
    }
    for (let i = game.spawnMarkers.length - 1; i >= 0; i--) {
      const m = game.spawnMarkers[i];
      m.timer -= dt;
      if (m.timer <= 0) {
        game.spawnMarkers.splice(i, 1);
        spawnEnemy(m.type, m.x, m.y, m.elite, { spawnFx: true });
      }
    }
  }

  /* ───────────────────────────── Enemies ───────────────────────────── */

  function spawnEnemy(type, x, y, elite = false, opts = {}) {
    const base = ENEMY_TYPES[type];
    if (!base) return null;
    const boss = !!base.isBoss;
    const wave = Math.max(1, game.wave);
    let tier;
    let r;
    let maxHp;
    let speedMul;
    let dmgMul;
    let xpMul;
    let scoreMul;
    if (game.mode === 'planet') {
      // Planet enemies scale mainly by health, level and planet. Their attack patterns stay the same.
      tier = boss ? 1 : 0;
      r = boss ? base.radius * (1 + (game.planet - 1) * 0.045) : base.radius * (elite ? 1.22 : 1);
      maxHp = base.hp * campaignHpMultiplier(boss) * (elite ? 2.1 : 1) * (boss ? BOSS_HP_SCALE : ENEMY_HP_SCALE);
      speedMul = boss ? 1 : 1 + Math.min(0.12, (game.level - 1) * 0.015);
      dmgMul = campaignHitDmgMultiplier();
      xpMul = 1 + (game.planet - 1) * 0.15 + (game.level - 1) * 0.08;
      scoreMul = 1 + (game.planet - 1) * 0.5 + (game.level - 1) * 0.15;
    } else {
      const diff = DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot;
      tier = boss ? Math.max(1, Math.round(Math.max(5, game.wave) / 5)) : 0;
      const hpMul = boss
        ? 1 + (tier - 1) * 0.85
        : 1 + (wave - 1) * 0.16 + Math.pow(wave / 8, 2.1) * 0.2;
      dmgMul = Math.min(2.0, 1 + (wave - 1) * 0.028) * diff.enemyDmg;
      r = boss ? base.radius * (1 + (tier - 1) * 0.07) : base.radius * (elite ? 1.22 : 1);
      maxHp = base.hp * hpMul * (elite ? 2.1 : 1) * diff.enemyHp * (boss ? BOSS_HP_SCALE : ENEMY_HP_SCALE);
      speedMul = diff.enemySpeed * (boss ? 1 + (tier - 1) * 0.06 : 1 + Math.min(0.26, (wave - 1) * 0.012));
      xpMul = (boss ? 1 + (tier - 1) * 0.5 : 1);
      scoreMul = (boss ? tier : 1);
    }
    const attackKinds = base.attackKinds || ['radial', 'fan'];

    const e = {
      id: nextEntityId++, type, x, y, r, hp: maxHp, maxHp,
      speed: base.speed * speedMul * (elite ? 0.92 : 1),
      damage: base.damage * dmgMul, bulletDamage: (base.bulletDamage || 0) * dmgMul,
      xp: base.xp * (elite ? 2.2 : 1) * xpMul,
      score: base.score * (elite ? 2 : 1) * scoreMul,
      color: base.color,
      angle: Math.atan2(player.y - y, player.x - x),
      age: 0, spawnAge: 0.4, hitFlash: 0, dead: false,
      elite: !!elite && !boss, boss,
      bossKind: base.bossKind || null, bossTitle: base.bossTitle || '', bossName: base.name,
      attackKinds, attackIndex: Math.max(0, attackKinds.length - 1),
      knockX: 0, knockY: 0, pushX: 0, pushY: 0,
      wobble: rand(0, TAU), strafeDir: Math.random() < 0.5 ? -1 : 1,
      fireTimer: rand(0.7, 1.9), windup: 0, windupMax: 0.44,
      attackTimer: 2.0, nextKind: attackKinds[0], windupKind: attackKinds[0],
      windupMax: boss ? (BOSS_WINDUP[attackKinds[0]] || 0.62) : 0.44,
      tier, phase: 1, enraged: false,
    };

    game.enemies.push(e);
    if (boss) game.boss = e;

    if (opts.spawnFx !== false) {
      addShockwave(x, y, boss ? Math.max(190, r * 2.6) : r * 4.2, 0.45, e.elite ? '#ffd166' : base.color, boss ? 4 : 2.4);
      emit(x, y, boss ? 34 : 9, e.elite ? '#ffd166' : base.color, {
        speed: [40, boss ? 480 : 220], life: [0.2, 0.55], size: [1.1, 2.6], dotChance: 0.25,
      });
      if (boss) addShake(9);
    }
    return e;
  }

  function separateEnemies() {
    const es = game.enemies;
    for (let i = 0; i < es.length; i++) {
      es[i].pushX = 0;
      es[i].pushY = 0;
    }
    for (let i = 0; i < es.length; i++) {
      const a = es[i];
      if (a.dead || a.boss) continue;
      for (let j = i + 1; j < es.length; j++) {
        const b = es[j];
        if (b.dead || b.boss) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const min = a.r + b.r;
        if (Math.abs(dx) > min || Math.abs(dy) > min) continue;
        const d2 = dx * dx + dy * dy;
        if (d2 >= min * min) continue;
        let nx, ny, overlap;
        if (d2 === 0) {
          nx = 1; ny = 0; overlap = min;
        } else {
          const d = Math.sqrt(d2);
          nx = dx / d; ny = dy / d; overlap = min - d;
        }
        a.pushX -= nx * overlap; a.pushY -= ny * overlap;
        b.pushX += nx * overlap; b.pushY += ny * overlap;
      }
    }
  }

  function updateEnemies(dt) {
    separateEnemies();
    const es = game.enemies;
    for (let i = 0; i < es.length; i++) {
      const e = es[i];
      if (e.dead) continue;
      e.age += dt;
      if (e.spawnAge < 1) e.spawnAge = Math.min(1, e.spawnAge + dt * 4.8);
      if (e.hitFlash > 0) e.hitFlash = Math.max(0, e.hitFlash - dt);
      e.knockX *= Math.exp(-8 * dt);
      e.knockY *= Math.exp(-8 * dt);

      const dx = player.x - e.x;
      const dy = player.y - e.y;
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
            fireSpitter(e);
          }
        } else {
          e.fireTimer -= dt;
          if (e.fireTimer <= 0 && dist < 680) {
            e.windup = 0.44;
            e.windupMax = 0.44;
            e.fireTimer = def.fireEvery * rand(0.82, 1.15) * Math.max(0.58, 1 - game.wave * 0.016);
          }
        }
        const ms = e.speed * (e.windup > 0 ? 0.35 : 1);
        e.x += (mvx * ms + e.knockX + clamp(e.pushX, -30, 30) * 6) * dt;
        e.y += (mvy * ms + e.knockY + clamp(e.pushY, -30, 30) * 6) * dt;
      } else if (e.boss) {
        updateBoss(e, dt, nx, ny, dist);
        if (e.x < 130) e.x += (130 - e.x) * Math.min(1, dt * 2);
        if (e.x > WORLD.w - 130) e.x -= (e.x - (WORLD.w - 130)) * Math.min(1, dt * 2);
        if (e.y < 130) e.y += (130 - e.y) * Math.min(1, dt * 2);
        if (e.y > WORLD.h - 130) e.y -= (e.y - (WORLD.h - 130)) * Math.min(1, dt * 2);
      } else {
        // melee family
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

      const wallPad = e.boss ? e.r + 24 : e.r + 18;
      e.x = clamp(e.x, wallPad, WORLD.w - wallPad);
      e.y = clamp(e.y, wallPad, WORLD.h - wallPad);

      // contact damage
      const pdx = player.x - e.x;
      const pdy = player.y - e.y;
      const pd = Math.hypot(pdx, pdy) || 1;
      const touch = e.r + player.radius * 0.82;
      if (pd < touch) {
        const ux = pdx / pd;
        const uy = pdy / pd;
        if (!e.boss) {
          const overlap = Math.min(12, touch - pd);
          e.knockX -= ux * overlap * 26;
          e.knockY -= uy * overlap * 26;
        }
        if (player.invuln <= 0 && player.dashTime <= 0) {
          hurtPlayer(e.damage, e.x, e.y);
          if (game.state !== 'playing') return;
        }
      }
    }
  }

  function updateBoss(e, dt, nx, ny, dist) {
    e.angle = Math.atan2(player.y - e.y, player.x - e.x);
    let mvx = 0;
    let mvy = 0;
    const pref = e.r + (e.bossKind === 'colossus' ? 100 : 125);
    if (dist > pref + 75) {
      mvx = nx; mvy = ny;
    } else if (dist < pref - 25) {
      mvx = -nx; mvy = -ny;
    } else {
      mvx = -ny * e.strafeDir * 0.7;
      mvy = nx * e.strafeDir * 0.7;
    }
    if (Math.random() < 0.12 * dt) e.strafeDir *= -1;
    const edge = e.r + 70;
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
        const kind = e.windupKind;
        if (kind === 'radial') bossRadial(e);
        else if (kind === 'slam') bossSlam(e);
        else if (kind === 'spiral') bossSpiral(e);
        else bossFan(e);
      }
    } else {
      e.attackTimer -= dt;
      if (e.attackTimer <= 0) {
        const kinds = e.attackKinds && e.attackKinds.length ? e.attackKinds : ['radial', 'fan'];
        e.attackIndex = ((e.attackIndex || 0) + 1) % kinds.length;
        e.windupKind = kinds[e.attackIndex];
        e.nextKind = kinds[(e.attackIndex + 1) % kinds.length];
        e.windup = (BOSS_WINDUP[e.windupKind] || 0.6) * (e.enraged ? 0.82 : 1);
        e.windupMax = e.windup;
      }
    }

    const enragedMul = e.enraged ? 1.32 : 1;
    const speedMul = e.windup > 0 ? 0.2 : 1;
    e.x += (mvx * e.speed * enragedMul * speedMul + e.knockX) * dt;
    e.y += (mvy * e.speed * enragedMul * speedMul + e.knockY) * dt;
  }

  function fireSpitter(e) {
    const def = ENEMY_TYPES.spitter;
    const speed = (def.bulletSpeed + Math.min(130, game.wave * 7)) * (e.elite ? 1.12 : 1);
    const baseAng = e.angle;
    const angles = e.elite ? [-0.16, 0, 0.16] : [0];
    const muzzle = e.r + 12;
    for (const off of angles) {
      const a = baseAng + off;
      game.enemyBullets.push({
        x: e.x + Math.cos(a) * muzzle, y: e.y + Math.sin(a) * muzzle,
        vx: Math.cos(a) * speed, vy: Math.sin(a) * speed,
        r: 5.5, damage: e.bulletDamage, color: e.elite ? '#ffd166' : '#ffb020', life: 6, dead: false,
      });
    }
    emit(e.x + Math.cos(baseAng) * muzzle, e.y + Math.sin(baseAng) * muzzle, 5, e.elite ? '#ffd166' : '#ffb020', {
      angle: baseAng, spread: 0.7, speed: [80, 260], life: [0.12, 0.28], size: [1.1, 2.4], drag: 4, dotChance: 0.25,
    });
    Sound.play('enemyShoot');
  }

  function bossBullet(x, y, angle, speed, r, color, damage, delay = 0) {
    game.enemyBullets.push({
      x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed,
      r, damage, color, life: 6.5, delay, maxDelay: delay, dead: false,
    });
  }

  function bossRing(e, opts) {
    for (let i = 0; i < opts.count; i++) {
      const a = (opts.offset || 0) + (i * TAU) / opts.count;
      bossBullet(
        e.x + Math.cos(a) * (e.r * 0.55), e.y + Math.sin(a) * (e.r * 0.55),
        a, opts.speed, opts.radius, opts.color, e.bulletDamage, opts.delay || 0
      );
    }
  }

  function bossRadial(e) {
    const count = 12 + Math.min(10, e.tier * 2) + (e.enraged ? 4 : 0);
    const speed = 200 + Math.min(110, e.tier * 12) + (e.enraged ? 20 : 0);
    const offset = rand(0, TAU);
    bossRing(e, { count, speed, radius: 6.5, color: '#ff4d6d', offset, delay: 0 });
    if (e.enraged || e.phase >= 3) {
      bossRing(e, { count: Math.max(10, count - 4), speed: speed * 0.78, radius: 5.6, color: '#ff8a45', offset: offset + 0.22, delay: 0.3 });
    }
    addShockwave(e.x, e.y, e.r * 3, 0.4, '#ff4d6d', 4.5);
    emit(e.x, e.y, 26, '#ff4d6d', { speed: [140, 460], life: [0.2, 0.5], size: [1.2, 2.8], drag: 3, dotChance: 0.2 });
    addShake(5.5);
    Sound.play('bossShoot');
    e.attackTimer = e.enraged ? 1.18 : 1.8;
  }

  function bossFan(e) {
    const count = e.enraged ? 7 : 5;
    const spread = 0.145;
    const speed = 300 + Math.min(100, e.tier * 14);
    const start = e.x + Math.cos(e.angle) * (e.r * 0.84);
    const startY = e.y + Math.sin(e.angle) * (e.r * 0.84);
    for (let i = 0; i < count; i++) {
      const a = e.angle + (i - (count - 1) / 2) * spread;
      bossBullet(start, startY, a, speed, 6, '#ff8a45', e.bulletDamage);
    }
    emit(start, startY, 16, '#ff8a45', { angle: e.angle, spread: 0.85, speed: [120, 420], life: [0.15, 0.38], size: [1.1, 2.5], drag: 4, dotChance: 0.2 });
    addShockwave(start, startY, e.r * 0.95, 0.3, '#ff8a45', 2.8);
    addShake(3);
    Sound.play('bossShoot');
    e.attackTimer = e.enraged ? 0.88 : 1.32;
  }

  function bossSlam(e) {
    // Colossus ground slam: wave after wave of expanding bullet rings.
    const rings = e.enraged ? 4 : 3;
    const baseCount = 20 + Math.min(8, e.tier * 2);
    for (let k = 0; k < rings; k++) {
      bossRing(e, {
        count: baseCount - k * 2,
        speed: 162 + k * 62,
        radius: 7.1 - k * 0.45,
        color: k % 2 ? '#ffd166' : '#ff6a3d',
        offset: rand(0, TAU),
        delay: k * 0.27,
      });
    }
    // A short aimed fan right after the slam.
    const fanCount = e.enraged ? 5 : 3;
    for (let i = 0; i < fanCount; i++) {
      const a = e.angle + (i - (fanCount - 1) / 2) * 0.16;
      bossBullet(e.x + Math.cos(a) * e.r * 0.8, e.y + Math.sin(a) * e.r * 0.8, a, 325, 6, '#ffe6a8', e.bulletDamage, 0.14);
    }
    addShockwave(e.x, e.y, e.r * 4.7, 0.72, '#ff8a3d', 7.5);
    addShockwave(e.x, e.y, e.r * 3.0, 0.46, '#ffd166', 4);
    emit(e.x, e.y, 42, '#ff8a3d', { speed: [120, 560], life: [0.25, 0.65], size: [1.3, 3.1], drag: 2.8, dotChance: 0.22 });
    addShake(13);
    Sound.play('bossShoot');
    e.attackTimer = e.enraged ? 1.5 : 2.2;
  }

  function bossSpiral(e) {
    // Hive Queen spiral stream + summoned swarm.
    const arms = e.enraged ? 4 : 3;
    const steps = e.enraged ? 26 : 20;
    const speed = 212 + Math.min(82, e.tier * 10);
    const baseA = rand(0, TAU);
    const dir = Math.random() < 0.5 ? 1 : -1;
    for (let k = 0; k < steps; k++) {
      const a = baseA + dir * k * 0.19;
      for (let arm = 0; arm < arms; arm++) {
        const ang = a + (arm * TAU) / arms;
        bossBullet(
          e.x + Math.cos(ang) * e.r * 0.56, e.y + Math.sin(ang) * e.r * 0.56,
          ang, speed, 6.1, k % 4 === 0 ? '#8cff6b' : '#ff3ec8', e.bulletDamage, k * 0.045
        );
      }
    }
    bossSummon(e, e.enraged ? ['mite', 'mite', 'mite'] : ['mite', 'mite']);
    addShockwave(e.x, e.y, e.r * 3.4, 0.5, '#ff3ec8', 5);
    emit(e.x, e.y, 30, '#ff3ec8', { speed: [110, 440], life: [0.22, 0.55], size: [1.2, 2.8], drag: 3, dotChance: 0.25 });
    addShake(6);
    Sound.play('bossShoot');
    e.attackTimer = e.enraged ? 1.38 : 1.95;
  }

  function bossSummon(e, types) {
    const n = types.length;
    const baseA = rand(0, TAU);
    for (let i = 0; i < n; i++) {
      const type = types[i];
      const a = baseA + (i / n) * TAU;
      const rr = e.r + 78 + rand(0, 34);
      const x = clamp(e.x + Math.cos(a) * rr, 70, WORLD.w - 70);
      const y = clamp(e.y + Math.sin(a) * rr, 70, WORLD.h - 70);
      const add = spawnEnemy(type, x, y, false, { spawnFx: true });
      if (add) {
        add.knockX = Math.cos(a) * 240;
        add.knockY = Math.sin(a) * 240;
        add.spawnAge = 0.35;
      }
    }
  }

  function bossPhase(e, phase) {
    e.phase = phase;
    let adds;
    if (e.bossKind === 'colossus') {
      if (phase === 2) adds = e.tier >= 2 ? ['grunt', 'grunt', 'spitter'] : ['grunt', 'grunt', 'grunt'];
      else adds = e.tier >= 2 ? ['brute', 'spitter', 'grunt'] : ['spitter', 'grunt', 'grunt', 'grunt'];
    } else if (e.bossKind === 'hive') {
      if (phase === 2) adds = ['mite', 'mite', 'mite', 'splitter'];
      else adds = ['mite', 'mite', 'mite', 'mite', 'splitter'];
    } else if (phase === 2) {
      adds = e.tier >= 2 ? ['grunt', 'grunt', 'spitter'] : ['grunt', 'grunt', 'grunt'];
    } else {
      adds = e.tier >= 2 ? ['spitter', 'spitter', 'grunt', 'grunt'] : ['spitter', 'grunt', 'grunt'];
    }
    if (phase === 3) e.enraged = true;
    bossSummon(e, adds);
    addShockwave(e.x, e.y, e.r * 4.6, 0.6, '#ffd166', 5.5);
    addShake(11);
    Sound.play('bossPhase');
    game.floaters = game.floaters.filter((f) => f.text !== 'PHASE II' && f.text !== 'ENRAGED');
    addFloater(e.x, e.y - e.r - 30, phase === 2 ? 'PHASE II' : 'ENRAGED', '#ffd166', 24, { life: 1.1, vy: -34 });
    emit(e.x, e.y, 36, '#ffd166', { speed: [120, 560], life: [0.3, 0.75], size: [1.4, 3.2], dotChance: 0.25 });
  }

  function damageEnemy(e, amount, crit, dirx, diry, hitX, hitY) {
    if (e.dead) return;
    const dealt = Math.min(e.hp, amount);
    e.hp -= amount;
    e.hitFlash = 0.09;
    if (!e.boss) {
      const kf = e.type === 'brute' ? 30 : e.type === 'splitter' ? 65 : e.elite ? 65 : 115;
      e.knockX += (dirx || 0) * kf;
      e.knockY += (diry || 0) * kf;
    }
    if (e.boss) trackMission('bossDamage', dealt);
    const dmg = Math.max(1, Math.round(amount));
    // place damage numbers near the enemy, not at the bullet (which may have flown on)
    if (settings.damageNumbers) {
      addFloater(
        e.x + rand(-e.r * 0.3, e.r * 0.3),
        e.y - e.r * 0.55,
        crit ? `${dmg}!` : String(dmg),
        crit ? '#ffd166' : '#e9f8ff',
        crit ? 19 : 13,
        { life: crit ? 0.8 : 0.58, vy: crit ? -68 : -50 }
      );
    }
    if (crit) {
      trackMission('crit', 1);
      Sound.play('crit');
    } else Sound.play('hit');

    if (e.hp <= 0) {
      killEnemy(e);
      return;
    }
    if (e.boss) {
      const frac = e.hp / e.maxHp;
      if (e.phase === 1 && frac <= 0.66) bossPhase(e, 2);
      else if (e.phase === 2 && frac <= 0.33) bossPhase(e, 3);
    }
  }

  function dropXp(x, y, total, count) {
    const value = total / count;
    for (let i = 0; i < count; i++) {
      const a = rand(0, TAU);
      const sp = rand(70, 235);
      game.pickups.push({
        kind: 'xp', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, value,
        age: 0, seed: rand(0, TAU), r: 6, dead: false, collectDelay: 0.2,
      });
    }
  }

  function spawnHeal(x, y) {
    const a = rand(0, TAU);
    game.pickups.push({
      kind: 'heal', x, y, vx: Math.cos(a) * 75, vy: Math.sin(a) * 75, value: 0,
      age: 0, seed: rand(0, TAU), r: 11, dead: false, collectDelay: 0.35,
    });
  }

  function killEnemy(e) {
    if (e.dead) return;
    e.dead = true;
    game.kills += 1;
    game.combo += 1;
    game.comboTimer = 3.2;
    if (game.combo > game.maxCombo) game.maxCombo = game.combo;
    game.purgeCharge = Math.min(game.purgeGoal, game.purgeCharge + (player.nukeGain || 1));
    const diff = DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot;
    const mult = 1 + Math.min(game.combo, 20) * 0.05;
    const scoreModeMul = game.mode === 'planet' ? 1 : diff.scoreMult;
    const gainedScore = Math.round(e.score * mult * scoreModeMul * (player.scoreMult || 1));
    awardScore(gainedScore);
    trackMission('kill', 1);
    trackMission('combo', game.combo, { set: true });
    progressDaily('kill', 1);
    if (game.mode === 'planet') {
      campaign.totalKills = (campaign.totalKills || 0) + 1;
      awardCredits(campaignCreditValue(e), e.x, e.y, !!(e.elite || e.boss || e.type === 'brute'));
    }

    const big = e.r >= 30 || e.boss;
    explodeVisual(e.x, e.y, e.color, e.r, e.boss ? 96 : big ? 28 : 15, e.boss ? 18 : big ? 6.5 : 3.2);
    if (e.boss) {
      addShockwave(e.x, e.y, Math.max(520, e.r * 5.2), 0.95, '#ffffff', 7);
      addShockwave(e.x, e.y, Math.max(360, e.r * 3.6), 0.72, '#ffd166', 5);
      addShake(22);
      if (!game.purging) game.hitstop = 0.14;
      Sound.play('bossDie');
    } else if (e.type === 'brute' || e.elite) {
      if (!game.purging) game.hitstop = 0.045;
      Sound.play('bigKill');
    } else if (!game.purging) {
      Sound.play('kill');
    }

    if (e.elite || e.boss) {
      addFloater(e.x, e.y - e.r - 10, `+${gainedScore}`, '#ffd166', 18, { life: 1.0, vy: -42 });
    }

    // XP shards
    const shards = e.boss ? 34 : e.elite ? Math.min(14, Math.ceil(e.xp / 4)) : Math.max(1, Math.min(10, Math.ceil(e.xp / 3)));
    dropXp(e.x, e.y, e.xp, shards);

    // Health pickup with a soft pity system so dry streaks don't last forever
    if (e.boss) {
      spawnHeal(e.x, e.y);
      spawnHeal(e.x, e.y);
    } else {
      const chance = e.type === 'brute' ? 0.3 : e.elite ? 0.22 : 0.045 + (player.healBonus || 0);
      game.healPity += chance;
      if (game.healPity >= 1) {
        game.healPity -= 1;
        spawnHeal(e.x, e.y);
      }
    }

    // Splitter bursts into mites
    if (e.type === 'splitter' && !e.boss && !game.purging) {
      const n = e.elite ? 4 : 3;
      const baseA = rand(0, TAU);
      for (let k = 0; k < n; k++) {
        const a = baseA + (k * TAU) / n;
        const mx = clamp(e.x + Math.cos(a) * 36, 66, WORLD.w - 66);
        const my = clamp(e.y + Math.sin(a) * 36, 66, WORLD.h - 66);
        const m = spawnEnemy('mite', mx, my, false, { spawnFx: false });
        if (m) {
          m.knockX = Math.cos(a) * 290;
          m.knockY = Math.sin(a) * 290;
          m.spawnAge = 0.35;
        }
      }
      addShockwave(e.x, e.y, e.r * 2.5, 0.32, '#ff9f43', 2.4);
      emit(e.x, e.y, 8, '#ff9f43', { speed: [60, 240], life: [0.2, 0.45], size: [1, 2.3], dotChance: 0.2 });
    }

    if (e.boss) {
      game.boss = null;
      emit(e.x, e.y, 20, '#ffd166', { speed: [60, 420], life: [0.3, 0.7], size: [1.4, 3.2], dotChance: 0.3 });
      for (const b of game.enemyBullets) {
        if (!b.dead) {
          emit(b.x, b.y, 2, '#ffd166', { speed: [30, 150], life: [0.2, 0.4], size: [1, 2.2], dotChance: 0.4 });
        }
      }
      game.enemyBullets.length = 0;
      const othersAlive = game.spawnCursor < game.spawnQueue.length || game.spawnMarkers.length > 0 ||
        game.enemies.some((other) => other !== e && !other.dead);
      if (othersAlive) {
        showBanner({
          kicker: '// GIANT NEUTRALIZED', title: `${(e.bossName || 'BOSS').replace(/^THE /, '')} DOWN`,
          sub: 'SALVAGE SECURED · CLEAN UP THE REMNANTS', accent: '#ffd166', variant: 'clear', duration: 1900,
        });
      }
    }
  }

  /* ───────────────────────────── Player damage & death ───────────────────────────── */

  function hurtPlayer(amount, sourceX, sourceY) {
    if (player.invuln > 0 || player.dashTime > 0 || game.state !== 'playing' || player.dead) return;
    if (player.wardTime > 0) {
      if (game.elapsed - (player.wardBlockAt === undefined ? -1 : player.wardBlockAt) > 0.18) {
        player.wardBlockAt = game.elapsed;
        Sound.play('block');
        addShockwave(player.x, player.y, 44, 0.24, '#b6ff5c', 2.4);
        emit(player.x, player.y, 7, '#b6ff5c', { speed: [80, 280], life: [0.12, 0.3], size: [1, 2.2], drag: 4.5, dotChance: 0.3 });
        game.crosshairPulse = Math.min(1, game.crosshairPulse + 0.16);
      }
      return;
    }
    game.waveDamaged = true;
    player.hp -= amount;
    player.invuln = 0.85;
    const a = Math.atan2(player.y - sourceY, player.x - sourceX);
    player.knockX += Math.cos(a) * 430;
    player.knockY += Math.sin(a) * 430;
    game.damageFlash = 1;
    addShake(9 + Math.min(6, amount * 0.2));
    haptic(35);
    Sound.play('hurt');
    emit(player.x, player.y, 14, '#ff4d6d', { speed: [70, 320], life: [0.2, 0.48], size: [1.2, 2.8], dotChance: 0.25 });
    addFloater(player.x, player.y - 28, `-${Math.max(1, Math.round(amount))}`, '#ff6b84', 16, { life: 0.8, vy: -56, vx: rand(-6, 6) });
    if (player.hp <= 0) {
      player.hp = 0;
      player.wardTime = 0;
      gameOver();
    }
  }

  function gameOver() {
    if (game.state === 'gameover' || game.state === 'result') return;
    if (game.mode === 'ranked') {
      finishDuel(false, 'ko');
      return;
    }
    if (game.mode === 'planet') {
      player.dead = true;
      player.hp = 0;
      explodeVisual(player.x, player.y, '#3df5ff', 22, 54, 16);
      addShockwave(player.x, player.y, 340, 0.8, '#3df5ff', 5);
      addShake(20);
      game.damageFlash = 0;
      Sound.play('gameover');
      finishPlanetLevel(false);
      return;
    }
    player.dead = true;
    player.hp = 0;
    explodeVisual(player.x, player.y, '#3df5ff', 22, 54, 16);
    addShockwave(player.x, player.y, 340, 0.8, '#3df5ff', 5);
    addShake(20);
    game.damageFlash = 0;
    Sound.play('gameover');

    let newBest = false;
    if (game.score > bestScore) {
      bestScore = game.score;
      newBest = true;
      saveBest(bestScore);
    }

    ui.goScore.textContent = formatScore(game.score);
    ui.goBestBadge.hidden = !newBest;
    ui.goWave.textContent = String(Math.max(1, game.wave));
    ui.goKills.textContent = String(game.kills);
    ui.goTime.textContent = formatTime(game.elapsed);
    ui.goLevel.textContent = String(player.level);
    ui.goCombo.textContent = String(game.maxCombo);
    ui.goContracts.textContent = String(game.missionsCompleted || 0);
    const ddef = getDailyDef();
    ui.goDaily.textContent = `DAILY DIRECTIVE · ${ddef.title}: ${formatScore(Math.min(daily.progress, ddef.goal))} / ${formatScore(ddef.goal)}${daily.claimed ? ' · CLAIMED' : ' today'}`;
    ui.btnShare.querySelector('span').textContent = 'SHARE SCORE';
    ui.menuBest.textContent = padScore(bestScore);
    ui.gameoverSub.textContent = newBest
      ? 'New personal best. The grid will remember that one.'
      : game.wave >= 10
        ? 'A heroic stand. The swarm is still hungry.'
        : game.wave >= 4
          ? 'Solid run, pilot. Now go make it hurt.'
          : 'The swarm got lucky. Run it back.';

    mouse.down = false;
    resetAllSticks();
    setState('gameover');
    showScreen('gameover');
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  async function shareScore() {
    if (!game) return;
    const diff = DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot;
    const text = `I scored ${formatScore(game.score)} on Wave ${Math.max(1, game.wave)} in NEON PURGE (${diff.label}). Contracts cleared: ${game.missionsCompleted || 0}. Beat it: ${window.location.href.split('#')[0]}`;
    let copied = false;
    // Native share sheet on phones; desktop copies a ready-to-paste challenge.
    if (inputMode === 'touch' && navigator.share) {
      try {
        await navigator.share({ title: 'NEON PURGE', text });
        return;
      } catch (err) {
        if (err && err.name === 'AbortError') return;
      }
    }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (err) { copied = false; }
    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { copied = document.execCommand('copy'); } catch (err) { copied = false; }
      ta.remove();
    }
    const span = ui.btnShare.querySelector('span');
    if (span) {
      span.textContent = copied ? 'COPIED TO CLIPBOARD' : 'SHARE UNAVAILABLE';
      window.setTimeout(() => { if (span) span.textContent = 'SHARE SCORE'; }, 2200);
    }
    if (copied) showToast('SCORE COPIED', `Wave ${Math.max(1, game.wave)} · ${formatScore(game.score)} pts`, 'Paste it in your group chat and challenge your friends.', '#3df5ff', 2600);
  }

  /* ───────────────────────────── Bullets & pickups ───────────────────────────── */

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

  function bounceFx(b) {
    emit(b.x, b.y, 3, b.color, {
      speed: [40, 180], life: [0.1, 0.24], size: [1, 2.2], drag: 5, dotChance: 0.2,
    });
  }

  function updateBullets(dt) {
    const bs = game.bullets;
    const es = game.enemies;
    for (let bi = 0; bi < bs.length; bi++) {
      const b = bs[bi];
      if (b.dead) continue;
      const oldX = b.x;
      const oldY = b.y;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0) {
        b.dead = true;
        continue;
      }

      if (game.mode === 'ranked' && game.duel) {
        const ddx = b.x - game.duel.cx;
        const ddy = b.y - game.duel.cy;
        if (ddx * ddx + ddy * ddy > (DUEL_RADIUS + 10) * (DUEL_RADIUS + 10)) {
          b.dead = true;
          bounceFx(b);
          continue;
        }
      }

      const wall = 6;
      let bounced = false;
      if (b.x < wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.x = wall; b.vx = Math.abs(b.vx); bounced = true; }
        else { b.dead = true; bounceFx(b); continue; }
      } else if (b.x > WORLD.w - wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.x = WORLD.w - wall; b.vx = -Math.abs(b.vx); bounced = true; }
        else { b.dead = true; bounceFx(b); continue; }
      }
      if (b.y < wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.y = wall; b.vy = Math.abs(b.vy); bounced = true; }
        else { b.dead = true; bounceFx(b); continue; }
      } else if (b.y > WORLD.h - wall) {
        if (b.bounce > 0) { b.bounce -= 1; b.y = WORLD.h - wall; b.vy = -Math.abs(b.vy); bounced = true; }
        else { b.dead = true; bounceFx(b); continue; }
      }
      if (bounced) bounceFx(b);

      const sp = Math.hypot(b.vx, b.vy) || 1;
      const nx = b.vx / sp;
      const ny = b.vy / sp;

      if (game.mode === 'ranked' && game.duel && game.duel.opponent) {
        const o = game.duel.opponent;
        if (!o.dead) {
          const rr = o.radius + b.r;
          if (segDist2(o.x, o.y, oldX, oldY, b.x, b.y) <= rr * rr) {
            damageDuelOpponent(b.damage, b.crit, nx, ny);
            emit(b.x, b.y, b.crit ? 7 : 4, b.crit ? '#ffd166' : '#9bf8ff', {
              angle: Math.atan2(-ny, -nx), spread: 1.5, speed: [80, 360], life: [0.12, 0.3], size: [1, 2.3], drag: 5, dotChance: 0.15,
            });
            b.dead = true;
          }
        }
        continue;
      }

      const len = es.length;
      for (let ei = 0; ei < len; ei++) {
        const e = es[ei];
        if (e.dead) continue;
        const rr = e.r + b.r;
        if (segDist2(e.x, e.y, oldX, oldY, b.x, b.y) > rr * rr) continue;
        if (b.hitIds.indexOf(e.id) !== -1) continue;
        b.hitIds.push(e.id);

        damageEnemy(e, b.damage, b.crit, nx, ny, b.x, b.y);
        emit(b.x, b.y, b.crit ? 7 : 4, b.crit ? '#ffd166' : '#9bf8ff', {
          angle: Math.atan2(-ny, -nx), spread: 1.5, speed: [80, 360], life: [0.12, 0.3], size: [1, 2.3], drag: 5, dotChance: 0.15,
        });

        if (b.pierceLeft > 0) {
          b.pierceLeft -= 1;
          b.damage *= 0.82;
        } else {
          b.dead = true;
          break;
        }
      }
    }
  }

  function updateEnemyBullets(dt) {
    const arr = game.enemyBullets;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (b.dead) continue;
      if (b.delay > 0) {
        b.delay -= dt;
        if (b.delay > 0) continue;
        b.delay = 0;
      }
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.life -= dt;
      if (b.life <= 0 || b.x < 4 || b.x > WORLD.w - 4 || b.y < 4 || b.y > WORLD.h - 4) {
        b.dead = true;
        continue;
      }
      if (game.mode === 'ranked' && game.duel) {
        const ddx = b.x - game.duel.cx;
        const ddy = b.y - game.duel.cy;
        if (ddx * ddx + ddy * ddy > (DUEL_RADIUS + 10) * (DUEL_RADIUS + 10)) {
          b.dead = true;
          continue;
        }
      }
      const dx = player.x - b.x;
      const dy = player.y - b.y;
      const rr = b.r + player.radius * 0.75;
      if (player.invuln <= 0 && player.dashTime <= 0 && dx * dx + dy * dy < rr * rr) {
        b.dead = true;
        emit(b.x, b.y, 6, b.color, { speed: [60, 240], life: [0.15, 0.35], size: [1, 2.4], drag: 4, dotChance: 0.3 });
        hurtPlayer(b.damage, b.x - b.vx * 0.15, b.y - b.vy * 0.15);
        if (game.state !== 'playing') return;
      }
    }
  }

  function addXp(amount) {
    if (amount <= 0) return;
    player.xp += amount;
    let need = xpNeeded(player.level);
    while (player.xp >= need) {
      player.xp -= need;
      player.level += 1;
      game.pendingLevelUps += 1;
      need = xpNeeded(player.level);
    }
    if (game.pendingLevelUps > 0 && game.state === 'playing') openLevelUp();
  }

  function collectPickup(p) {
    if (p.kind === 'xp') {
      emit(player.x, player.y, 3, '#8cff6b', { speed: [20, 95], life: [0.18, 0.42], size: [1, 2.1], dotChance: 0.5 });
      Sound.play('xp');
      trackMission('xp', 1);
      addXp(p.value * player.xpGain);
    } else if (p.kind === 'heal') {
      const before = player.hp;
      player.hp = Math.min(player.maxHp, player.hp + HEAL_AMOUNT);
      const gained = Math.max(1, Math.round(player.hp - before));
      game.healFlash = 0.85;
      Sound.play('heal');
      addFloater(player.x, player.y - 26, `+${gained} HP`, '#8cff6b', 16, { life: 0.85, vy: -58 });
      emit(player.x, player.y, 14, '#8cff6b', { speed: [60, 260], life: [0.25, 0.5], size: [1.2, 2.4], dotChance: 0.4 });
      addShockwave(player.x, player.y, 46, 0.35, '#8cff6b', 2.2);
    }
  }

  function updatePickups(dt) {
    const arr = game.pickups;
    for (let i = 0; i < arr.length; i++) {
      const p = arr[i];
      if (p.dead) continue;
      p.age += dt;
      const dx = player.x - p.x;
      const dy = player.y - p.y;
      const d = Math.hypot(dx, dy) || 1;
      const healable = p.kind === 'heal' && player.hp < player.maxHp - 0.5;
      const pulling = p.age > p.collectDelay && (
        p.forced || (p.kind === 'xp' ? d < player.magnet : healable && d < player.magnet * 0.85)
      );
      if (pulling) {
        const accel = p.forced ? 3300 : 2500;
        p.vx += (dx / d) * accel * dt;
        p.vy += (dy / d) * accel * dt;
        const maxSp = p.forced ? 1750 : 920;
        const sp = Math.hypot(p.vx, p.vy);
        if (sp > maxSp) {
          p.vx *= maxSp / sp;
          p.vy *= maxSp / sp;
        }
      } else {
        const f = Math.exp(-(p.age > p.collectDelay ? 5.5 : 4) * dt);
        p.vx *= f;
        p.vy *= f;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      const wall = p.kind === 'heal' ? 28 : 16;
      if (p.x < wall) { p.x = wall; p.vx = Math.abs(p.vx) * 0.65; }
      else if (p.x > WORLD.w - wall) { p.x = WORLD.w - wall; p.vx = -Math.abs(p.vx) * 0.65; }
      if (p.y < wall) { p.y = wall; p.vy = Math.abs(p.vy) * 0.65; }
      else if (p.y > WORLD.h - wall) { p.y = WORLD.h - wall; p.vy = -Math.abs(p.vy) * 0.65; }

      const rr = player.radius + (p.kind === 'heal' ? 16 : 11);
      if (p.age > p.collectDelay * 0.55 && dx * dx + dy * dy < rr * rr) {
        if (p.kind === 'heal' && !healable) continue;
        p.dead = true;
        collectPickup(p);
        if (game.state !== 'playing') return;
      }
    }
  }

  /* ───────────────────────────── Player update ───────────────────────────── */

  function triggerDash() {
    if (game.state !== 'playing' || player.dashTimer > 0 || player.dashTime > 0 || player.dead) return;
    if (game.mode === 'coop') {
      if (!coop.levelUpOpen) coop.dashQueued = true;
      return;
    }
    let dx = player.moveX;
    let dy = player.moveY;
    if (!dx && !dy) {
      dx = Math.cos(player.angle);
      dy = Math.sin(player.angle);
    }
    const l = Math.hypot(dx, dy) || 1;
    dx /= l; dy /= l;
    player.dashX = dx;
    player.dashY = dy;
    player.dashTime = DASH_TIME;
    player.dashTimer = player.dashCd;
    player.invuln = Math.max(player.invuln, 0.26);
    player.ghostAcc = 0;
    addShockwave(player.x, player.y, 52, 0.3, '#3df5ff', 2.5);
    addShockwave(player.x, player.y, 34, 0.22, '#ff45d8', 1.8);
    emit(player.x, player.y, 16, '#3df5ff', { speed: [80, 340], life: [0.18, 0.42], size: [1.2, 2.6], drag: 3.2, dotChance: 0.22 });
    addShake(2.4);
    haptic(18);
    Sound.play('dash');
    trackMission('dash', 1);
  }

  // Pulse Nova — radial EMP burst that damages, shoves and clears enemy fire.
  function triggerNova() {
    if (game.state !== 'playing' || player.dead || game.mode === 'ranked') return;
    if (player.novaTimer > 0) return;
    if (game.mode === 'coop') {
      if (coop.levelUpOpen || (coop.novaLock && performance.now() < coop.novaLock)) return;
      coop.novaQueued = true;
      coop.novaLock = performance.now() + 320;
      Sound.resume();
      return;
    }
    Sound.resume();
    player.novaTimer = player.novaCd;
    const x = player.x;
    const y = player.y;
    const radius = player.novaRadius;
    novaVisual(x, y, radius, '#3df5ff');
    addShockwave(x, y, radius * 1.32, 0.62, '#ff45d8', 5);
    for (const e of [...game.enemies]) {
      if (e.dead) continue;
      const dx = e.x - x;
      const dy = e.y - y;
      const d = Math.hypot(dx, dy) || 1;
      if (d - e.r > radius) continue;
      damageEnemy(e, player.novaDamage, false, dx / d, dy / d, e.x, e.y);
    }
    for (const b of game.enemyBullets) {
      if (b.dead) continue;
      if (Math.hypot(b.x - x, b.y - y) <= radius) {
        b.dead = true;
        emit(b.x, b.y, 2, '#ff45d8', { speed: [30, 160], life: [0.12, 0.3], size: [1, 2.2], drag: 5, dotChance: 0.4 });
      }
    }
    emit(x, y, 26, '#bffcff', { speed: [220, radius * 2.2], life: [0.2, 0.46], size: [1.2, 2.6], drag: 3.8, dotChance: 0.4 });
    haptic(28);
  }

  // Aegis Ward — timed energy shield that absorbs incoming fire and contact damage.
  function triggerWard() {
    if (game.state !== 'playing' || player.dead || game.mode === 'ranked') return;
    if (player.wardTimer > 0) return;
    if (game.mode === 'coop') {
      if (coop.levelUpOpen || (coop.wardLock && performance.now() < coop.wardLock)) return;
      coop.wardQueued = true;
      coop.wardLock = performance.now() + 320;
      Sound.resume();
      return;
    }
    Sound.resume();
    player.wardTimer = player.wardCd;
    player.wardTime = player.wardDuration;
    wardVisual(player.x, player.y);
    addFloater(player.x, player.y - 34, 'AEGIS ONLINE', '#b6ff5c', 14, { life: 0.85, vy: -42 });
    haptic(20);
  }

  // Purge Warhead — at 350 charge, vaporize every hostile and jump straight to the next wave.
  function triggerPurge() {
    if (game.state !== 'playing' || player.dead || game.mode === 'ranked') return;
    if (game.purgeCharge < game.purgeGoal || !game.waveActive) return;
    if (game.mode === 'coop') {
      if (coop.levelUpOpen || (coop.nukeLock && performance.now() < coop.nukeLock)) return;
      coop.nukeQueued = true;
      coop.nukeLock = performance.now() + 600;
      Sound.resume();
      return;
    }
    Sound.resume();
    game.purgeCharge = 0;
    game.purging = true;
    purgeVisual(player.x, player.y);
    const targets = [...game.enemies];
    for (const e of targets) if (!e.dead) killEnemy(e);
    game.enemies = [];
    game.enemyBullets = [];
    game.boss = null;
    game.spawnQueue = [];
    game.spawnCursor = 0;
    game.spawnMarkers = [];
    game.purging = false;
    const finalMission = game.mode === 'planet' && game.wave >= game.totalWaves;
    if (game.waveActive) endWave();
    if (!finalMission && !game.levelEnding) game.intermission = Math.min(game.intermission, 1.2);
    showBanner({
      kicker: '// PURGE PROTOCOL // WARHEAD DETONATED',
      title: finalMission ? 'MISSION OBLITERATED' : 'TOTAL PURGE',
      sub: finalMission ? 'ALL HOSTILES VAPORIZED · LEVEL COMPLETE' : 'ALL HOSTILES VAPORIZED · JUMPING TO NEXT WAVE',
      accent: '#ffd23f', variant: 'danger', duration: 1500,
    });
    if (finalMission && game.levelEnding > 0) game.levelEnding = Math.min(game.levelEnding, 1.05);
    haptic(75);
  }

  function shoot() {
    const lowHp = player.hp / player.maxHp <= 0.45;
    let rate = player.fireRate;
    if (player.overdrive > 0) rate *= 1.4;
    if (lowHp && player.adrenaline) rate *= 1 + player.adrenaline * 0.14;
    player.fireTimer = 1 / Math.min(34, rate);
    const n = player.projectiles;
    const spacing = 0.085;
    for (let i = 0; i < n; i++) {
      const offset = (i - (n - 1) / 2) * spacing;
      const a = player.angle + offset + rand(-0.018, 0.018);
      const crit = Math.random() < player.critChance;
      const sp = player.projSpeed * rand(0.965, 1.035);
      const c = Math.cos(a);
      const s = Math.sin(a);
      game.bullets.push({
        x: player.x + c * (player.radius + 8), y: player.y + s * (player.radius + 8),
        vx: c * sp, vy: s * sp,
        damage: player.damage * (crit ? player.critMult : 1), crit,
        r: crit ? 4.8 : 4.1, life: 1.08, pierceLeft: player.pierce, bounce: player.bounce,
        hitIds: [], color: crit ? '#ffd166' : '#4df5ff', dead: false,
      });
    }
    player.recoil = Math.min(5.5, player.recoil + 1.9);
    game.crosshairPulse = Math.min(1, game.crosshairPulse + 0.45);
    const mx = player.x + Math.cos(player.angle) * (player.radius + 19);
    const my = player.y + Math.sin(player.angle) * (player.radius + 19);
    emit(mx, my, 3 + Math.min(3, n), '#bffcff', {
      angle: player.angle, spread: 0.55, speed: [140, 420], life: [0.08, 0.2], size: [1, 2.3], drag: 6, dotChance: 0.25,
    });
    addShake(0.75);
    Sound.play('shoot');
  }

  function findAutoTarget() {
    let best = null;
    let bestD = Infinity;
    for (const e of game.enemies) {
      if (e.dead) continue;
      const dx = e.x - player.x;
      const dy = e.y - player.y;
      const d2 = dx * dx + dy * dy;
      const range = e.boss ? 920 : 780;
      if (d2 < range * range && d2 < bestD) {
        bestD = d2;
        best = e;
      }
    }
    return best;
  }

  function updatePlayer(dt, noFire = false) {
    const k = input.keys;
    let ix = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + touch.moveX;
    let iy = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) + touch.moveY;
    const il = Math.hypot(ix, iy);
    if (il > 1) { ix /= il; iy /= il; }
    player.moveX = ix;
    player.moveY = iy;

    if (player.dashTimer > 0) player.dashTimer = Math.max(0, player.dashTimer - dt);
    if (player.invuln > 0) player.invuln = Math.max(0, player.invuln - dt);
    if (player.fireTimer > 0) player.fireTimer = Math.max(0, player.fireTimer - dt);
    if (player.overdrive > 0) player.overdrive = Math.max(0, player.overdrive - dt);
    if (player.novaTimer > 0) player.novaTimer = Math.max(0, player.novaTimer - dt);
    if (player.wardTimer > 0) player.wardTimer = Math.max(0, player.wardTimer - dt);
    if (player.wardTime > 0) player.wardTime = Math.max(0, player.wardTime - dt);
    if (player.regen > 0 && !player.dead && player.hp > 0 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + player.regen * dt);
    }
    player.recoil *= Math.exp(-11 * dt);
    const lowHp = player.hp / player.maxHp <= 0.45;
    let speedMul = 1;
    if (player.overdrive > 0) speedMul *= 1.16;
    if (lowHp && player.adrenaline) speedMul *= 1 + player.adrenaline * 0.06;

    if (player.dashTime > 0) {
      player.dashTime -= dt;
      player.vx = player.dashX * DASH_SPEED;
      player.vy = player.dashY * DASH_SPEED;
      player.x += (player.vx + player.knockX) * dt;
      player.y += (player.vy + player.knockY) * dt;
      player.ghostAcc += dt;
      if (player.ghostAcc >= 0.018) {
        player.ghostAcc = 0;
        game.ghosts.push({ x: player.x, y: player.y, angle: player.angle, life: 0.24, maxLife: 0.24 });
      }
      if (Math.random() < dt * 80) {
        addParticle({
          x: player.x - player.dashX * 12 + rand(-6, 6), y: player.y - player.dashY * 12 + rand(-6, 6),
          vx: -player.dashX * rand(30, 140) + rand(-30, 30), vy: -player.dashY * rand(30, 140) + rand(-30, 30),
          life: 0.26, maxLife: 0.26, size: rand(1, 2.4), color: Math.random() < 0.35 ? '#5d8cff' : '#3df5ff', drag: 4, dot: Math.random() < 0.3,
        });
      }
      if (player.dashTime <= 0) {
        player.vx *= 0.32;
        player.vy *= 0.32;
      }
    } else {
      const tvx = ix * player.speed * speedMul;
      const tvy = iy * player.speed * speedMul;
      const sway = 1 - Math.exp(-18 * dt);
      player.vx += (tvx - player.vx) * sway;
      player.vy += (tvy - player.vy) * sway;
      player.x += (player.vx + player.knockX) * dt;
      player.y += (player.vy + player.knockY) * dt;

      const moving = Math.hypot(player.vx, player.vy);
      if (moving > 40) {
        player.thrusterAcc += dt * (moving / player.speed) * 34;
        let guard = 0;
        while (player.thrusterAcc >= 1 && guard < 6) {
          guard++;
          player.thrusterAcc -= 1;
          const back = player.angle + Math.PI;
          const side = rand(-6.5, 6.5);
          const ex = player.x + Math.cos(back) * 15 - Math.sin(player.angle) * side;
          const ey = player.y + Math.sin(back) * 15 + Math.cos(player.angle) * side;
          addParticle({
            x: ex, y: ey,
            vx: Math.cos(back) * rand(60, 155) + rand(-24, 24), vy: Math.sin(back) * rand(60, 155) + rand(-24, 24),
            life: 0.28, maxLife: 0.28, size: rand(1, 2.3), color: Math.random() < 0.35 ? '#5d8cff' : '#3df5ff', drag: 4, dot: Math.random() < 0.25,
          });
        }
      } else {
        player.thrusterAcc = 0;
      }
    }

    player.knockX *= Math.exp(-8.5 * dt);
    player.knockY *= Math.exp(-8.5 * dt);

    const pad = 16 + player.radius;
    player.x = clamp(player.x, pad, WORLD.w - pad);
    player.y = clamp(player.y, pad, WORLD.h - pad);

    if (game.mode === 'ranked' && game.duel) {
      const dx = player.x - game.duel.cx;
      const dy = player.y - game.duel.cy;
      const dist = Math.hypot(dx, dy) || 1;
      const limit = DUEL_RADIUS - player.radius - 6;
      if (dist > limit) {
        player.x = game.duel.cx + (dx / dist) * limit;
        player.y = game.duel.cy + (dy / dist) * limit;
        player.vx *= 0.4;
        player.vy *= 0.4;
      }
    }

    // Ranked duels use a built-in aiming computer for both ships. Everything else is manual aim.
    if (game.mode === 'ranked') {
      const opp = game.duel && game.duel.opponent;
      if (opp && !opp.dead && game.duel.intro <= 0 && !player.dead) {
        const odx = opp.x - player.x;
        const ody = opp.y - player.y;
        const od = Math.hypot(odx, ody) || 1;
        const lead = clamp(od / player.projSpeed, 0, 0.45);
        const tx = opp.x + (opp.vx || 0) * lead;
        const ty = opp.y + (opp.vy || 0) * lead;
        player.angle = Math.atan2(ty - player.y, tx - player.x);
        if (!noFire && player.fireTimer <= 0) shoot();
      }
      return;
    }
    if (noFire) return;

    // Aim + fire: touch stick > mouse (when present) > auto-aim assist fallback.
    const touchAiming = touch.aiming && Math.hypot(touch.aimX, touch.aimY) > 0.15;
    const nowMs = performance.now();
    const mouseDriven = mouse.down || (mouse.recentAt > 0 && nowMs - mouse.recentAt < 2200);
    let firing = false;
    const aimWithMouse = () => {
      const mwx = camera.x + mouse.x / view.zoom;
      const mwy = camera.y + mouse.y / view.zoom;
      player.angle = Math.atan2(mwy - player.y, mwx - player.x);
    };
    if (touchAiming) {
      player.angle = Math.atan2(touch.aimY, touch.aimX);
      firing = true;
    } else if (inputMode === 'touch') {
      if (mouseDriven) {
        // Hybrid safety: if a real mouse is being used, honour it even in touch layout.
        aimWithMouse();
        firing = mouse.down;
      } else if (autoAimEnabled()) {
        const target = findAutoTarget();
        if (target) {
          player.angle = Math.atan2(target.y - player.y, target.x - player.x);
          firing = true;
        }
      }
    } else if (autoAimEnabled()) {
      const target = findAutoTarget();
      if (target) {
        player.angle = Math.atan2(target.y - player.y, target.x - player.x);
        firing = true;
      } else {
        aimWithMouse();
        firing = mouse.down;
      }
    } else {
      aimWithMouse();
      firing = mouse.down;
    }

    if (firing && player.fireTimer <= 0) shoot();
  }

  /* ───────────────────────────── Ranked duel engine ───────────────────────────── */

  function normalizeShipStats(rawShip) {
    const s = rawShip && typeof rawShip === 'object' ? rawShip : {};
    const num = (v, fallback, min, max) => {
      const n = Number(v);
      return Number.isFinite(n) ? clamp(n, min, max) : fallback;
    };
    const frameId = FRAMES[s.frame] ? s.frame : 'vanguard';
    const base = buildShipSnapshot(frameId, s.upgrades || {});
    return {
      frame: frameId,
      maxHp: Math.round(num(s.maxHp, base.maxHp, 40, 4000)),
      damage: roundTo(num(s.damage, base.damage, 5, 500), 2),
      fireRate: roundTo(num(s.fireRate, base.fireRate, 2, 30), 2),
      projSpeed: num(s.projSpeed, 1150, 600, 2400),
      speed: num(s.speed, base.speed, 100, 850),
      dashCd: roundTo(num(s.dashCd, base.dashCd, 0.4, 6), 2),
      critChance: num(s.critChance, 0.06, 0, 0.6),
      critMult: num(s.critMult, 2.2, 1, 5),
      projectiles: 1, pierce: 0, bounce: 0,
      power: Math.round(num(s.power, base.power, 100, 100000)),
      upgrades: s.upgrades && typeof s.upgrades === 'object' ? s.upgrades : base.upgrades,
    };
  }

  function normalizeOpponent(raw, fallbackRating = 1000) {
    if (!raw) return null;
    const ship = normalizeShipStats(raw.ship);
    const rating = clamp(Math.round(Number(raw.rating) || fallbackRating), 100, 9000);
    const id = raw.id || null;
    const isBot = raw.is_bot === true || (typeof id === 'string' && id.indexOf('bot-') === 0);
    return {
      id,
      name: String(raw.pilot_name || raw.name || 'Unknown Pilot').slice(0, 20),
      rating,
      power: ship.power,
      frame: ship.frame,
      ship,
      is_bot: isBot,
    };
  }

  function localBotOpponent(rating) {
    const pickBot = BOT_PILOTS
      .map((bot) => {
        const ship = buildShipSnapshot(bot.frame, bot.upgrades);
        return { raw: { id: bot.id, pilot_name: bot.pilot_name, rating: bot.rating, power: ship.power, frame: bot.frame, ship, is_bot: true }, key: Math.abs(bot.rating - rating) + rand(0, 85) };
      })
      .sort((a, b) => a.key - b.key)[0];
    return normalizeOpponent(pickBot.raw, rating);
  }

  function startRankedDuel(opponentRaw, stake, isOnline) {
    const opp = normalizeOpponent(opponentRaw, campaign.rating);
    if (!opp) return false;
    game = createEmptyGame();
    game.mode = 'ranked';
    const myShip = buildShipSnapshot(settings.frame, campaign.upgrades);
    player = createPlayer();
    applyShipSnapshot(player, myShip);
    const cx = WORLD.w / 2;
    const cy = WORLD.h / 2;
    const duelHp = myShip.maxHp * 10;
    player.maxHp = duelHp;
    player.hp = duelHp;
    player.x = cx - 150;
    player.y = cy;
    player.vx = 0; player.vy = 0; player.angle = 0;
    player.level = 1; player.xp = 0; player.up = {};
    player.dashTimer = 0; player.dashTime = 0; player.fireTimer = 0.35; player.invuln = 0;
    const oppHp = opp.ship.maxHp * 10;
    const runtimeOpp = {
      ...opp,
      x: cx + 150, y: cy, vx: 0, vy: 0, radius: 15, angle: Math.PI,
      maxHp: oppHp, hp: oppHp,
      damage: opp.ship.damage, fireRate: opp.ship.fireRate, projSpeed: opp.ship.projSpeed,
      speed: opp.ship.speed, dashCd: opp.ship.dashCd, critChance: opp.ship.critChance, critMult: opp.ship.critMult,
      fireTimer: 0.75, dashTimer: 0, dashTime: 0, dashX: 0, dashY: 0,
      strafeDir: Math.random() < 0.5 ? -1 : 1, strafeTimer: rand(1.0, 2.0), preferred: rand(175, 245),
      age: 0, hitFlash: 0, dead: false,
    };
    game.duel = {
      cx, cy, intro: 1.5, timeLeft: DUEL_TIME, stake, opponent: runtimeOpp,
      online: !!isOnline, ended: false, submitted: false, won: null, reason: '',
    };
    nextEntityId = 1;
    mouse.down = false;
    resetAllSticks();
    input.keys.clear();
    hideBanner();
    ui.bossBar.hidden = true;
    document.body.classList.remove('boss-active');
    setBodyMode('ranked');
    setState('playing');
    showScreen(null);
    focusGameInput();
    showBanner({
      kicker: `// RANKED DUEL // STAKE ${stake}`,
      title: opp.name.toUpperCase(),
      sub: `RATING ${opp.rating} · POWER ${opp.power} · ${opp.is_bot ? 'AI PILOT' : 'SAVED SHIP'}`,
      accent: '#ff4d6d', variant: 'danger', duration: 1500,
    });
    Sound.play('boss');
    lastFrame = performance.now();
    return true;
  }

  function damageDuelOpponent(amount, crit, nx, ny) {
    const d = game.duel;
    if (!d || d.ended) return;
    const o = d.opponent;
    if (!o || o.dead) return;
    o.hp -= amount;
    o.hitFlash = 0.08;
    const dmg = Math.max(1, Math.round(amount));
    if (settings.damageNumbers) {
      addFloater(o.x + rand(-10, 10), o.y - 26, crit ? `${dmg}!` : String(dmg), crit ? '#ffd166' : '#ffe8ec', crit ? 17 : 12, { life: crit ? 0.7 : 0.5, vy: crit ? -62 : -46 });
    }
    if (crit) Sound.play('crit'); else Sound.play('hit');
    if (o.hp <= 0) {
      o.hp = 0;
      finishDuel(true, 'ko');
    }
  }

  function duelOpponentShoot(o) {
    const dx = player.x - o.x;
    const dy = player.y - o.y;
    const dist = Math.hypot(dx, dy) || 1;
    const lead = clamp(dist / o.projSpeed, 0, 0.45);
    const aimX = player.x + (player.vx || 0) * lead;
    const aimY = player.y + (player.vy || 0) * lead;
    if (Math.abs(aimX - o.x) + Math.abs(aimY - o.y) > 1) o.angle = Math.atan2(aimY - o.y, aimX - o.x);
    const a = o.angle + rand(-0.035, 0.035);
    const crit = Math.random() < o.critChance;
    const sp = o.projSpeed * rand(0.97, 1.03);
    const c = Math.cos(a);
    const s = Math.sin(a);
    game.enemyBullets.push({
      x: o.x + c * (o.radius + 8), y: o.y + s * (o.radius + 8),
      vx: c * sp, vy: s * sp, r: 4.4,
      damage: o.damage * (crit ? o.critMult : 1), color: crit ? '#ffd166' : '#ff758f', life: 2.1, dead: false,
    });
    emit(o.x + c * 22, o.y + s * 22, 3, '#ffb3c1', { angle: a, spread: 0.5, speed: [120, 360], life: [0.08, 0.18], size: [1, 2.1], drag: 6, dotChance: 0.2 });
    Sound.play('enemyShoot');
  }

  function updateDuelOpponent(o, dt) {
    const d = game.duel;
    if (!o || o.dead || !d) return;
    o.age += dt;
    const prevX = o.x;
    const prevY = o.y;
    if (o.hitFlash > 0) o.hitFlash = Math.max(0, o.hitFlash - dt);
    if (o.dashTimer > 0) o.dashTimer = Math.max(0, o.dashTimer - dt);
    const dx = player.x - o.x;
    const dy = player.y - o.y;
    const dist = Math.hypot(dx, dy) || 1;
    const nx = dx / dist;
    const ny = dy / dist;
    o.angle = Math.atan2(dy, dx);

    o.strafeTimer -= dt;
    if (o.strafeTimer <= 0) {
      o.strafeTimer = rand(1.1, 2.3);
      if (Math.random() < 0.38) o.strafeDir *= -1;
      o.preferred = rand(165, 245);
    }
    let mx = -ny * o.strafeDir * 0.8;
    let my = nx * o.strafeDir * 0.8;
    if (dist > o.preferred + 30) { mx += nx * 0.85; my += ny * 0.85; }
    else if (dist < o.preferred - 30) { mx -= nx * 0.8; my -= ny * 0.8; }
    const cdx = o.x - d.cx;
    const cdy = o.y - d.cy;
    const cd = Math.hypot(cdx, cdy) || 1;
    if (cd > DUEL_RADIUS - 95) { mx -= (cdx / cd) * 0.9; my -= (cdy / cd) * 0.9; }
    const ml = Math.hypot(mx, my) || 1;
    mx /= ml; my /= ml;

    if (o.dashTime > 0) {
      o.dashTime -= dt;
      o.x += o.dashX * 760 * dt;
      o.y += o.dashY * 760 * dt;
      if (Math.random() < dt * 45) {
        addParticle({ x: o.x, y: o.y, vx: rand(-40, 40), vy: rand(-40, 40), life: 0.25, maxLife: 0.25, size: rand(1, 2.3), color: '#ff8fa6', drag: 4, dot: Math.random() < 0.25 });
      }
    } else {
      let danger = false;
      for (const b of game.bullets) {
        if (b.dead) continue;
        const rx = o.x - b.x;
        const ry = o.y - b.y;
        if (rx * rx + ry * ry < 100 * 100 && rx * b.vx + ry * b.vy > 0) { danger = true; break; }
      }
      if (o.dashTimer <= 0 && danger && Math.random() < dt * 2.2) {
        const sign = Math.random() < 0.5 ? -1 : 1;
        o.dashX = -ny * sign;
        o.dashY = nx * sign;
        o.dashTime = 0.14;
        o.dashTimer = o.dashCd * 1.35;
        addShockwave(o.x, o.y, 30, 0.22, '#ff6b84', 2);
        emit(o.x, o.y, 7, '#ff6b84', { speed: [60, 240], life: [0.15, 0.3], size: [1, 2], drag: 4 });
      } else {
        o.x += mx * o.speed * dt;
        o.y += my * o.speed * dt;
      }
    }

    const ndx = o.x - d.cx;
    const ndy = o.y - d.cy;
    const nd = Math.hypot(ndx, ndy) || 1;
    const lim = DUEL_RADIUS - 24;
    if (nd > lim) {
      o.x = d.cx + (ndx / nd) * lim;
      o.y = d.cy + (ndy / nd) * lim;
      o.strafeDir *= -1;
    }
    o.vx = (o.x - prevX) / Math.max(0.001, dt);
    o.vy = (o.y - prevY) / Math.max(0.001, dt);

    o.fireTimer -= dt;
    if (o.fireTimer <= 0) {
      duelOpponentShoot(o);
      o.fireTimer = 1 / Math.max(1, o.fireRate * 0.8);
    }
  }

  function updateDuelCamera(dt) {
    const d = game.duel;
    if (!d) return;
    const tx = clampCamX(d.cx - viewW() / 2);
    const ty = clampCamY(d.cy - viewH() / 2);
    const k = 1 - Math.exp(-7 * dt);
    camera.x += (tx - camera.x) * k;
    camera.y += (ty - camera.y) * k;
  }

  function updateDuel(dt) {
    const d = game.duel;
    if (!d || d.ended) return;
    const o = d.opponent;
    game.elapsed += dt;
    game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
    game.damageFlash = Math.max(0, game.damageFlash - dt * 2.8);
    game.healFlash = Math.max(0, game.healFlash - dt * 2.2);
    game.crosshairPulse = Math.max(0, game.crosshairPulse - dt * 5.5);

    if (d.intro > 0) {
      d.intro -= dt;
      player.angle = Math.atan2(o.y - player.y, o.x - player.x);
      o.angle = Math.atan2(player.y - o.y, player.x - o.x);
      if (d.intro <= 0) {
        addFloater(d.cx, d.cy - 58, 'FIGHT', '#ffd166', 24, { life: 0.8, vy: -22 });
        Sound.play('wave');
      }
      updateEffects(dt);
      updateDuelCamera(dt);
      return;
    }

    d.timeLeft -= dt;
    updatePlayer(dt);
    if (d.ended) return;
    updateDuelOpponent(o, dt);
    if (d.ended) return;
    updateBullets(dt);
    if (d.ended) return;
    updateEnemyBullets(dt);
    if (d.ended || game.state !== 'playing') return;
    updateEffects(dt);
    game.bullets = game.bullets.filter((b) => !b.dead);
    game.enemyBullets = game.enemyBullets.filter((b) => !b.dead);
    game.particles = game.particles.filter((p) => p.life > 0);
    game.shockwaves = game.shockwaves.filter((s) => s.life > 0);
    game.floaters = game.floaters.filter((f) => f.life > 0);
    game.ghosts = game.ghosts.filter((g) => g.life > 0);
    updateDuelCamera(dt);

    if (d.timeLeft <= 0) {
      const pRatio = player.hp / player.maxHp;
      const oRatio = o.hp / o.maxHp;
      finishDuel(pRatio > oRatio, 'time');
    }
  }

  function eloDelta(myRating, oppRating, won) {
    const expected = 1 / (1 + Math.pow(10, (oppRating - myRating) / 400));
    let d = Math.round(24 * ((won ? 1 : 0) - expected));
    if (won && d < 1) d = 1;
    if (!won && d > -1) d = -1;
    return d;
  }

  function finishDuel(won, reason = 'ko') {
    const d = game.duel;
    if (!d || d.ended) return;
    d.ended = true;
    d.won = !!won;
    d.reason = reason;
    mouse.down = false;
    resetAllSticks();
    input.keys.clear();
    const o = d.opponent;
    if (won) {
      o.dead = true;
      explodeVisual(o.x, o.y, '#ff6b84', 22, 54, 14);
      addShockwave(o.x, o.y, 280, 0.62, '#ffd166', 4);
      Sound.play('bossDie');
    } else if (!player.dead) {
      player.dead = true;
      player.hp = 0;
      explodeVisual(player.x, player.y, '#3df5ff', 22, 54, 16);
      addShockwave(player.x, player.y, 320, 0.8, '#3df5ff', 5);
      Sound.play('gameover');
    }
    setState('result');
    showScreen('result');
    renderDuelPending(won);
    submitDuelResult(won, reason);
  }

  function renderDuelPending(won) {
    const d = game.duel;
    if (!d) return;
    renderResultScreen({
      kicker: won ? '// RANKED DUEL // VICTORY' : '// RANKED DUEL // DEFEAT',
      title: won ? 'VICTORY' : 'DEFEAT',
      sub: `VS ${d.opponent.name.toUpperCase()}`,
      accent: won ? '#ffd166' : '#ff4d6d',
      win: won,
      stats: [],
      note: 'Syncing duel result with the arena...',
      actions: [],
    });
  }

  function renderDuelResult() {
    const d = game.duel;
    if (!d || !d.result) return;
    const r = d.result;
    const won = r.won;
    const ratingDelta = r.deltaMe;
    const notes = [];
    if (r.errorNote) notes.push(r.errorNote);
    else if (r.appliedLocal && r.signedIn) notes.push('Arena was unreachable. This result was saved on this device only.');
    else if (r.appliedLocal) notes.push('Guest duel saved on this device. Create an account to join the online leaderboard.');
    else notes.push('Result saved to your account and the online leaderboard.');
    if (d.reason === 'time') notes.push('Time ran out. The pilot with more integrity took the win.');
    renderResultScreen({
      kicker: won ? '// RANKED DUEL // VICTORY' : '// RANKED DUEL // DEFEAT',
      title: won ? 'VICTORY' : 'DEFEAT',
      sub: `VS ${d.opponent.name.toUpperCase()} · ${r.stake} CREDIT STAKE`,
      accent: won ? '#ffd166' : '#ff4d6d',
      win: won,
      stats: [
        { label: 'CREDITS', value: `${r.deltaCredits >= 0 ? '+' : ''}${r.deltaCredits}`, tone: r.deltaCredits >= 0 ? 'good' : 'bad' },
        { label: 'BANK', value: formatScore(r.credits) },
        { label: 'RATING', value: `${r.rating} (${ratingDelta >= 0 ? '+' : ''}${ratingDelta})`, tone: ratingDelta >= 0 ? 'good' : 'bad' },
        { label: 'OPPONENT', value: `${r.opponentRating} (${r.deltaOpp >= 0 ? '+' : ''}${r.deltaOpp})` },
        { label: 'RECORD', value: `${r.wins}W · ${r.losses}L` },
      ],
      note: notes.join(' '),
      actions: [
        { label: 'DUEL AGAIN', primary: true, action: 'duel-again' },
        { label: 'RANKED LOBBY', action: 'open-ranked' },
        { label: 'MAIN MENU', action: 'menu' },
      ],
    });
  }

  async function submitDuelResult(won, reason) {
    const d = game.duel;
    if (!d || d.submitted) return;
    d.submitted = true;
    const o = d.opponent;
    const stake = d.stake;
    const signedIn = !!(online.user && window.NeonOnline);
    const cloudMatch = !!(signedIn && d.online);
    let server = null;
    let synced = false;
    let errorNote = '';
    if (cloudMatch) {
      try {
        server = await window.NeonOnline.finishDuel(o.id, stake, won);
        synced = !!server;
      } catch (err) {
        errorNote = err && err.message ? err.message : 'Could not sync the duel result.';
      }
    }
    let result;
    if (server) {
      campaign.credits = Math.max(0, Number(server.credits) || 0);
      campaign.rating = clamp(Number(server.rating) || campaign.rating, 100, 9000);
      campaign.wins = Number(server.wins) || 0;
      campaign.losses = Number(server.losses) || 0;
      saveCampaignLocal();
      result = {
        won, stake, deltaCredits: Number(server.delta_credits) || 0, credits: campaign.credits,
        deltaMe: Number(server.delta_rating) || 0, rating: campaign.rating,
        opponentRating: Number(server.opponent_rating) || o.rating, deltaOpp: Number(server.opponent_delta) || 0,
        wins: campaign.wins, losses: campaign.losses, appliedLocal: false, signedIn, synced: true, errorNote: '',
      };
    } else if (cloudMatch) {
      result = {
        won, stake, deltaCredits: 0, credits: campaign.credits, deltaMe: 0, rating: campaign.rating,
        opponentRating: o.rating, deltaOpp: 0, wins: campaign.wins, losses: campaign.losses,
        appliedLocal: false, signedIn, synced: false, errorNote: errorNote || 'Could not sync the duel result.',
      };
    } else {
      const deltaMe = eloDelta(campaign.rating, o.rating, won);
      const deltaOpp = -deltaMe;
      const deltaCredits = won ? stake : -stake;
      campaign.credits = Math.max(0, campaign.credits + deltaCredits);
      campaign.rating = Math.max(100, campaign.rating + deltaMe);
      if (won) campaign.wins += 1; else campaign.losses += 1;
      saveCampaignLocal();
      result = {
        won, stake, deltaCredits, credits: campaign.credits, deltaMe, rating: campaign.rating,
        opponentRating: Math.max(100, o.rating + deltaOpp), deltaOpp,
        wins: campaign.wins, losses: campaign.losses, appliedLocal: true, signedIn, synced: false, errorNote: '',
      };
    }
    d.result = { ...result, won, reason };
    refreshAccountUi();
    renderMenuMeta();
    renderDuelResult();
  }

  /* ───────────────────────────── Effect updates ───────────────────────────── */

  function updateEffects(dt) {
    for (const p of game.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      const f = Math.exp(-p.drag * dt);
      p.vx *= f; p.vy *= f;
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    for (const s of game.shockwaves) s.life -= dt;
    for (const f of game.floaters) {
      f.life -= dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      f.vy *= Math.exp(-2.4 * dt);
      f.vx *= Math.exp(-2.0 * dt);
    }
    for (const g of game.ghosts) g.life -= dt;
  }

  /* ───────────────────────────── Main simulation step ───────────────────────────── */

  function updateGame(dt) {
    if (game.state !== 'playing') return;

    if (game.mode === 'coop') {
      updateCoop(dt, false);
      return;
    }

    if (game.mode === 'ranked') {
      updateDuel(dt);
      return;
    }

    if (game.mode === 'planet' && game.levelEnding > 0) {
      game.levelEnding -= dt;
      game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
      game.purgeFlash = Math.max(0, (game.purgeFlash || 0) - dt * 0.9);
      game.crosshairPulse = Math.max(0, game.crosshairPulse - dt * 5.5);
      updatePlayer(dt, true);
      updateEffects(dt);
      const ct = cameraTargetFor(player);
      const ck = 1 - Math.exp(-6.8 * dt);
      camera.x += (ct.x - camera.x) * ck;
      camera.y += (ct.y - camera.y) * ck;
      if (game.levelEnding <= 0) finishPlanetLevel(true);
      return;
    }

    if (game.hitstop > 0) {
      game.hitstop -= dt;
      game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
      return;
    }

    game.elapsed += dt;
    game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
    game.damageFlash = Math.max(0, game.damageFlash - dt * 2.8);
    game.healFlash = Math.max(0, game.healFlash - dt * 2.2);
    game.purgeFlash = Math.max(0, (game.purgeFlash || 0) - dt * 0.9);
    game.crosshairPulse = Math.max(0, game.crosshairPulse - dt * 5.5);
    if (game.combo > 0) {
      game.comboTimer -= dt;
      if (game.comboTimer <= 0) { game.combo = 0; game.comboTimer = 0; }
    }

    updatePlayer(dt);
    updatePickups(dt);
    if (game.state !== 'playing') return;

    updateEnemies(dt);
    if (game.state !== 'playing') return;

    updateBullets(dt);
    if (game.state !== 'playing') return;

    updateEnemyBullets(dt);
    if (game.state !== 'playing') return;

    updateEffects(dt);
    updateMissions(dt);
    updateWaves(dt);

    // cleanup dead things
    game.enemies = game.enemies.filter((e) => !e.dead);
    game.bullets = game.bullets.filter((b) => !b.dead);
    game.enemyBullets = game.enemyBullets.filter((b) => !b.dead);
    game.pickups = game.pickups.filter((p) => !p.dead);
    game.particles = game.particles.filter((p) => p.life > 0);
    game.shockwaves = game.shockwaves.filter((s) => s.life > 0);
    game.floaters = game.floaters.filter((f) => f.life > 0);
    game.ghosts = game.ghosts.filter((g) => g.life > 0);

    // camera smoothing
    const ct = cameraTargetFor(player);
    const ck = 1 - Math.exp(-6.8 * dt);
    camera.x += (ct.x - camera.x) * ck;
    camera.y += (ct.y - camera.y) * ck;

    if (game.waveActive && game.spawnCursor >= game.spawnQueue.length && game.spawnMarkers.length === 0 && game.enemies.length === 0) {
      endWave();
    }
  }

  function updateMenuCamera(dt) {
    menuTime += dt;
    const vw = viewW();
    const vh = viewH();
    const rangeX = Math.max(0, (WORLD.w - vw) / 2 + CAMERA_MARGIN);
    const rangeY = Math.max(0, (WORLD.h - vh) / 2 + CAMERA_MARGIN);
    const tx = WORLD.w / 2 - vw / 2 + Math.sin(menuTime * 0.07) * Math.min(220, rangeX * 0.5);
    const ty = WORLD.h / 2 - vh / 2 + Math.cos(menuTime * 0.055) * Math.min(120, rangeY * 0.45);
    camera.x = clampCamX(tx);
    camera.y = clampCamY(ty);
  }

  /* ───────────────────────────── Rendering ───────────────────────────── */

  function drawBackground(t) {
    const w = view.w;
    const h = view.h;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#04030d');
    g.addColorStop(0.48, '#070a1a');
    g.addColorStop(1, '#12051b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);

    // Slow drifting neon fog lobes — magenta, cyan and a hint of amber.
    const span = Math.max(w, h);
    const lobes = [
      { x: w * (0.16 + 0.05 * Math.sin(t * 0.11)), y: h * (0.24 + 0.05 * Math.cos(t * 0.09)), r: span * 0.44, c: '61,245,255', a: 0.16 },
      { x: w * (0.84 + 0.05 * Math.cos(t * 0.08)), y: h * (0.76 + 0.05 * Math.sin(t * 0.12)), r: span * 0.47, c: '255,43,214', a: 0.15 },
      { x: w * (0.52 + 0.08 * Math.sin(t * 0.07 + 1.7)), y: h * (0.46 + 0.04 * Math.cos(t * 0.06)), r: span * 0.33, c: '255,210,63', a: 0.055 },
    ];
    for (const l of lobes) {
      const rg = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, l.r);
      rg.addColorStop(0, `rgba(${l.c},${l.a})`);
      rg.addColorStop(0.5, `rgba(${l.c},${(l.a * 0.36).toFixed(3)})`);
      rg.addColorStop(1, `rgba(${l.c},0)`);
      ctx.fillStyle = rg;
      ctx.fillRect(0, 0, w, h);
    }

    // Fine grid + major grid with a travelling energy pulse.
    ctx.save();
    ctx.lineWidth = 1;
    const zoom = view.zoom || 1;
    const minor = 64 * zoom;
    const ox = -mod(camera.x * zoom, minor);
    const oy = -mod(camera.y * zoom, minor);
    ctx.beginPath();
    for (let x = ox; x < w + minor; x += minor) {
      const rx = Math.round(x) + 0.5;
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, h);
    }
    for (let y = oy; y < h + minor; y += minor) {
      const ry = Math.round(y) + 0.5;
      ctx.moveTo(0, ry);
      ctx.lineTo(w, ry);
    }
    ctx.strokeStyle = 'rgba(90,130,255,.075)';
    ctx.stroke();

    const major = 256 * zoom;
    const mx = -mod(camera.x * zoom, major);
    const my = -mod(camera.y * zoom, major);
    ctx.beginPath();
    for (let x = mx; x < w + major; x += major) {
      const rx = Math.round(x) + 0.5;
      ctx.moveTo(rx, 0);
      ctx.lineTo(rx, h);
    }
    for (let y = my; y < h + major; y += major) {
      const ry = Math.round(y) + 0.5;
      ctx.moveTo(0, ry);
      ctx.lineTo(w, ry);
    }
    ctx.strokeStyle = 'rgba(103,178,255,.13)';
    ctx.stroke();

    // Pulsing neon junction nodes at major intersections.
    const pulsePhase = t * 2.4;
    for (let x = mx; x < w + major; x += major) {
      for (let y = my; y < h + major; y += major) {
        const cx = Math.round(x) + 0.5;
        const cy = Math.round(y) + 0.5;
        const ph = Math.sin(pulsePhase + cx * 0.013 + cy * 0.017) * 0.5 + 0.5;
        ctx.strokeStyle = `rgba(130,220,255,${(0.16 + ph * 0.3).toFixed(3)})`;
        ctx.beginPath();
        ctx.moveTo(cx - 4 - ph * 2, cy);
        ctx.lineTo(cx + 4 + ph * 2, cy);
        ctx.moveTo(cx, cy - 4 - ph * 2);
        ctx.lineTo(cx, cy + 4 + ph * 2);
        ctx.stroke();
        if (ph > 0.78) {
          ctx.fillStyle = `rgba(255,43,214,${((ph - 0.78) * 2.4).toFixed(3)})`;
          ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
        }
      }
    }
    ctx.restore();

    // Energy scanning beam + diagonal light leaks.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const sweepY = mod(t * 92, h + 280) - 140;
    const sg = ctx.createLinearGradient(0, sweepY - 130, 0, sweepY + 130);
    sg.addColorStop(0, 'rgba(61,245,255,0)');
    sg.addColorStop(0.48, 'rgba(61,245,255,.065)');
    sg.addColorStop(0.52, 'rgba(255,43,214,.03)');
    sg.addColorStop(1, 'rgba(255,43,214,0)');
    ctx.fillStyle = sg;
    ctx.fillRect(0, sweepY - 130, w, 260);
    const leak = w * 0.1 + Math.sin(t * 0.17) * 36;
    const lg = ctx.createLinearGradient(leak, 0, leak + w * 0.4, h);
    lg.addColorStop(0, 'rgba(255,43,214,.045)');
    lg.addColorStop(1, 'rgba(61,245,255,0)');
    ctx.fillStyle = lg;
    ctx.beginPath();
    ctx.moveTo(leak, 0);
    ctx.lineTo(leak + w * 0.16, 0);
    ctx.lineTo(leak + w * 0.48, h);
    ctx.lineTo(leak + w * 0.32, h);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawPlanetDecals(t, env) {
    if (!env) return;
    const W = WORLD.w;
    const H = WORLD.h;
    ctx.save();
    if (env.decal === 'lava') {
      for (let i = 0; i < 15; i++) {
        const s = i * 53.7 + 11.3;
        const x = 160 + hash01(s) * (W - 320);
        const y = 150 + hash01(s + 7.1) * (H - 300);
        const rot = hash01(s + 3.3) * TAU;
        const sc = 0.7 + hash01(s + 9.4) * 0.95;
        const pulse = 0.5 + 0.5 * Math.sin(t * (1.15 + hash01(s + 4.4) * 1.3) + i * 1.7);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(-108, 4);
          ctx.lineTo(-58, 16);
          ctx.lineTo(-22, -12);
          ctx.lineTo(12, 10);
          ctx.lineTo(48, -8);
          ctx.lineTo(98, 6);
          ctx.moveTo(-22, -12);
          ctx.lineTo(-10, -38);
          ctx.lineTo(20, -45);
          ctx.moveTo(12, 10);
          ctx.lineTo(28, 35);
          ctx.lineTo(58, 43);
          ctx.moveTo(48, -8);
          ctx.lineTo(72, -26);
        };
        // charred crust trench
        ctx.globalCompositeOperation = 'source-over';
        trace();
        ctx.strokeStyle = 'rgba(7,3,9,.62)';
        ctx.lineWidth = 16;
        ctx.stroke();
        // molten glow + core
        ctx.globalCompositeOperation = 'lighter';
        trace();
        ctx.strokeStyle = hexA(env.edge, 0.14 + pulse * 0.16);
        ctx.lineWidth = 11 + pulse * 3;
        ctx.stroke();
        trace();
        ctx.strokeStyle = hexA(env.hot, 0.48 + pulse * 0.3);
        ctx.lineWidth = 3.6;
        ctx.stroke();
        trace();
        ctx.strokeStyle = hexA(env.accent, 0.42 + pulse * 0.38);
        ctx.lineWidth = 1.3;
        ctx.stroke();
        // glowing fissure nodes
        if (i % 3 === 0) {
          drawGlow(12, 10, 26, env.accent, 0.38 + pulse * 0.3);
          ctx.fillStyle = hexA('#fff6d0', 0.55 + pulse * 0.35);
          ctx.beginPath();
          ctx.arc(12, 10, 2.6, 0, TAU);
          ctx.fill();
        }
        ctx.restore();
      }
    } else if (env.decal === 'ice') {
      for (let i = 0; i < 16; i++) {
        const s = i * 47.1 + 5.7;
        const x = 140 + hash01(s) * (W - 280);
        const y = 130 + hash01(s + 3.7) * (H - 260);
        const rot = hash01(s + 8.2) * TAU;
        const sc = 0.65 + hash01(s + 5.5) * 0.85;
        const shimmer = 0.5 + 0.5 * Math.sin(t * 1.6 + i * 1.9);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(rot);
        ctx.scale(sc, sc);
        ctx.globalCompositeOperation = 'source-over';
        // translucent ice sheet
        ctx.beginPath();
        ctx.moveTo(-72, 2);
        ctx.lineTo(-14, -24);
        ctx.lineTo(66, -8);
        ctx.lineTo(36, 20);
        ctx.lineTo(-26, 24);
        ctx.closePath();
        ctx.fillStyle = hexA(env.edge, 0.055 + shimmer * 0.035);
        ctx.fill();
        ctx.strokeStyle = hexA(env.edge, 0.28 + shimmer * 0.2);
        ctx.lineWidth = 1.8;
        ctx.stroke();
        // fracture lines
        ctx.beginPath();
        ctx.moveTo(-50, 3);
        ctx.lineTo(-8, -8);
        ctx.lineTo(14, 8);
        ctx.lineTo(48, -4);
        ctx.moveTo(-8, -8);
        ctx.lineTo(8, -22);
        ctx.moveTo(14, 8);
        ctx.lineTo(28, 19);
        ctx.strokeStyle = hexA('#e9ffff', 0.34 + shimmer * 0.26);
        ctx.lineWidth = 1.2;
        ctx.stroke();
        // frozen core glint
        ctx.globalCompositeOperation = 'lighter';
        drawGlow(-8, -8, 24, env.edge, 0.22 + shimmer * 0.18);
        ctx.strokeStyle = hexA(env.edge, 0.16 + shimmer * 0.12);
        ctx.setLineDash([6, 10]);
        ctx.lineDashOffset = -t * 12;
        ctx.beginPath();
        ctx.arc(0, 0, 56, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
    } else if (env.decal === 'hive') {
      for (let i = 0; i < 14; i++) {
        const s = i * 61.3 + 9.1;
        const x = 150 + hash01(s) * (W - 300);
        const y = 150 + hash01(s + 4.9) * (H - 300);
        const r = 30 + hash01(s + 2.6) * 44;
        const pulse = 0.5 + 0.5 * Math.sin(t * (1.1 + hash01(s + 6.2) * 0.8) + i * 2.1);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(hash01(s + 1.8) * TAU);
        ctx.globalCompositeOperation = 'source-over';
        const g = ctx.createRadialGradient(-r * 0.2, -r * 0.25, 2, 0, 0, r);
        g.addColorStop(0, hexA(env.hot, 0.15 + pulse * 0.11));
        g.addColorStop(0.55, hexA(env.edge, 0.09 + pulse * 0.06));
        g.addColorStop(1, 'rgba(4,10,9,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.66, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = hexA(env.edge, 0.26 + pulse * 0.22);
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(0, 0, r, r * 0.66, 0, 0, TAU);
        ctx.stroke();
        // tendrils
        ctx.strokeStyle = hexA(env.hot, 0.22 + pulse * 0.2);
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(-r * 0.85, 0);
        ctx.bezierCurveTo(-r * 1.3, -r * 0.7, -r * 0.2, -r * 1.1, r * 0.1, -r * 0.72);
        ctx.moveTo(r * 0.8, r * 0.12);
        ctx.bezierCurveTo(r * 1.35, r * 0.55, r * 0.4, r * 1.05, -r * 0.05, r * 0.7);
        ctx.stroke();
        // nucleus
        ctx.globalCompositeOperation = 'lighter';
        drawGlow(r * 0.08, -r * 0.05, r * 0.54, env.hot, 0.2 + pulse * 0.22);
        ctx.fillStyle = hexA(env.hot, 0.38 + pulse * 0.26);
        ctx.beginPath();
        ctx.arc(r * 0.08, -r * 0.05, r * 0.15, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    } else if (env.decal === 'circuits') {
      for (let i = 0; i < 14; i++) {
        const s = i * 43.7 + 7.9;
        const x = 150 + Math.round(hash01(s) * ((W - 300) / 40)) * 40;
        const y = 140 + Math.round(hash01(s + 3.1) * ((H - 280) / 40)) * 40;
        const flip = i % 2 === 0 ? 1 : -1;
        const pulse = 0.5 + 0.5 * Math.sin(t * 1.7 + i * 1.3);
        ctx.save();
        ctx.translate(x, y);
        ctx.scale(flip, 1);
        ctx.lineCap = 'square';
        ctx.lineJoin = 'miter';
        const trace = () => {
          ctx.beginPath();
          ctx.moveTo(-96, 0);
          ctx.lineTo(-40, 0);
          ctx.lineTo(-40, -32);
          ctx.lineTo(24, -32);
          ctx.lineTo(24, 16);
          ctx.lineTo(84, 16);
          ctx.moveTo(-40, 0);
          ctx.lineTo(-40, 38);
          ctx.lineTo(-8, 38);
          ctx.moveTo(24, -32);
          ctx.lineTo(24, -54);
          ctx.lineTo(58, -54);
        };
        ctx.globalCompositeOperation = 'source-over';
        trace();
        ctx.strokeStyle = 'rgba(5,4,16,.58)';
        ctx.lineWidth = 9;
        ctx.stroke();
        ctx.globalCompositeOperation = 'lighter';
        trace();
        ctx.strokeStyle = hexA(env.edge, 0.2 + pulse * 0.16);
        ctx.lineWidth = 4.5;
        ctx.stroke();
        trace();
        ctx.strokeStyle = hexA(env.accent, 0.4 + pulse * 0.22);
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.setLineDash([8, 10]);
        ctx.lineDashOffset = -t * 26 * flip;
        trace();
        ctx.strokeStyle = hexA('#ffffff', 0.26 + pulse * 0.2);
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.setLineDash([]);
        // junction nodes
        for (const [nx, ny] of [[-40, 0], [24, -32], [84, 16]]) {
          ctx.fillStyle = hexA(env.accent, 0.5 + pulse * 0.35);
          ctx.fillRect(nx - 4, ny - 4, 8, 8);
          drawGlow(nx, ny, 18, env.accent, 0.25 + pulse * 0.2);
        }
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawPlanetWeather(t, env) {
    if (!env) return;
    const w = view.w;
    const h = view.h;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    if (env.weather === 'ember') {
      // rising cinders + drifting heat embers
      for (let i = 0; i < 28; i++) {
        const s = i * 19.7 + 3.1;
        const speed = 24 + hash01(s + 1.2) * 46;
        const p = mod((t * speed) / (h + 70) + hash01(s + 5.5), 1);
        const x = mod(hash01(s + 2.3) * w + Math.sin(t * 0.8 + i * 1.7) * 26 + p * 34, w + 40) - 20;
        const y = h + 20 - p * (h + 60);
        const flick = 0.55 + 0.45 * Math.sin(t * (5 + hash01(s) * 4) + i);
        const a = (0.2 + hash01(s + 8.1) * 0.4) * flick * (1 - p * 0.35);
        const r = 1 + hash01(s + 4.1) * 2.2;
        const col = i % 3 === 0 ? env.accent : env.hot;
        drawGlow(x, y, r * 6, col, a * 0.5);
        ctx.fillStyle = hexA(i % 4 === 0 ? '#fff2c8' : col, a);
        ctx.beginPath();
        ctx.ellipse(x, y, r * 0.58, r * 1.25, Math.sin(t * 1.4 + i) * 0.7, 0, TAU);
        ctx.fill();
        if (i % 5 === 0) {
          ctx.strokeStyle = hexA(col, a * 0.4);
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          ctx.moveTo(x, y + r);
          ctx.lineTo(x + Math.sin(t * 1.2 + i) * 5, y + r * 3.2);
          ctx.stroke();
        }
      }
      for (let i = 0; i < 4; i++) {
        const p = mod(t * (0.11 + i * 0.033) + i * 0.27, 1);
        const sx = w * (1.06 - p * 1.06);
        const sy = h * (0.1 + i * 0.17) + Math.sin(p * 4 + i) * 28;
        ctx.strokeStyle = hexA(i % 2 ? env.hot : env.accent, 0.15 * (1 - p));
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + 80 + i * 22, sy - 20 - i * 5);
        ctx.stroke();
      }
    } else if (env.weather === 'snow') {
      for (let i = 0; i < 38; i++) {
        const s = i * 13.3 + 2.7;
        const speed = 68 + hash01(s + 1.4) * 95;
        const x = mod(hash01(s + 2.2) * w - t * (17 + hash01(s + 4.2) * 32), w + 50) - 25;
        const y = mod(hash01(s + 6.1) * h + t * speed, h + 50) - 25;
        const len = 6 + hash01(s + 3.3) * 11;
        const a = 0.13 + hash01(s + 8.6) * 0.3;
        ctx.strokeStyle = hexA(i % 5 === 0 ? '#ffffff' : env.edge, a);
        ctx.lineWidth = 0.9 + hash01(s + 5.5) * 1.1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.5, y + len);
        ctx.stroke();
        if (i < 7) drawGlow(x, y, 7 + hash01(s) * 7, env.accent, a * 0.45);
      }
      for (let i = 0; i < 3; i++) {
        const p = mod(t * 0.035 + i * 0.33, 1);
        ctx.strokeStyle = hexA(env.edge, 0.08 * (1 - p));
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(w * (0.2 + i * 0.3), h * (0.22 + i * 0.2), 160 + p * 380, 70 + p * 140, -0.2, 0, TAU);
        ctx.stroke();
      }
    } else if (env.weather === 'spores') {
      for (let i = 0; i < 30; i++) {
        const s = i * 23.9 + 4.3;
        const x = mod(hash01(s + 1.1) * w + Math.sin(t * (0.35 + hash01(s + 2.2) * 0.4) + i * 1.8) * 46, w + 30) - 15;
        const y = mod(hash01(s + 5.3) * h - t * (7 + hash01(s + 3.4) * 14), h + 30) - 15;
        const pulse = 0.55 + 0.45 * Math.sin(t * (2 + hash01(s + 7.7) * 2) + i * 1.3);
        const r = 1.1 + hash01(s + 6.6) * 2.4;
        const col = i % 4 === 0 ? env.hot : env.edge;
        drawGlow(x, y, r * 8, col, 0.18 + pulse * 0.2);
        ctx.fillStyle = hexA(col, 0.28 + pulse * 0.32);
        ctx.beginPath();
        ctx.arc(x, y, r, 0, TAU);
        ctx.fill();
        if (i % 3 === 0) {
          ctx.strokeStyle = hexA(col, 0.22);
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.arc(x, y, r * 2.8 + pulse * 2, 0, TAU);
          ctx.stroke();
        }
      }
    } else if (env.weather === 'data') {
      for (let i = 0; i < 34; i++) {
        const s = i * 31.1 + 1.9;
        const colX = Math.floor(hash01(s + 1.5) * Math.ceil(w / 32)) * 32 + 8;
        const speed = 130 + hash01(s + 2.8) * 240;
        const y = mod(hash01(s + 6.7) * h + t * speed, h + 90) - 45;
        const len = 16 + hash01(s + 4.4) * 46;
        const a = 0.1 + hash01(s + 8.2) * 0.26;
        const col = i % 4 === 0 ? env.hot : env.accent;
        const grad = ctx.createLinearGradient(colX, y, colX, y + len);
        grad.addColorStop(0, hexA(col, 0));
        grad.addColorStop(0.75, hexA(col, a));
        grad.addColorStop(1, hexA('#ffffff', a * 1.4));
        ctx.strokeStyle = grad;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(colX, y);
        ctx.lineTo(colX, y + len);
        ctx.stroke();
        if (i % 5 === 0) {
          ctx.fillStyle = hexA('#ffffff', a * 1.3);
          ctx.fillRect(colX - 2, y + len, 4, 4);
        }
      }
      for (let i = 0; i < 3; i++) {
        const y = mod(t * (80 + i * 55) + i * 230, h + 30) - 15;
        const a = 0.06 + 0.04 * Math.sin(t * 8 + i * 2);
        ctx.fillStyle = hexA(i % 2 ? env.hot : env.accent, a);
        ctx.fillRect(0, y, w, 1 + (i % 2));
      }
    }
    ctx.restore();
  }

  function drawArena(t) {
    const planet = game && game.mode === 'planet' ? planetById(game.planet) : null;
    const env = planet && planet.env ? planet.env : null;
    const edgeCol = env ? env.edge : '#3df5ff';
    const accentCol = env ? env.accent : '#ff2bd6';
    const hotCol = env ? env.hot : '#ffd23f';
    ctx.save();
    const ag = ctx.createRadialGradient(WORLD.w / 2, WORLD.h / 2, 80, WORLD.w / 2, WORLD.h / 2, WORLD.w * 0.68);
    ag.addColorStop(0, env ? env.groundA : 'rgba(22,22,62,.38)');
    ag.addColorStop(0.55, env ? env.groundB : 'rgba(8,13,32,.46)');
    ag.addColorStop(1, 'rgba(4,5,15,.66)');
    ctx.fillStyle = ag;
    ctx.fillRect(0, 0, WORLD.w, WORLD.h);

    // Faint tactical micro-grid inside the arena
    ctx.save();
    ctx.strokeStyle = env ? env.grid : 'rgba(93,140,255,.055)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 100; x < WORLD.w; x += 100) { ctx.moveTo(x, 0); ctx.lineTo(x, WORLD.h); }
    for (let y = 100; y < WORLD.h; y += 100) { ctx.moveTo(0, y); ctx.lineTo(WORLD.w, y); }
    ctx.stroke();
    ctx.restore();

    // Planet-specific ground hazards / terrain scars
    if (env) drawPlanetDecals(t, env);

    // centre emblem — layered neon reactor sigil
    const cx = WORLD.w / 2;
    const cy = WORLD.h / 2;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, 360, edgeCol, 0.07 + 0.025 * Math.sin(t * 1.4));
    drawGlow(170, -120, 180, accentCol, 0.055);
    ctx.globalCompositeOperation = 'source-over';
    for (const [r, col, lw] of [
      [170, hexA(edgeCol, 0.22), 2],
      [300, hexA(edgeCol, 0.16), 2.4],
      [460, hexA(accentCol, 0.12), 2],
    ]) {
      ctx.strokeStyle = col;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, TAU);
      ctx.stroke();
    }
    ctx.save();
    ctx.rotate(-t * 0.08);
    ctx.setLineDash([10, 22]);
    ctx.lineDashOffset = -t * 16;
    ctx.strokeStyle = hexA(edgeCol, 0.38);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 380, 0, TAU);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate(t * 0.05);
    ctx.strokeStyle = hexA(edgeCol, 0.26);
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 6; i++) {
      const a1 = (i * TAU) / 6;
      ctx.beginPath();
      ctx.arc(0, 0, 300, a1, a1 + 0.35);
      ctx.stroke();
    }
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4 + Math.PI / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 170, Math.sin(a) * 170);
      ctx.lineTo(Math.cos(a) * 460, Math.sin(a) * 460);
      ctx.stroke();
    }
    ctx.restore();
    ctx.save();
    ctx.rotate(-t * 0.22);
    hexPath(0, 0, 128, 6, 0);
    ctx.strokeStyle = hexA(accentCol, 0.24);
    ctx.lineWidth = 2;
    ctx.stroke();
    hexPath(0, 0, 74, 3, Math.PI / 2);
    ctx.strokeStyle = hexA(hotCol, 0.32);
    ctx.lineWidth = 1.6;
    ctx.stroke();
    ctx.restore();
    ctx.restore();

    // Hazard-striped inner perimeter that slowly crawls
    ctx.save();
    ctx.strokeStyle = hexA(accentCol, 0.28);
    ctx.lineWidth = 2;
    ctx.setLineDash([26, 20]);
    ctx.lineDashOffset = -t * 24;
    ctx.strokeRect(24, 24, WORLD.w - 48, WORLD.h - 48);
    ctx.restore();

    // corner brackets — edge + accent double locks
    const L = 72;
    ctx.lineCap = 'square';
    const corners = [
      [0, 0, 1, 1], [WORLD.w, 0, -1, 1], [0, WORLD.h, 1, -1], [WORLD.w, WORLD.h, -1, -1],
    ];
    for (const [x, y, sx, sy] of corners) {
      ctx.strokeStyle = hexA(edgeCol, 0.86);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(x + sx * L, y + sy * 3);
      ctx.lineTo(x + sx * 3, y + sy * 3);
      ctx.lineTo(x + sx * 3, y + sy * L);
      ctx.stroke();
      ctx.strokeStyle = hexA(accentCol, 0.72);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x + sx * (L + 12), y + sy * 14);
      ctx.lineTo(x + sx * 14, y + sy * 14);
      ctx.lineTo(x + sx * 14, y + sy * (L + 12));
      ctx.stroke();
      ctx.fillStyle = hexA(hotCol, 0.9);
      ctx.fillRect(x + sx * 22 - 3, y + sy * 22 - 3, 6, 6);
    }

    // Glowing perimeter frame
    const pulse = 0.72 + 0.28 * Math.sin(t * 1.8);
    ctx.save();
    ctx.shadowColor = hexA(edgeCol, 0.55 + pulse * 0.35);
    ctx.shadowBlur = 26 + pulse * 12;
    ctx.strokeStyle = hexA(edgeCol, 0.5 + pulse * 0.28);
    ctx.lineWidth = 3;
    ctx.strokeRect(0, 0, WORLD.w, WORLD.h);
    ctx.restore();
    ctx.strokeStyle = 'rgba(190,235,255,.32)';
    ctx.lineWidth = 1;
    ctx.strokeRect(7, 7, WORLD.w - 14, WORLD.h - 14);

    // Edge ticks
    ctx.strokeStyle = hexA(edgeCol, 0.32);
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let x = 200; x < WORLD.w; x += 200) {
      ctx.moveTo(x, 0); ctx.lineTo(x, 10);
      ctx.moveTo(x, WORLD.h); ctx.lineTo(x, WORLD.h - 10);
    }
    for (let y = 200; y < WORLD.h; y += 200) {
      ctx.moveTo(0, y); ctx.lineTo(10, y);
      ctx.moveTo(WORLD.w, y); ctx.lineTo(WORLD.w - 10, y);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawDust(t) {
    const x0 = camera.x - 20;
    const x1 = camera.x + viewW() + 20;
    const y0 = camera.y - 20;
    const y1 = camera.y + viewH() + 20;
    for (let i = 0; i < dust.length; i++) {
      const d = dust[i];
      const y = mod(d.y - t * d.v, WORLD.h);
      if (d.x < x0 || d.x > x1 || y < y0 || y > y1) continue;
      const alpha = d.a * (0.7 + 0.3 * Math.sin(t * 1.5 + d.ph));
      ctx.fillStyle = `rgba(157,196,255,${alpha.toFixed(3)})`;
      ctx.fillRect(d.x, y, d.s, d.s);
    }
  }

  function drawMenuAmbient(t) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const cx = WORLD.w / 2;
    const cy = WORLD.h / 2;
    // Ripple pulses
    for (let i = 0; i < 4; i++) {
      const k = mod(t * 0.22 + i / 4, 1);
      const r = 90 + k * 560;
      ctx.strokeStyle = hexA(i % 2 ? '#ff2bd6' : '#3df5ff', (1 - k) * 0.17);
      ctx.lineWidth = i % 2 ? 1.6 : 2.4;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, TAU);
      ctx.stroke();
    }
    // Rotating broken neon rings
    for (let ring = 0; ring < 3; ring++) {
      const r = 210 + ring * 110;
      const spin = t * (ring % 2 ? -0.22 : 0.16) + ring;
      const col = ring === 1 ? '#ff2bd6' : ring === 2 ? '#ffd23f' : '#3df5ff';
      for (let s = 0; s < 4; s++) {
        const a0 = spin + (s * TAU) / 4;
        ctx.strokeStyle = hexA(col, 0.2 + (ring === 0 ? 0.07 * Math.sin(t * 2 + s) : 0));
        ctx.lineWidth = ring === 1 ? 3 : 2;
        ctx.beginPath();
        ctx.arc(cx, cy, r, a0, a0 + 0.75);
        ctx.stroke();
      }
    }
    // Orbiting data packets
    for (let i = 0; i < 10; i++) {
      const r = 140 + i * 42;
      const sp = (i % 2 ? -1 : 1) * (0.26 + (i % 4) * 0.08);
      const a = t * sp + i * 1.7;
      const px = cx + Math.cos(a) * r;
      const py = cy + Math.sin(a) * r * 0.72;
      const col = i % 3 === 0 ? '#ff2bd6' : i % 3 === 1 ? '#3df5ff' : '#ffd23f';
      ctx.strokeStyle = hexA(col, 0.3);
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a - sp * 0.35) * r, cy + Math.sin(a - sp * 0.35) * r * 0.72);
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.fillStyle = col;
      ctx.beginPath();
      ctx.arc(px, py, 2.6, 0, TAU);
      ctx.fill();
      drawGlow(px, py, 16, col, 0.45);
    }
    drawGlow(cx, cy, 380, '#3df5ff', 0.11 + 0.03 * Math.sin(t * 1.2));
    drawGlow(cx + 130, cy + 70, 230, '#ff2bd6', 0.1);
    ctx.restore();
  }

  function drawPickups(t) {
    for (const p of game.pickups) {
      if (p.dead) continue;
      const bob = Math.sin(t * 4 + p.seed) * 2.2;
      ctx.save();
      ctx.translate(p.x, p.y + bob);
      ctx.globalCompositeOperation = 'lighter';
      drawGlow(0, 0, p.kind === 'heal' ? 32 + Math.sin(t * 5 + p.seed) * 4 : 22, '#7dff8e', 0.52);
      ctx.globalCompositeOperation = 'source-over';
      if (p.kind === 'xp') {
        ctx.rotate(t * 1.8 + p.seed);
        const s = 5.2 + Math.min(2, p.value * 0.3);
        ctx.beginPath();
        ctx.moveTo(0, -s * 1.25);
        ctx.lineTo(s * 0.82, 0);
        ctx.lineTo(0, s * 1.25);
        ctx.lineTo(-s * 0.82, 0);
        ctx.closePath();
        ctx.fillStyle = 'rgba(140,255,107,.28)';
        ctx.fill();
        ctx.strokeStyle = '#b7ff9e';
        ctx.lineWidth = 1.6;
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(0, -s * 0.55);
        ctx.lineTo(s * 0.36, 0);
        ctx.lineTo(0, s * 0.55);
        ctx.lineTo(-s * 0.36, 0);
        ctx.closePath();
        ctx.fillStyle = '#f1ffec';
        ctx.fill();
      } else {
        ctx.rotate(Math.sin(t * 2 + p.seed) * 0.15);
        ctx.beginPath();
        ctx.arc(0, 0, 11, 0, TAU);
        ctx.fillStyle = 'rgba(7,26,18,.92)';
        ctx.fill();
        ctx.strokeStyle = '#8cff6b';
        ctx.lineWidth = 2.2;
        ctx.stroke();
        ctx.fillStyle = '#d3ffc0';
        ctx.fillRect(-6, -2, 12, 4);
        ctx.fillRect(-2, -6, 4, 12);
      }
      ctx.restore();
    }
  }

  function drawSpawnMarkers(t) {
    for (const m of game.spawnMarkers) {
      const prog = 1 - clamp(m.timer / m.duration, 0, 1);
      const base = ENEMY_TYPES[m.type];
      const color = m.elite ? '#ffd166' : base.color;
      const baseR = base.isBoss ? base.radius * 1.08 : 24;
      ctx.save();
      ctx.translate(m.x, m.y);
      // ground lantern glow
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      drawGlow(0, 0, baseR * (1.7 + Math.sin(t * 8) * 0.12), color, 0.3 + prog * 0.28);
      // vertical warp pillar
      const pillar = ctx.createLinearGradient(0, -baseR * 3.2, 0, baseR * 0.6);
      pillar.addColorStop(0, hexA(color, 0));
      pillar.addColorStop(0.55, hexA(color, 0.12 + prog * 0.2));
      pillar.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = pillar;
      ctx.fillRect(-baseR * (0.2 + prog * 0.12), -baseR * 3.2, baseR * (0.4 + prog * 0.24), baseR * 3.8);
      ctx.restore();

      ctx.globalAlpha = 0.45 + prog * 0.55;
      // outer shrinking rings
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, baseR + (1 - prog) * 30, 0, TAU);
      ctx.stroke();
      ctx.strokeStyle = hexA('#ffffff', 0.25 + prog * 0.3);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(0, 0, baseR * (1.35 - prog * 0.25), 0, TAU);
      ctx.stroke();

      // rotating targeting reticle brackets
      ctx.save();
      ctx.rotate(t * 2.2 * (m.elite ? 1.5 : 1));
      ctx.strokeStyle = hexA(color, 0.9);
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4;
        ctx.beginPath();
        ctx.arc(0, 0, baseR * 0.92, a - 0.28, a + 0.28);
        ctx.stroke();
      }
      ctx.rotate(-t * 4.6);
      ctx.setLineDash([5, 7]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = hexA(color, 0.78);
      ctx.beginPath();
      ctx.arc(0, 0, baseR * 0.66, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      // collapsing core + crosshair
      const rr = Math.max(1, baseR * 0.55 * prog);
      const cg = ctx.createRadialGradient(0, 0, 0, 0, 0, rr * 1.4);
      cg.addColorStop(0, hexA('#ffffff', 0.32 + prog * 0.36));
      cg.addColorStop(0.5, hexA(color, 0.16 + prog * 0.2));
      cg.addColorStop(1, hexA(color, 0));
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(0, 0, rr * 1.4, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = hexA('#ffffff', 0.85);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(-8, 0); ctx.lineTo(8, 0);
      ctx.moveTo(0, -8); ctx.lineTo(0, 8);
      ctx.stroke();
      // inward chevrons
      for (let i = 0; i < 4; i++) {
        const a = (i * TAU) / 4 + Math.PI / 4;
        const r0 = baseR * (1.18 - prog * 0.35);
        ctx.save();
        ctx.rotate(a);
        ctx.strokeStyle = hexA(color, 0.65);
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(r0 - 7, -5); ctx.lineTo(r0, 0); ctx.lineTo(r0 - 7, 5);
        ctx.stroke();
        ctx.restore();
      }
      if (m.elite) {
        ctx.fillStyle = '#ffd166';
        ctx.beginPath();
        ctx.arc(0, -baseR - 12, 3.2, 0, TAU);
        ctx.fill();
        drawGlow(0, -baseR - 12, 12, '#ffd166', 0.7);
      }
      ctx.restore();
    }
  }

  function drawShockwaves() {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const s of game.shockwaves) {
      const k = 1 - clamp(s.life / s.maxLife, 0, 1);
      const r = s.maxR * (1 - Math.pow(1 - k, 2));
      const fade = Math.max(0, 1 - k);
      // soft outer bloom
      if (s.width >= 2.4) {
        ctx.globalAlpha = fade * 0.22;
        ctx.strokeStyle = s.color;
        ctx.lineWidth = s.width * 3.2 * (1 - k * 0.55);
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(1, r), 0, TAU);
        ctx.stroke();
      }
      // crisp neon core
      ctx.globalAlpha = fade * 0.95;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(0.5, s.width * (1 - k * 0.65));
      ctx.beginPath();
      ctx.arc(s.x, s.y, Math.max(1, r), 0, TAU);
      ctx.stroke();
      // echo ring for big blasts
      if (s.maxR >= 160) {
        ctx.globalAlpha = fade * 0.42;
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = Math.max(0.6, s.width * 0.38);
        ctx.beginPath();
        ctx.arc(s.x, s.y, Math.max(1, r * 0.76), 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawGhosts() {
    if (!game.ghosts.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = '#3df5ff';
    ctx.lineWidth = 1.8;
    ctx.lineJoin = 'round';
    for (const g of game.ghosts) {
      const a = clamp(g.life / g.maxLife, 0, 1);
      ctx.save();
      ctx.translate(g.x, g.y);
      ctx.rotate(g.angle);
      ctx.globalAlpha = a * 0.5;
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(-13, -13);
      ctx.lineTo(-6, 0);
      ctx.lineTo(-13, 13);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function hexPath(cx, cy, radius, sides, rotation = 0) {
    ctx.beginPath();
    for (let i = 0; i < sides; i++) {
      const a = rotation + (i * TAU) / sides;
      const x = cx + Math.cos(a) * radius;
      const y = cy + Math.sin(a) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }

  function shipHullColors(col) {
    if (col === '#ffc83d' || col === '#ffe066') return ['#3b2c0b', '#6e5314', '#1d1808'];
    if (col === '#c29bff') return ['#271a3e', '#463277', '#150f24'];
    if (col === '#9cff7a' || col === '#5ff2c8') return ['#183114', '#315c25', '#0d1b0b'];
    if (col === '#ff8a7a') return ['#3a1714', '#6e2c26', '#1f0d0b'];
    if (col === '#ff6bd6') return ['#3a1236', '#6d2867', '#1f0b1c'];
    if (col === '#7aa7ff') return ['#12264a', '#294e8f', '#0b1730'];
    return ['#0b2746', '#0f4468', '#0b1c38'];
  }

  function drawWardBubble(t, wardTime, wardDuration) {
    const r = 33 + Math.sin(t * 6) * 2;
    const k = wardDuration > 0 ? clamp(wardTime / wardDuration, 0, 1) : 1;
    const blink = wardTime < 0.9 && Math.sin(t * 42) > 0 ? 0.55 : 1;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = blink;
    drawGlow(0, 0, r * 1.8, '#b6ff5c', 0.24 + 0.14 * k);
    const g = ctx.createRadialGradient(0, 0, r * 0.5, 0, 0, r * 1.06);
    g.addColorStop(0, 'rgba(182,255,92,0)');
    g.addColorStop(0.72, 'rgba(61,245,255,.08)');
    g.addColorStop(1, 'rgba(182,255,92,.32)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.06, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = 'rgba(182,255,92,.88)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, TAU);
    ctx.stroke();
    ctx.save();
    ctx.rotate(t * 1.15);
    hexPath(0, 0, r * 0.9, 6, 0);
    ctx.strokeStyle = 'rgba(182,255,92,.36)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.rotate(-t * 2.3);
    ctx.setLineDash([4, 8]);
    ctx.strokeStyle = 'rgba(61,245,255,.68)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.13, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
    for (let i = 0; i < 3; i++) {
      const a = t * 2.6 + (i * TAU) / 3;
      ctx.fillStyle = '#ecffd8';
      ctx.beginPath();
      ctx.arc(Math.cos(a) * r * 1.04, Math.sin(a) * r * 1.04, 2.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  function drawPlayer(t) {
    if (player.dead) return;
    const blink = player.invuln > 0 && player.dashTime <= 0;
    const alpha = blink ? (Math.sin(t * 46) > 0 ? 0.35 : 1) : 1;
    const dashGlow = player.dashTime > 0 ? 1 : 0;
    const shipCol = game.mode === 'coop' ? (COOP_SLOT_COLORS[(coop.selfSlot || 0) % COOP_SLOT_COLORS.length] || '#3df5ff') : '#3df5ff';
    ctx.save();
    ctx.translate(player.x, player.y);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, 78 + dashGlow * 32, player.overdrive > 0 ? '#ffd166' : shipCol, 0.22 + dashGlow * 0.25 + (player.overdrive > 0 ? 0.14 : 0));
    ctx.restore();
    if (player.overdrive > 0) {
      ctx.save();
      ctx.rotate(t * 1.6);
      ctx.strokeStyle = 'rgba(255,209,102,.82)';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([7, 7]);
      ctx.beginPath();
      ctx.arc(0, 0, 27 + Math.sin(t * 8) * 2, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    if (player.hp / player.maxHp <= 0.45 && player.adrenaline > 0) {
      ctx.save();
      ctx.rotate(-t * 1.2);
      ctx.strokeStyle = 'rgba(255,107,132,.72)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(0, 0, 30, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
    if (player.wardTime > 0) drawWardBubble(t, player.wardTime, player.wardDuration || WARD_TIME);
    ctx.rotate(player.angle);
    ctx.translate(-player.recoil, 0);
    ctx.globalAlpha = alpha;

    // engine flame
    const speed = Math.hypot(player.vx, player.vy);
    const flick = 0.7 + Math.sin(t * 38) * 0.2 + Math.min(1, speed / player.speed) * 0.25;
    const flameLen = 15 * flick + dashGlow * 22;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const fg = ctx.createLinearGradient(-11, 0, -11 - flameLen, 0);
    fg.addColorStop(0, 'rgba(255,255,255,.95)');
    fg.addColorStop(0.4, hexA(shipCol, 0.72));
    fg.addColorStop(1, hexA(shipCol, 0));
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-11, -5.5);
    ctx.lineTo(-11 - flameLen, 0);
    ctx.lineTo(-11, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // hull
    ctx.beginPath();
    ctx.moveTo(23, 0);
    ctx.lineTo(3, -9);
    ctx.lineTo(-11, -15);
    ctx.lineTo(-7, -4.5);
    ctx.lineTo(-11, 0);
    ctx.lineTo(-7, 4.5);
    ctx.lineTo(-11, 15);
    ctx.lineTo(3, 9);
    ctx.closePath();
    const hull = ctx.createLinearGradient(-12, -14, 22, 10);
    const hullCols = shipHullColors(shipCol);
    hull.addColorStop(0, hullCols[0]);
    hull.addColorStop(0.55, hullCols[1]);
    hull.addColorStop(1, hullCols[2]);
    ctx.fillStyle = hull;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = shipCol === '#3df5ff' ? '#7ff9ff' : shipCol;
    ctx.stroke();

    // wing accents
    ctx.strokeStyle = 'rgba(255,77,109,.92)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-3, -10); ctx.lineTo(5, -7.5);
    ctx.moveTo(-3, 10); ctx.lineTo(5, 7.5);
    ctx.stroke();

    // cockpit
    ctx.beginPath();
    ctx.moveTo(20, 0); ctx.lineTo(2, 0);
    ctx.strokeStyle = 'rgba(191,252,255,.75)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(5.5, 0, 3.4, 0, TAU);
    ctx.fillStyle = '#d8fdff';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(5.5, 0, 1.6, 0, TAU);
    ctx.fillStyle = shipCol === '#3df5ff' ? '#20b7ff' : shipCol;
    ctx.fill();
    ctx.restore();
  }

  function drawEnemy(e, t) {
    const flash = e.hitFlash > 0;
    const col = flash ? '#ffffff' : e.color;
    const sc = e.spawnAge < 1 ? Math.max(0.05, easeOutBack(clamp(e.spawnAge, 0, 1))) : 1;
    const alpha = clamp(e.spawnAge * 2.5, 0.2, 1);

    ctx.save();
    ctx.translate(e.x, e.y);
    ctx.scale(sc, sc);

    // Spawn warp-in arcs
    if (e.spawnAge < 1) {
      const w = clamp(e.spawnAge, 0, 1);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (1 - w) * 0.85;
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.2;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(0, 0, e.r * (0.5 + w * 1.7 + i * 0.3), -t * 3 + i * 2.1, -t * 3 + i * 2.1 + 1.5);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Hovering threat halo — rotating broken neon arcs under every hostile
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const auraPulse = 0.5 + 0.5 * Math.sin(t * 4.2 + e.wobble);
    ctx.rotate(t * (e.elite ? 1.7 : 0.8) + e.wobble);
    ctx.strokeStyle = hexA(col, 0.2 + auraPulse * 0.22);
    ctx.lineWidth = e.elite ? 2.2 : 1.5;
    for (let i = 0; i < 3; i++) {
      const a0 = (i * TAU) / 3;
      ctx.beginPath();
      ctx.arc(0, 0, e.r * (1.36 + (i === 0 ? auraPulse * 0.09 : 0)), a0, a0 + 0.66);
      ctx.stroke();
    }
    if (e.elite) {
      ctx.rotate(-t * 3.4);
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = 'rgba(255,209,102,.68)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.arc(0, 0, e.r * 1.64, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, e.r * (e.boss ? 3.4 : 2.7), col, flash ? 0.6 : (e.boss ? 0.42 : 0.3));
    ctx.restore();

    ctx.globalAlpha = alpha;

    if (e.elite) {
      ctx.save();
      ctx.rotate(t * 0.6);
      ctx.strokeStyle = flash ? '#ffffff' : '#ffd166';
      ctx.lineWidth = 1.8;
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -t * 16;
      ctx.beginPath();
      ctx.arc(0, 0, e.r + 8, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (e.type === 'grunt') {
      ctx.rotate(e.angle);
      const r = e.r;
      ctx.beginPath();
      ctx.moveTo(r * 1.38, 0);
      ctx.lineTo(-r * 0.9, -r * 0.98);
      ctx.lineTo(-r * 0.32, 0);
      ctx.lineTo(-r * 0.9, r * 0.98);
      ctx.closePath();
      ctx.fillStyle = flash ? 'rgba(255,255,255,.82)' : 'rgba(255,77,109,.18)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.28, 0, r * 0.22, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#ffe1e6';
      ctx.fill();
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.45);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(-r * 0.6, -r * 0.45); ctx.lineTo(r * 0.05, -r * 0.1);
      ctx.moveTo(-r * 0.6, r * 0.45); ctx.lineTo(r * 0.05, r * 0.1);
      ctx.stroke();
      // crimson afterburner wakes
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexA(col, 0.62);
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(-r * 0.82, -r * 0.46);
      ctx.lineTo(-r * (1.5 + 0.28 * Math.sin(t * 22 + e.wobble)), -r * 0.72);
      ctx.moveTo(-r * 0.82, r * 0.46);
      ctx.lineTo(-r * (1.5 + 0.28 * Math.cos(t * 19 + e.wobble)), r * 0.72);
      ctx.stroke();
      ctx.restore();
    } else if (e.type === 'mite') {
      ctx.rotate(e.angle + Math.sin(e.age * 14 + e.wobble) * 0.2);
      const r = e.r;
      ctx.beginPath();
      ctx.moveTo(r * 1.5, 0);
      ctx.lineTo(-r * 0.9, -r);
      ctx.lineTo(-r * 0.35, 0);
      ctx.lineTo(-r * 0.9, r);
      ctx.closePath();
      ctx.fillStyle = flash ? 'rgba(255,255,255,.82)' : 'rgba(255,159,67,.22)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(r * 0.2, 0, r * 0.22, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#fff0dd';
      ctx.fill();
      // frantic afterimage arcs
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexA(col, 0.4);
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.7 + 0.25 * Math.sin(t * 18 + e.wobble)), t * 7, t * 7 + 1.3);
      ctx.stroke();
      ctx.restore();
    } else if (e.type === 'spitter') {
      const r = e.r;
      // telegraph laser while the turret is charging
      if (e.windup > 0) {
        const cp = 1 - clamp(e.windup / (e.windupMax || 0.44), 0, 1);
        ctx.save();
        ctx.rotate(e.angle);
        ctx.globalCompositeOperation = 'lighter';
        ctx.strokeStyle = hexA('#ffd166', 0.16 + cp * 0.42);
        ctx.lineWidth = 1 + cp * 1.2;
        ctx.setLineDash([9, 8]);
        ctx.lineDashOffset = -t * 44;
        ctx.beginPath();
        ctx.moveTo(r * 1.6, 0);
        ctx.lineTo(r * (3.4 + cp * 2.6), 0);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }
      // barrel toward the pilot, drawn behind the body
      ctx.save();
      ctx.rotate(e.angle);
      ctx.strokeStyle = col;
      ctx.lineWidth = r * 0.36;
      ctx.beginPath();
      ctx.moveTo(r * 0.2, 0);
      ctx.lineTo(r * 1.5, 0);
      ctx.stroke();
      ctx.strokeStyle = flash ? 'rgba(255,255,255,.9)' : 'rgba(24,14,4,.85)';
      ctx.lineWidth = r * 0.13;
      ctx.beginPath();
      ctx.moveTo(r * 0.75, 0);
      ctx.lineTo(r * 1.42, 0);
      ctx.stroke();
      ctx.restore();
      // rotating turret body
      ctx.save();
      ctx.rotate(e.age * 0.45 + e.wobble);
      hexPath(0, 0, r * 1.18, 6, 0);
      ctx.fillStyle = flash ? 'rgba(255,255,255,.82)' : 'rgba(31,21,7,.92)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.64, 0, TAU);
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.65);
      ctx.lineWidth = 1.4;
      ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.28, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#ffe3a0';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.12, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#6e4a06';
      ctx.fill();
      ctx.restore();
      // muzzle charge
      if (e.windup > 0) {
        const cp = 1 - clamp(e.windup / (e.windupMax || 0.44), 0, 1);
        const mx = Math.cos(e.angle) * r * 1.62;
        const my = Math.sin(e.angle) * r * 1.62;
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        drawGlow(mx, my, r * (1.0 + cp * 1.15), '#ffd166', 0.55 + cp * 0.3);
        ctx.fillStyle = `rgba(255,246,205,${(0.45 + cp * 0.55).toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(mx, my, r * (0.2 + cp * 0.3), 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    } else if (e.type === 'splitter') {
      ctx.rotate(e.age * 0.8 + e.wobble);
      const r = e.r;
      ctx.beginPath();
      for (let i = 0; i < 16; i++) {
        const a = (i * TAU) / 16;
        const rr = i % 2 === 0 ? r * 1.08 : r * 0.8;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.fillStyle = flash ? 'rgba(255,255,255,.82)' : 'rgba(255,62,200,.16)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.62, 0, TAU);
      ctx.fillStyle = flash ? 'rgba(255,255,255,.25)' : 'rgba(8,7,22,.7)';
      ctx.fill();
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.5);
      ctx.lineWidth = 1.2;
      ctx.stroke();
      for (let i = 0; i < 3; i++) {
        const a = e.age * 1.8 + (i * TAU) / 3;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 0.34, Math.sin(a) * r * 0.34, r * 0.19, 0, TAU);
        ctx.fillStyle = flash ? '#ffffff' : '#ffd0f3';
        ctx.fill();
      }
      // unstable fission ring
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexA(col, 0.42);
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 7]);
      ctx.lineDashOffset = -t * 22;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.55 + 0.07 * Math.sin(t * 6 + e.wobble)), 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    } else if (e.type === 'brute') {
      ctx.rotate(e.age * 0.22 + e.wobble);
      const r = e.r;
      // orbiting armor arcs
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const bp = 0.5 + 0.5 * Math.sin(t * 5 + e.wobble);
      ctx.rotate(-t * 0.85);
      ctx.strokeStyle = hexA(col, 0.42 + bp * 0.28);
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 3; i++) {
        ctx.beginPath();
        ctx.arc(0, 0, r * (1.42 + bp * 0.06), (i * TAU) / 3 + 0.15, (i * TAU) / 3 + 0.95);
        ctx.stroke();
      }
      ctx.restore();
      hexPath(0, 0, r * 1.12, 6, 0);
      ctx.fillStyle = flash ? 'rgba(255,255,255,.82)' : 'rgba(166,124,255,.16)';
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 3.4;
      ctx.stroke();
      hexPath(0, 0, r * 0.74, 6, Math.PI / 6);
      ctx.fillStyle = 'rgba(7,8,24,.55)';
      ctx.fill();
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.75);
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.35);
      ctx.lineWidth = 1.4;
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.74, Math.sin(a) * r * 0.74);
        ctx.lineTo(Math.cos(a) * r * 1.12, Math.sin(a) * r * 1.12);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.26, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#e9deff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.12, 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : '#6f45e8';
      ctx.fill();
    } else if (e.boss) {
      drawBoss(e, t, flash, col);
    }

    ctx.restore();

    if (!e.boss && e.spawnAge > 0.35) {
      // Bigger, bolder health bars so tougher enemies are easy to read at a glance.
      ctx.save();
      const w = Math.max(38, e.r * 2.6);
      const x = e.x - w / 2;
      const y = e.y - e.r - (e.elite ? 25 : 18);
      const ratio = clamp(e.hp / e.maxHp, 0, 1);
      const barH = 5;
      ctx.fillStyle = 'rgba(4,8,18,.84)';
      ctx.fillRect(x - 1.5, y - 1.5, w + 3, barH + 3);
      ctx.strokeStyle = hexA(e.elite ? '#ffd166' : e.color, 0.5);
      ctx.lineWidth = 1;
      ctx.strokeRect(x - 1.5, y - 1.5, w + 3, barH + 3);
      ctx.fillStyle = 'rgba(255,255,255,.12)';
      ctx.fillRect(x, y, w, barH);
      ctx.save();
      ctx.shadowColor = e.elite ? '#ffd166' : e.color;
      ctx.shadowBlur = 9;
      ctx.fillStyle = e.elite ? '#ffd166' : e.color;
      ctx.fillRect(x, y, w * ratio, barH);
      ctx.restore();
      ctx.fillStyle = 'rgba(4,8,18,.42)';
      for (let sx = x + 7; sx < x + w; sx += 8) ctx.fillRect(sx, y, 1.4, barH);
      ctx.fillStyle = 'rgba(255,255,255,.3)';
      ctx.fillRect(x, y, w * ratio, 1.5);
      if (e.elite || e.type === 'brute' || e.hp < e.maxHp) {
        const shownMax = Math.ceil(e.maxHp);
        const label = `${Math.min(Math.ceil(e.hp), shownMax)} / ${shownMax}`;
        ctx.font = '700 10px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(3,6,14,.88)';
        ctx.strokeText(label, e.x, y - 3);
        ctx.fillStyle = e.elite ? '#ffe3a0' : '#edf6ff';
        ctx.fillText(label, e.x, y - 3);
      }
      ctx.restore();
    }
  }

  function drawBoss(e, t, flash, col) {
    // Giant bosses keep their color under sustained fire; hits pulse a white rim instead.
    const hit = !!flash;
    flash = false;
    col = e.color;
    const r = e.r;
    const kind = e.bossKind || 'overseer';
    const pulse = 1 + Math.sin(e.age * 3) * 0.03;
    const charging = e.windup > 0;
    const charge = charging ? 1 - clamp(e.windup / (e.windupMax || 0.6), 0, 1) : 0;
    const accent = kind === 'colossus' ? '#ffb03d' : kind === 'hive' ? '#8cff6b' : '#ffd166';
    const bossAura = kind === 'colossus' ? '#ff8a3d' : kind === 'hive' ? '#ff3ec8' : '#ff4d6d';

    // Boss ground aura — breathing neon reactor field, orbital shards and enraged arcs.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, r * (2.6 + 0.14 * Math.sin(t * 2.4)), bossAura, e.enraged ? 0.34 : 0.25);
    ctx.save();
    ctx.rotate(t * 0.22);
    ctx.strokeStyle = hexA(bossAura, 0.36);
    ctx.lineWidth = 3;
    ctx.setLineDash([22, 16]);
    ctx.lineDashOffset = -t * 26;
    ctx.beginPath();
    ctx.arc(0, 0, r * 1.68, 0, TAU);
    ctx.stroke();
    ctx.restore();
    ctx.save();
    ctx.rotate(-t * 0.34);
    ctx.strokeStyle = 'rgba(255,210,63,.28)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 6; i++) {
      const a = (i * TAU) / 6;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.98, a, a + 0.62);
      ctx.stroke();
    }
    ctx.restore();
    for (let i = 0; i < 8; i++) {
      const a = t * (0.7 + (i % 3) * 0.14) + (i * TAU) / 8;
      const rr = r * (1.46 + 0.07 * Math.sin(t * 3 + i * 1.3));
      const ox = Math.cos(a) * rr;
      const oy = Math.sin(a) * rr;
      const oc = i % 3 === 0 ? '#ffd166' : i % 3 === 1 ? bossAura : '#3df5ff';
      drawGlow(ox, oy, r * 0.19, oc, 0.55);
      ctx.fillStyle = '#fff6d6';
      ctx.beginPath();
      ctx.arc(ox, oy, 2.6, 0, TAU);
      ctx.fill();
    }
    if (e.enraged) {
      ctx.strokeStyle = 'rgba(255,110,170,.62)';
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 5; i++) {
        const a = t * 1.7 + (i * TAU) / 5;
        const r0 = r * 0.88;
        const r1 = r * (1.3 + 0.1 * Math.sin(t * 14 + i));
        const a2 = a + 0.22 + 0.12 * Math.sin(t * 9 + i * 2);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
        ctx.lineTo(Math.cos(a2) * (r0 + r1) * 0.5, Math.sin(a2) * (r0 + r1) * 0.5);
        ctx.lineTo(Math.cos(a + 0.34) * r1, Math.sin(a + 0.34) * r1);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Ground telegraph while charging a huge attack.
    if (charging) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = hexA(bossAura, 0.32 + charge * 0.46);
      ctx.lineWidth = 3 + charge * 3.5;
      ctx.setLineDash([14, 12]);
      ctx.lineDashOffset = -t * 34;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.34 + charge * 1.25), 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.strokeStyle = hexA('#ffd166', 0.28 + charge * 0.5);
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(0, 0, r * (1.1 + charge * 0.7), -t * 1.4, -t * 1.4 + TAU * 0.86);
      ctx.stroke();
      // warning chevrons streaming inward
      for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8 + t * 0.4;
        const rr = r * (2.5 - charge * 0.7);
        ctx.save();
        ctx.rotate(a);
        ctx.strokeStyle = hexA(accent, 0.25 + charge * 0.55);
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(rr - 12, -7);
        ctx.lineTo(rr, 0);
        ctx.lineTo(rr - 12, 7);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }

    if (kind === 'colossus') {
      // Armored siege platform: rotating octagon armor + orbital fists.
      ctx.save();
      ctx.rotate(t * 0.24);
      const sides = 8;
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i * TAU) / sides;
        const rr = r * (i % 2 === 0 ? 1.16 : 1.0) * pulse;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const armor = ctx.createRadialGradient(-r * 0.25, -r * 0.25, r * 0.1, 0, 0, r * 1.16);
      armor.addColorStop(0, flash ? 'rgba(255,255,255,.9)' : e.enraged ? 'rgba(132,36,10,.98)' : 'rgba(104,48,14,.97)');
      armor.addColorStop(1, 'rgba(15,8,12,.98)');
      ctx.fillStyle = armor;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 4.6;
      ctx.stroke();
      ctx.strokeStyle = hexA('#ffd166', 0.45);
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let i = 0; i < sides; i++) {
        const a = (i * TAU) / sides;
        ctx.moveTo(Math.cos(a) * r * 0.66, Math.sin(a) * r * 0.66);
        ctx.lineTo(Math.cos(a) * r * 1.04, Math.sin(a) * r * 1.04);
      }
      ctx.stroke();
      ctx.restore();

      for (let i = 0; i < 4; i++) {
        const a = -t * 0.9 + (i * TAU) / 4;
        const fx = Math.cos(a) * r * 1.32;
        const fy = Math.sin(a) * r * 1.32;
        ctx.strokeStyle = hexA(col, 0.26);
        ctx.lineWidth = Math.max(3, r * 0.06);
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * r * 0.88, Math.sin(a) * r * 0.88);
        ctx.lineTo(fx, fy);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(fx, fy, r * 0.165, 0, TAU);
        ctx.fillStyle = flash ? '#ffffff' : 'rgba(42,20,12,.96)';
        ctx.fill();
        ctx.strokeStyle = flash ? '#ffffff' : '#ffd166';
        ctx.lineWidth = 3;
        ctx.stroke();
        if (!flash) {
          ctx.beginPath();
          ctx.arc(fx, fy, r * 0.06, 0, TAU);
          ctx.fillStyle = '#ffb03d';
          ctx.fill();
        }
      }

      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, 0, TAU);
      const core = ctx.createRadialGradient(-r * 0.18, -r * 0.18, r * 0.06, 0, 0, r * 0.68);
      core.addColorStop(0, flash ? 'rgba(255,255,255,.95)' : e.enraged ? 'rgba(150,42,14,.98)' : 'rgba(102,42,14,.98)');
      core.addColorStop(1, 'rgba(15,7,12,.98)');
      ctx.fillStyle = core;
      ctx.fill();
      ctx.strokeStyle = col;
      ctx.lineWidth = 3.4;
      ctx.stroke();

      ctx.save();
      ctx.rotate(-t * 0.55);
      hexPath(0, 0, r * 0.48, 6, 0);
      ctx.strokeStyle = hexA(flash ? '#ffffff' : '#ffd166', 0.52);
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    } else if (kind === 'hive') {
      // Organic cluster: six living lobes + orbiting swarm nodes.
      ctx.save();
      ctx.rotate(t * 0.32);
      for (let i = 0; i < 6; i++) {
        const a = (i * TAU) / 6;
        const lx = Math.cos(a) * r * 0.5;
        const ly = Math.sin(a) * r * 0.5;
        const lr = r * (i % 2 === 0 ? 0.5 : 0.41) * pulse;
        ctx.beginPath();
        ctx.arc(lx, ly, lr, 0, TAU);
        const lg = ctx.createRadialGradient(lx, ly, lr * 0.08, lx, ly, lr);
        lg.addColorStop(0, flash ? 'rgba(255,255,255,.92)' : e.enraged ? 'rgba(126,22,78,.96)' : 'rgba(94,19,78,.95)');
        lg.addColorStop(1, 'rgba(16,5,24,.97)');
        ctx.fillStyle = lg;
        ctx.fill();
        ctx.strokeStyle = col;
        ctx.lineWidth = 3.2;
        ctx.stroke();
        if (!flash) {
          ctx.beginPath();
          ctx.arc(lx, ly, lr * 0.22, 0, TAU);
          ctx.fillStyle = i % 2 === 0 ? '#8cff6b' : '#ff8fd9';
          ctx.fill();
        }
      }
      ctx.restore();

      for (let i = 0; i < 6; i++) {
        const a = -t * 1.15 + (i * TAU) / 6;
        const nx = Math.cos(a) * r * 1.3;
        const ny = Math.sin(a) * r * 1.3;
        ctx.beginPath();
        ctx.arc(nx, ny, r * 0.105, 0, TAU);
        ctx.fillStyle = flash ? '#ffffff' : i % 2 === 0 ? '#8cff6b' : '#ffd166';
        ctx.fill();
        ctx.strokeStyle = 'rgba(24,6,26,.88)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.save();
      ctx.rotate(-t * 0.6);
      hexPath(0, 0, r * 0.62, 8, 0);
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.52);
      ctx.lineWidth = 1.8;
      ctx.setLineDash([9, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    } else {
      // Overseer: rotating hex rings and orbiting control nodes.
      ctx.save();
      ctx.rotate(t * 0.45);
      hexPath(0, 0, r * 1.12 * pulse, 6, 0);
      ctx.strokeStyle = hexA(col, 0.75);
      ctx.lineWidth = 3.4;
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.rotate(-t * 0.8);
      hexPath(0, 0, r * 0.94, 6, 0);
      ctx.strokeStyle = hexA(flash ? '#ffffff' : e.enraged ? '#ffb03d' : e.color, 0.6);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([10, 8]);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();

      for (let i = 0; i < 4; i++) {
        const a = t * 1.5 + (i * TAU) / 4;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * r * 1.28, Math.sin(a) * r * 1.28, r * 0.115, 0, TAU);
        ctx.fillStyle = flash ? '#ffffff' : '#ffd166';
        ctx.fill();
        ctx.strokeStyle = 'rgba(30,8,12,.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // Central armored disc shared by all giant bosses.
    ctx.beginPath();
    ctx.arc(0, 0, r * (kind === 'overseer' ? 0.72 : 0.52), 0, TAU);
    const bg = ctx.createRadialGradient(-r * 0.2, -r * 0.2, r * 0.08, 0, 0, r * 0.72);
    bg.addColorStop(0, flash ? 'rgba(255,255,255,.92)' : e.enraged ? 'rgba(124,18,34,.96)' : kind === 'hive' ? 'rgba(88,18,86,.95)' : kind === 'colossus' ? 'rgba(112,44,14,.96)' : 'rgba(82,16,38,.95)');
    bg.addColorStop(1, 'rgba(14,7,20,.96)');
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.strokeStyle = col;
    ctx.lineWidth = 3.4;
    ctx.stroke();

    ctx.save();
    ctx.rotate(-t * 0.7);
    ctx.beginPath();
    const triR = r * (kind === 'overseer' ? 0.52 : 0.36);
    for (let i = 0; i < 3; i++) {
      const a = (i * TAU) / 3 - Math.PI / 2;
      const px = Math.cos(a) * triR;
      const py = Math.sin(a) * triR;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = hexA(flash ? '#ffffff' : e.color, 0.55);
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();

    // Eye core(s)
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, r * (0.55 + charge * 0.35), charging ? '#ffd166' : col, 0.65);
    ctx.restore();
    if (kind === 'hive') {
      for (let i = -1; i <= 1; i++) {
        const ex = Math.cos(e.angle) * r * 0.16 - Math.sin(e.angle) * r * 0.2 * i;
        const ey = Math.sin(e.angle) * r * 0.16 + Math.cos(e.angle) * r * 0.2 * i;
        ctx.beginPath();
        ctx.arc(ex, ey, r * (i === 0 ? 0.13 : 0.09), 0, TAU);
        ctx.fillStyle = flash ? '#ffffff' : charging ? '#ffe9b0' : i === 0 ? '#ffd7dd' : '#b8ffb0';
        ctx.fill();
        ctx.strokeStyle = 'rgba(24,6,26,.85)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(Math.cos(e.angle) * r * 0.2, Math.sin(e.angle) * r * 0.2, r * 0.07, 0, TAU);
      ctx.fillStyle = e.enraged ? '#ff3d6e' : '#3a0a24';
      ctx.fill();
    } else {
      ctx.beginPath();
      ctx.arc(0, 0, r * (0.3 + charge * 0.08), 0, TAU);
      ctx.fillStyle = flash ? '#ffffff' : charging ? '#ffe9b0' : '#ffd7dd';
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      const lx = Math.cos(e.angle) * r * 0.1;
      const ly = Math.sin(e.angle) * r * 0.1;
      ctx.beginPath();
      ctx.arc(lx, ly, r * 0.13, 0, TAU);
      ctx.fillStyle = e.enraged ? '#ff335f' : kind === 'colossus' ? '#5a1a06' : '#4b0b1c';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(lx - r * 0.035, ly - r * 0.035, r * 0.04, 0, TAU);
      ctx.fillStyle = 'rgba(255,255,255,.82)';
      ctx.fill();
    }
    if (charging) {
      ctx.strokeStyle = hexA(accent, 0.75);
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.86, -Math.PI / 2, -Math.PI / 2 + TAU * charge);
      ctx.stroke();
    }
    if (hit) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = 'rgba(255,255,255,.62)';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.24, 0, TAU);
      ctx.stroke();
      ctx.restore();
    }
  }

  function drawDuelArena(t) {
    const d = game.duel;
    if (!d) return;
    const R = DUEL_RADIUS;
    ctx.save();
    ctx.translate(d.cx, d.cy);
    const g = ctx.createRadialGradient(0, 0, 30, 0, 0, R);
    g.addColorStop(0, 'rgba(22,44,90,.3)');
    g.addColorStop(0.65, 'rgba(10,20,46,.26)');
    g.addColorStop(1, 'rgba(4,8,18,.04)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.fill();

    ctx.save();
    ctx.rotate(t * 0.1);
    ctx.strokeStyle = 'rgba(110,160,255,.16)';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) {
      const a = (i * TAU) / 8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 74, Math.sin(a) * 74);
      ctx.lineTo(Math.cos(a) * (R - 34), Math.sin(a) * (R - 34));
      ctx.stroke();
    }
    ctx.strokeStyle = 'rgba(110,160,255,.12)';
    ctx.beginPath();
    ctx.arc(0, 0, R * 0.62, 0, TAU);
    ctx.stroke();
    ctx.restore();

    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = 'rgba(61,245,255,.16)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(0, 0, R, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([20, 12]);
    ctx.lineDashOffset = -t * 26;
    ctx.strokeStyle = 'rgba(255,77,109,.56)';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(0, 0, R - 5, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
  }

  function drawDuelOpponent(t) {
    const d = game.duel;
    const o = d && d.opponent;
    if (!o || o.dead) return;
    const dashGlow = o.dashTime > 0 ? 1 : 0;
    ctx.save();
    ctx.translate(o.x, o.y);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    drawGlow(0, 0, 76 + dashGlow * 30, '#ff6b84', 0.28 + dashGlow * 0.25);
    ctx.restore();

    ctx.rotate(o.angle);
    const pulse = 1 + Math.sin(t * 12) * 0.03 + (o.hitFlash > 0 ? 0.05 : 0);
    ctx.scale(pulse, pulse);

    // engine flame
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const flick = 0.7 + Math.sin(t * 34 + 1.4) * 0.2 + Math.min(1, o.speed / 340) * 0.18;
    const fl = 15 * flick + dashGlow * 20;
    const fg = ctx.createLinearGradient(-11, 0, -11 - fl, 0);
    fg.addColorStop(0, 'rgba(255,214,222,.95)');
    fg.addColorStop(0.45, 'rgba(255,107,132,.7)');
    fg.addColorStop(1, 'rgba(255,77,109,0)');
    ctx.fillStyle = fg;
    ctx.beginPath();
    ctx.moveTo(-11, -5.5);
    ctx.lineTo(-11 - fl, 0);
    ctx.lineTo(-11, 5.5);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // hull
    ctx.beginPath();
    ctx.moveTo(23, 0);
    ctx.lineTo(3, -9);
    ctx.lineTo(-11, -15);
    ctx.lineTo(-7, -4.5);
    ctx.lineTo(-11, 0);
    ctx.lineTo(-7, 4.5);
    ctx.lineTo(-11, 15);
    ctx.lineTo(3, 9);
    ctx.closePath();
    const hull = ctx.createLinearGradient(-12, -14, 22, 10);
    hull.addColorStop(0, '#3a0d1a');
    hull.addColorStop(0.55, '#6a1b32');
    hull.addColorStop(1, '#220a16');
    ctx.fillStyle = o.hitFlash > 0 ? '#fff2f4' : hull;
    ctx.fill();
    ctx.lineJoin = 'round';
    ctx.lineWidth = 2.4;
    ctx.strokeStyle = '#ff9db1';
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255,209,102,.95)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-3, -10); ctx.lineTo(5, -7.5);
    ctx.moveTo(-3, 10); ctx.lineTo(5, 7.5);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(20, 0); ctx.lineTo(2, 0);
    ctx.strokeStyle = 'rgba(255,225,232,.8)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(5.5, 0, 3.4, 0, TAU);
    ctx.fillStyle = '#ffe3e8';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(5.5, 0, 1.6, 0, TAU);
    ctx.fillStyle = '#ff4d6d';
    ctx.fill();
    if (o.hitFlash > 0) {
      ctx.strokeStyle = 'rgba(255,255,255,.7)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(0, 0, 27, 0, TAU);
      ctx.stroke();
    }
    ctx.restore();

    // pilot name above the rival ship
    ctx.save();
    ctx.translate(o.x, o.y - 34);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 9px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
    const label = o.name.toUpperCase();
    const w = ctx.measureText(label).width + 14;
    ctx.fillStyle = 'rgba(20,6,12,.68)';
    ctx.fillRect(-w / 2, -8, w, 15);
    ctx.fillStyle = '#ffd7de';
    ctx.fillText(label, 0, 0);
    ctx.restore();
  }

  function drawEnemies(t) {
    for (let i = 0; i < game.enemies.length; i++) {
      const e = game.enemies[i];
      if (!e.dead) drawEnemy(e, t);
    }
  }

  function drawBullets() {
    if (!game.bullets.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const b of game.bullets) {
      if (b.dead) continue;
      const sp = Math.hypot(b.vx, b.vy) || 1;
      const nx = b.vx / sp;
      const ny = b.vy / sp;
      const len = b.crit ? 38 : 32;
      drawGlow(b.x, b.y, b.crit ? 27 : 20, b.color, 0.9);
      ctx.strokeStyle = hexA(b.color, 0.85);
      ctx.lineWidth = b.crit ? 4.4 : 3.4;
      ctx.beginPath();
      ctx.moveTo(b.x - nx * len, b.y - ny * len);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.strokeStyle = hexA('#ffffff', 0.95);
      ctx.lineWidth = b.crit ? 2.2 : 1.6;
      ctx.beginPath();
      ctx.moveTo(b.x - nx * len * 0.55, b.y - ny * len * 0.55);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * 0.58, 0, TAU);
      ctx.fill();
      if (b.crit) {
        ctx.strokeStyle = 'rgba(255,255,255,.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.r + 2.5, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawEnemyBullets() {
    const arr = game.enemyBullets;
    if (!arr.length) return;
    const tm = performance.now() / 1000;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (const b of arr) {
      if (!b.dead && !(b.delay > 0)) {
        drawGlow(b.x, b.y, b.r * 3.6 + 6, b.color, 0.8);
        const ringR = b.r + 2.4 + Math.sin(tm * 6 + b.x * 0.04) * 0.7;
        ctx.strokeStyle = hexA(b.color, 0.38);
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(b.x, b.y, ringR, 0, TAU);
        ctx.stroke();
      }
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineCap = 'round';
    for (const b of arr) {
      if (b.dead || b.delay > 0) continue;
      ctx.strokeStyle = hexA(b.color, 0.35);
      ctx.lineWidth = b.r * 1.3;
      ctx.beginPath();
      ctx.moveTo(b.x - b.vx * 0.05, b.y - b.vy * 0.05);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r, 0, TAU);
      ctx.fillStyle = b.color;
      ctx.fill();
      ctx.strokeStyle = 'rgba(16,4,10,.7)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(b.x, b.y, b.r * 0.62, 0, TAU);
      ctx.strokeStyle = 'rgba(255,255,255,.42)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(b.x - b.r * 0.18, b.y - b.r * 0.18, b.r * 0.42, 0, TAU);
      ctx.fillStyle = '#fff6ec';
      ctx.fill();
    }
    ctx.restore();
  }

  function drawParticles() {
    if (!game.particles.length) return;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (const p of game.particles) {
      const k = clamp(p.life / p.maxLife, 0, 1);
      if (p.dot) {
        drawGlow(p.x, p.y, p.size * 3.4, p.color, k * 0.9);
        ctx.fillStyle = hexA('#ffffff', k * 0.75);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(0.4, p.size * 0.42), 0, TAU);
        ctx.fill();
      } else {
        ctx.strokeStyle = hexA(p.color, k);
        ctx.lineWidth = Math.max(0.4, p.size * (0.45 + k * 0.55));
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - p.vx * 0.028, p.y - p.vy * 0.028);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  function drawFloaters() {
    if (!game.floaters.length) return;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of game.floaters) {
      const k = clamp(f.life / f.maxLife, 0, 1);
      const alpha = k < 0.35 ? k / 0.35 : 1;
      ctx.globalAlpha = alpha;
      ctx.font = `700 ${f.size}px "JetBrains Mono", "Cascadia Mono", Consolas, monospace`;
      ctx.lineWidth = 3.4;
      ctx.strokeStyle = 'rgba(3,6,14,.8)';
      ctx.strokeText(f.text, f.x, f.y);
      ctx.fillStyle = f.color;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  function drawScreenFx(t) {
    if (game.state === 'result') return;
    if (game.state !== 'playing' && game.state !== 'paused' && game.state !== 'levelup' && game.state !== 'tree') return;
    const w = view.w;
    const h = view.h;
    const low = player.hp / player.maxHp;
    if (low <= 0.34 && !player.dead) {
      const pulse = 0.5 + 0.5 * Math.sin(t * 7);
      const cx = w / 2;
      const cy = h / 2;
      const g = ctx.createRadialGradient(cx, cy, Math.min(w, h) * 0.3, cx, cy, Math.max(w, h) * 0.72);
      g.addColorStop(0, 'rgba(255,30,70,0)');
      g.addColorStop(1, `rgba(255,30,70,${((0.14 + pulse * 0.12) * (1 - low / 0.34) + 0.08).toFixed(3)})`);
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
      // glitchy red tick marks in the corners
      ctx.strokeStyle = `rgba(255,90,120,${(0.35 + pulse * 0.35).toFixed(3)})`;
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const ex = i % 2 === 0 ? 0 : w;
        const ey = i < 2 ? 0 : h;
        const sx = i % 2 === 0 ? 1 : -1;
        const sy = i < 2 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(ex + sx * 72, ey + sy * 12);
        ctx.lineTo(ex + sx * 12, ey + sy * 12);
        ctx.lineTo(ex + sx * 12, ey + sy * 72);
        ctx.stroke();
      }
    }
    // Purge Warhead blast wash
    const pf = clamp(game.purgeFlash || 0, 0, 1);
    if (pf > 0) {
      const flash = Math.pow(pf, 1.6) * 0.62;
      ctx.fillStyle = `rgba(255,250,232,${flash.toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
      const pg = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.12, w / 2, h / 2, Math.max(w, h) * 0.78);
      pg.addColorStop(0, `rgba(255,210,63,${(pf * 0.1).toFixed(3)})`);
      pg.addColorStop(0.55, `rgba(255,43,214,${(pf * 0.18).toFixed(3)})`);
      pg.addColorStop(1, `rgba(61,245,255,${(pf * 0.12).toFixed(3)})`);
      ctx.fillStyle = pg;
      ctx.fillRect(0, 0, w, h);
      // chromatic glitch slices
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 7; i++) {
        const y = mod(i * 137.3 + t * 420 * (i % 2 ? 1 : -1), h);
        const bh = 2 + (i % 3) * 2.5;
        const col = i % 3 === 0 ? '61,245,255' : i % 3 === 1 ? '255,43,214' : '255,210,63';
        ctx.fillStyle = `rgba(${col},${((pf * 0.35) * (0.5 + 0.5 * Math.sin(t * 30 + i))).toFixed(3)})`;
        ctx.fillRect(0, y, w, bh);
      }
      ctx.restore();
    }
    if (game.damageFlash > 0) {
      ctx.fillStyle = `rgba(255,40,80,${Math.min(0.12, game.damageFlash * 0.12).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
    if (game.healFlash > 0) {
      ctx.fillStyle = `rgba(110,255,160,${Math.min(0.15, game.healFlash * 0.08).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  function drawCrosshair(t) {
    const x = mouse.x;
    const y = mouse.y;
    const pulse = game.crosshairPulse;
    const r = 11 + pulse * 5;
    ctx.save();
    ctx.translate(x, y);
    ctx.strokeStyle = 'rgba(175,248,255,.94)';
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4 + Math.PI / 4;
      ctx.beginPath();
      ctx.arc(0, 0, r, a - 0.3, a + 0.3);
      ctx.stroke();
    }
    ctx.rotate(t * 0.5);
    for (let i = 0; i < 4; i++) {
      const a = (i * TAU) / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * (r + 4 + pulse * 3), Math.sin(a) * (r + 4 + pulse * 3));
      ctx.lineTo(Math.cos(a) * (r + 9 + pulse * 3), Math.sin(a) * (r + 9 + pulse * 3));
      ctx.stroke();
    }
    ctx.rotate(-t * 0.5);
    ctx.fillStyle = 'rgba(255,255,255,.96)';
    ctx.beginPath();
    ctx.arc(0, 0, 1.6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function render(t) {
    ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
    drawBackground(t);

    const coopPaused = game.mode === 'coop' && game.state === 'paused';
    const sh = game.state === 'playing' || game.state === 'gameover' || coopPaused ? game.shake : 0;
    const shx = sh > 0.05 ? (Math.random() * 2 - 1) * sh : 0;
    const shy = sh > 0.05 ? (Math.random() * 2 - 1) * sh : 0;

    ctx.save();
    ctx.scale(view.zoom || 1, view.zoom || 1);
    ctx.translate(-camera.x + shx, -camera.y + shy);
    drawArena(t);
    drawDust(t);
    if (game.state === 'menu' || game.state === 'squad') {
      drawMenuAmbient(t);
    } else if (game.mode === 'ranked') {
      drawDuelArena(t);
      drawShockwaves();
      drawGhosts();
      drawDuelOpponent(t);
      drawPlayer(t);
      drawBullets();
      drawEnemyBullets();
      drawParticles();
      drawFloaters();
    } else {
      drawPickups(t);
      drawSpawnMarkers(t);
      drawShockwaves();
      drawGhosts();
      drawEnemies(t);
      if (game.mode === 'coop') drawCoopTeammates(t);
      drawPlayer(t);
      drawBullets();
      drawEnemyBullets();
      drawParticles();
      drawFloaters();
    }
    ctx.restore();

    // Planet weather lives in screen space so embers, snow, spores and data rain pass in front of the arena.
    if (game.mode === 'planet' && game.state !== 'result' && game.state !== 'menu') {
      const pinfo = planetById(game.planet);
      if (pinfo && pinfo.env) drawPlanetWeather(t, pinfo.env);
    }
    drawScreenFx(t);
    const mouseVisible = mouse.down || (mouse.recentAt > 0 && performance.now() - mouse.recentAt < 2200);
    if (game.state === 'playing' && game.mode !== 'ranked' && mouse.inside && !mouse.overUI && (inputMode !== 'touch' || mouseVisible)) drawCrosshair(t);
  }

  /* ───────────────────────────── Co-op adventure client ───────────────────────────── */

  function createCoopState() {
    return {
      active: false, room: null, selfId: null, selfSlot: 0,
      snaps: [], currSnap: null, displayPlayers: [], camAnchor: null,
      inputAcc: 0, dashQueued: false, novaQueued: false, wardQueued: false, nukeQueued: false,
      novaLock: 0, wardLock: 0, nukeLock: 0, justNukedUntil: 0,
      lastAim: -Math.PI / 2, controls: null,
      levelUpOpen: false, levelUpChoices: [], levelUpBusy: false, pendingLevelUp: null,
      lastSelfBulletId: 0, pendingShots: 0, ghostAcc: 0,
      enemyHp: new Map(), hitFlashes: {}, resultShown: false, latest: null,
    };
  }

  function initCoopNet() {
    const Net = window.NeonNet;
    if (!Net || coopNetBound) return;
    coopNetBound = true;
    Net.onRoom((room) => onCoopRoomUpdate(room));
    Net.onSnapshot((snap) => onCoopSnapshot(snap));
    Net.onGameEvent((msg) => onCoopGameEvent(msg));
    Net.onDisconnect(() => onCoopDisconnect());
  }

  window.__neonCoopBridge = {
    openHub: openSquadHub,
    closeHub: closeSquadHub,
    openAccount: (ret) => openAccountModal(ret || 'squad'),
    toast: (kicker, title, detail, accent, duration) => showToast(kicker, title, detail, accent, duration),
    frame: () => settings.frame,
  };

  function openSquadHub() {
    Sound.resume();
    coop = createCoopState();
    newRun('endless');
    setBodyMode('menu');
    setState('squad');
    showScreen('coop');
    if (ui.screenCoop) ui.screenCoop.scrollTop = 0;
    if (ui.coopRoster) ui.coopRoster.hidden = true;
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    if (window.NeonNet && window.NeonNet.openHub) window.NeonNet.openHub();
    lastFrame = performance.now();
  }

  function closeSquadHub() {
    if (game.state !== 'squad') return;
    Sound.play('ui');
    if (window.NeonNet && window.NeonNet.leaveRoom) {
      try {
        const p = window.NeonNet.leaveRoom();
        if (p && p.catch) p.catch(() => {});
      } catch (err) { /* ignore */ }
    }
    goMenu();
  }

  function enterCoopAdventure(room) {
    const Net = window.NeonNet;
    const self = Net && Net.getSelf ? Net.getSelf() : null;
    const selfId = self ? self.id : (Net && Net.getState ? (Net.getState().self && Net.getState().self.id) : null);
    if (!selfId) return;
    Sound.init();
    Sound.resume();
    hideCoopLevelUpUi();
    coop = createCoopState();
    coop.active = true;
    coop.room = room;
    coop.selfId = selfId;
    newRun('coop');
    game.mode = 'coop';
    setBodyMode('coop');
    setState('playing');
    showScreen(null);
    mouse.down = false;
    mouse.overUI = false;
    mouse.inside = true;
    input.keys.clear();
    resetAllSticks();
    focusGameInput();
    Sound.play('start');
    lastFrame = performance.now();
  }

  function leaveCoopToHub(noticeMessage) {
    hideCoopLevelUpUi();
    const Net = window.NeonNet;
    if (Net && Net.leaveRoom) {
      const p = Net.leaveRoom();
      if (p && p.catch) p.catch(() => {});
    }
    openSquadHub();
    if (noticeMessage) showToast('ROOM LINK', 'Left the co-op room', noticeMessage, '#ff4d6d', 3600);
  }

  function onCoopRoomUpdate(room) {
    const Net = window.NeonNet;
    const self = Net && Net.getSelf ? Net.getSelf() : null;
    if (!self) return;
    if (room && room.state === 'playing' && Array.isArray(room.members) && room.members.some((m) => m.id === self.id)) {
      if (coop.active && game.mode === 'coop' && ['playing', 'paused', 'options', 'result'].includes(game.state)) {
        coop.room = room;
      } else {
        enterCoopAdventure(room);
      }
      return;
    }
    if (coop.active && game.mode === 'coop') {
      if (!room) {
        if (game.state === 'playing' || game.state === 'paused' || game.state === 'options') {
          hideCoopLevelUpUi();
          if (ui.coopRoster) ui.coopRoster.hidden = true;
          openSquadHub();
          showToast('ROOM LINK', 'Room closed', 'You are no longer in that room.', '#ff4d6d', 3400);
        }
      } else {
        coop.room = room;
      }
    }
  }

  function onCoopDisconnect() {
    if (game.mode !== 'coop') return;
    if (game.state === 'playing' || game.state === 'paused' || game.state === 'options') {
      hideCoopLevelUpUi();
      if (ui.coopRoster) ui.coopRoster.hidden = true;
      openSquadHub();
      showToast('CONNECTION LOST', 'Room connection dropped', 'Create a new room or join with a code to play again.', '#ff4d6d', 4200);
    }
  }

  function findCoopEntity(list, id) {
    if (!list) return null;
    for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }

  function lerpAngle(a, b, t) {
    let d = b - a;
    while (d > Math.PI) d -= TAU;
    while (d < -Math.PI) d += TAU;
    return a + d * t;
  }

  function onCoopSnapshot(snap) {
    if (!coop.active || game.mode !== 'coop' || !snap) return;
    if (coop.room && coop.room.code && snap.r && snap.r !== coop.room.code) return;
    const prev = coop.currSnap;
    if (prev && snap.tick <= prev.tick) return;
    const now = performance.now();
    const first = !prev;
    coop.currSnap = snap;
    coop.latest = snap;
    coop.snaps.push({ snap, at: now });
    while (coop.snaps.length > 14) coop.snaps.shift();
    while (coop.snaps.length > 2 && coop.snaps[0].at < now - 650) coop.snaps.shift();

    // Hit flashes when an enemy or boss loses health between snapshots.
    const prevHp = coop.enemyHp;
    const nextHp = new Map();
    let anyHit = false;
    const considerHit = (id, hp) => {
      nextHp.set(id, hp);
      const before = prevHp.get(id);
      if (before !== undefined && hp < before - 0.05) {
        coop.hitFlashes[id] = now + 95;
        anyHit = true;
      }
    };
    for (const e of snap.enemies || []) considerHit(e.id, e.hp);
    if (snap.boss) considerHit(snap.boss.id, snap.boss.hp);
    coop.enemyHp = nextHp;
    for (const k in coop.hitFlashes) {
      if (coop.hitFlashes[k] < now - 1000) delete coop.hitFlashes[k];
    }
    if (!first && anyHit) Sound.play('hit');

    // Detect fresh self shots (one shoot SFX / muzzle flash per snapshot with a new bullet).
    let maxSelfBullet = coop.lastSelfBulletId;
    let newSelfShot = false;
    for (const b of snap.bullets || []) {
      if (b.o === coop.selfId && b.id > coop.lastSelfBulletId) {
        if (b.id > maxSelfBullet) maxSelfBullet = b.id;
        newSelfShot = true;
      }
    }
    if (first) {
      coop.lastSelfBulletId = maxSelfBullet;
      if (!(snap.events || []).some((e) => e.k === 'wave')) {
        showBanner({
          kicker: '// SQUAD LINK ESTABLISHED',
          title: 'CO-OP ADVENTURE',
          sub: `WAVE ${pad(Math.max(1, snap.wave))} · ${snap.players.length} PILOT${snap.players.length === 1 ? '' : 'S'} · HOLD THE LINE TOGETHER`,
          accent: '#8cff6b', duration: 2200,
        });
      }
    } else {
      if (newSelfShot) {
        coop.lastSelfBulletId = maxSelfBullet;
        coop.pendingShots = Math.min(3, coop.pendingShots + 1);
      }
    }

    const evs = snap.events || [];
    for (const ev of evs) processCoopEvent(ev);
  }

  function coopPlayerName(id) {
    const p = coop.latest && coop.latest.players ? coop.latest.players.find((q) => q.id === id) : null;
    return p ? p.name : 'PILOT';
  }

  function processCoopEvent(ev) {
    if (!ev || typeof ev !== 'object') return;
    switch (ev.k) {
      case 'dash': {
        addShockwave(ev.x, ev.y, 52, 0.3, COOP_SLOT_COLORS[0], 2.5);
        emit(ev.x, ev.y, 14, '#3df5ff', { speed: [80, 340], life: [0.18, 0.4], size: [1.2, 2.6], drag: 3.2, dotChance: 0.22 });
        if (ev.id === coop.selfId) Sound.play('dash');
        break;
      }
      case 'nova': {
        novaVisual(ev.x, ev.y, Math.max(90, ev.r || NOVA_RADIUS), ev.c || '#3df5ff');
        addShockwave(ev.x, ev.y, Math.max(90, (ev.r || NOVA_RADIUS) * 1.32), 0.62, '#ff45d8', 5);
        if (ev.id !== coop.selfId) addFloater(ev.x, ev.y - 36, `${coopPlayerName(ev.id)} · NOVA`, '#ff9ae8', 13, { life: 0.8, vy: -42 });
        break;
      }
      case 'novaClear': {
        emit(ev.x, ev.y, 12, '#ff45d8', { speed: [120, 480], life: [0.2, 0.45], size: [1.2, 2.4], drag: 3.8, dotChance: 0.35 });
        break;
      }
      case 'ward': {
        wardVisual(ev.x, ev.y);
        if (ev.id !== coop.selfId) addFloater(ev.x, ev.y - 36, `${coopPlayerName(ev.id)} · AEGIS`, '#b6ff5c', 13, { life: 0.9, vy: -42 });
        break;
      }
      case 'block': {
        if (ev.id === coop.selfId) {
          Sound.play('block');
          addShockwave(ev.x, ev.y, 44, 0.24, '#b6ff5c', 2.4);
          emit(ev.x, ev.y, 7, '#b6ff5c', { speed: [80, 280], life: [0.12, 0.3], size: [1, 2.2], drag: 4.5, dotChance: 0.3 });
        }
        break;
      }
      case 'nuke': {
        coop.justNukedUntil = performance.now() + 1900;
        purgeVisual(ev.x, ev.y);
        showBanner({
          kicker: '// PURGE PROTOCOL // WARHEAD DETONATED',
          title: 'TOTAL PURGE',
          sub: `WARHEAD CLEARED THE ZONE · ALL HOSTILES VAPORIZED · JUMPING TO NEXT WAVE`,
          accent: '#ffd23f', variant: 'danger', duration: 1750,
        });
        break;
      }
      case 'spawn': {
        const boss = !!ev.boss;
        emit(ev.x, ev.y, boss ? 34 : 9, ev.c || '#ff4d6d', {
          speed: [40, boss ? 480 : 220], life: [0.2, 0.55], size: [1.1, 2.6], dotChance: 0.25,
        });
        addShockwave(ev.x, ev.y, boss ? Math.max(190, ev.r * 2.6) : Math.max(20, ev.r * 4.2), 0.45, ev.c || '#ff4d6d', boss ? 4 : 2.4);
        if (boss) addShake(8);
        break;
      }
      case 'bossShoot':
        addShake(ev.kind === 'slam' ? 5.5 : 3.2);
        Sound.play('bossShoot');
        break;
      case 'bossPhase': {
        addShockwave(ev.x, ev.y, Math.max(220, ev.r * 4.2), 0.55, '#ffd166', 5);
        addShake(10);
        Sound.play('bossPhase');
        game.floaters = game.floaters.filter((f) => f.text !== 'PHASE II' && f.text !== 'ENRAGED');
        addFloater(ev.x, ev.y - ev.r - 34, ev.phase === 2 ? 'PHASE II' : 'ENRAGED', '#ffd166', 22, { life: 1.05, vy: -34 });
        emit(ev.x, ev.y, 32, '#ffd166', { speed: [120, 560], life: [0.3, 0.75], size: [1.4, 3.2], dotChance: 0.25 });
        break;
      }
      case 'kill': {
        const big = ev.r >= 30 || ev.boss;
        explodeVisual(ev.x, ev.y, ev.c || '#ff4d6d', ev.r || 16, ev.boss ? 96 : big ? 28 : 15, ev.boss ? 16 : big ? 6.5 : 3.2);
        if (ev.boss) {
          addShockwave(ev.x, ev.y, Math.max(520, (ev.r || 86) * 5.2), 0.95, '#ffffff', 7);
          addShockwave(ev.x, ev.y, Math.max(360, (ev.r || 86) * 3.6), 0.72, '#ffd166', 5);
          game.shake = Math.min(22, Math.max(game.shake, 20));
          Sound.play('bossDie');
          if (performance.now() >= (coop.justNukedUntil || 0)) {
            showBanner({
              kicker: '// GIANT NEUTRALIZED', title: 'BOSS DOWN',
              sub: `+${ev.s || 0} TEAM SCORE · CLEAN UP THE REMNANTS, SQUAD`,
              accent: '#ffd166', variant: 'clear', duration: 1900,
            });
          }
        } else if (big) {
          Sound.play('bigKill');
          addFloater(ev.x, ev.y - (ev.r || 20) - 12, `+${ev.s || 0}`, '#ffd166', 16, { life: 0.9, vy: -44 });
        } else {
          Sound.play('kill');
        }
        break;
      }
      case 'hurt': {
        emit(ev.x, ev.y, ev.id === coop.selfId ? 14 : 6, '#ff4d6d', {
          speed: [70, 320], life: [0.2, 0.48], size: [1.2, 2.8], dotChance: 0.25,
        });
        if (ev.id === coop.selfId) {
          game.damageFlash = 1;
          addShake(8 + Math.min(6, (ev.amt || 0) * 0.2));
          Sound.play('hurt');
          addFloater(ev.x, ev.y - 28, `-${ev.amt || 1}`, '#ff6b84', 16, { life: 0.8, vy: -56, vx: rand(-6, 6) });
        }
        break;
      }
      case 'heal': {
        if (ev.id === coop.selfId) {
          game.healFlash = 0.85;
          Sound.play('heal');
          addFloater(player.x, player.y - 26, `+${ev.amount || 0} HP`, '#8cff6b', 16, { life: 0.85, vy: -58 });
          emit(player.x, player.y, 14, '#8cff6b', { speed: [60, 260], life: [0.25, 0.5], size: [1.2, 2.4], dotChance: 0.4 });
        }
        break;
      }
      case 'down': {
        addShockwave(ev.x, ev.y, 130, 0.6, '#ff4d6d', 4);
        explodeVisual(ev.x, ev.y, '#ff4d6d', 20, 30, 8);
        if (ev.id === coop.selfId) {
          Sound.play('gameover');
          addFloater(ev.x, ev.y - 34, 'SYSTEM DOWN · REBOOTING', '#ff9aac', 17, { life: 1.4, vy: -36 });
        } else {
          Sound.play('bigKill');
          addFloater(ev.x, ev.y - 34, `${coopPlayerName(ev.id)} DOWN`, '#ff9aac', 16, { life: 1.2, vy: -38 });
        }
        break;
      }
      case 'revive': {
        addShockwave(ev.x, ev.y, 110, 0.5, '#3df5ff', 3.5);
        emit(ev.x, ev.y, 18, '#3df5ff', { speed: [70, 300], life: [0.25, 0.55], size: [1.2, 2.6], dotChance: 0.3 });
        Sound.play('heal');
        if (ev.id === coop.selfId) addFloater(ev.x, ev.y - 32, 'REBOOTED', '#8cff6b', 18, { life: 1.05, vy: -44 });
        else addFloater(ev.x, ev.y - 32, `${coopPlayerName(ev.id)} REBOOTED`, '#8cff8b', 13, { life: 0.95, vy: -40 });
        break;
      }
      case 'wave': {
        const bossDef = ev.boss ? (ENEMY_TYPES[ev.bossType] || ENEMY_TYPES.boss) : null;
        if (bossDef) {
          showBanner({
            kicker: `// WARNING · ${bossDef.bossTitle || 'MASSIVE SIGNATURE'}`,
            title: `${bossDef.name.replace(/^THE /, '')} INBOUND`,
            sub: `CO-OP WAVE ${pad(ev.n)} · GIANT BOSS · FIGHT AS A SQUAD`,
            accent: bossDef.color, variant: 'danger', duration: 2600,
          });
          Sound.play('boss');
        } else {
          showBanner({
            kicker: '// SQUAD LINK · HOSTILE SIGNAL',
            title: `WAVE ${pad(ev.n)}`,
            sub: ev.n === 1 ? 'STAY TOGETHER · SHARED XP · DOWNED PILOTS REBOOT IN 6s' : pick(WAVE_FLAVOR),
            accent: '#3df5ff', duration: 2200,
          });
          Sound.play('wave');
        }
        break;
      }
      case 'clear': {
        if (performance.now() >= (coop.justNukedUntil || 0)) {
          showBanner({
            kicker: '// SQUAD CLEARED THE ZONE',
            title: `WAVE ${pad(ev.n)} CLEAR`,
            sub: `+${ev.bonus} TEAM SCORE · DOWNED PILOTS REBOOTED`,
            accent: '#8cff6b', variant: 'clear', duration: 1800,
          });
          Sound.play('waveClear');
        }
        break;
      }
      case 'join': {
        if (ev.id !== coop.selfId) {
          showToast('SQUAD LINK', `${ev.name} joined the adventure`, ev.level > 1 ? `Catch-up link applied · Level ${ev.level}` : 'Reinforcements inbound.', '#8cff6b', 2800);
        }
        break;
      }
      case 'leave': {
        showToast('SQUAD UPDATE', `${ev.name} left the adventure`, 'The squad fights on.', '#9db6e2', 2600);
        break;
      }
      default:
        break;
    }
  }

  function buildCoopBossView(latest, A, B, alpha, now) {
    const b = latest.boss;
    if (!b) return null;
    const def = ENEMY_TYPES[b.type] || ENEMY_TYPES.boss;
    const pa = (A.boss && A.boss.id === b.id) ? A.boss : b;
    const pb = (B.boss && B.boss.id === b.id) ? B.boss : b;
    return {
      id: b.id, type: b.type, boss: true, elite: false,
      x: lerp(pa.x, pb.x, alpha), y: lerp(pa.y, pb.y, alpha),
      angle: lerpAngle(pa.angle || 0, pb.angle || 0, alpha),
      r: b.r, hp: b.hp, maxHp: b.maxHp, color: def.color, age: b.age || 0, spawnAge: 1.4,
      hitFlash: (coop.hitFlashes[b.id] || 0) > now ? 0.09 : 0,
      windup: b.windup || 0, windupKind: b.windupKind || null, windupMax: b.windupMax || 0.6,
      phase: b.phase || 1, enraged: !!b.enraged, tier: b.tier || 1,
      bossKind: def.bossKind || 'overseer', bossName: def.name, bossTitle: def.bossTitle || 'THREAT OMEGA',
      attackKinds: def.attackKinds || ['radial', 'fan'], wobble: 0, windupMaxBase: 0.6,
    };
  }

  function updateCoopVisuals(now, neutral) {
    if (!coop.snaps.length) return;
    const buf = coop.snaps;
    const latestEntry = buf[buf.length - 1];
    const latest = latestEntry.snap;
    const renderTime = now - COOP_INTERP_DELAY;

    let ia = 0;
    let ib = 0;
    let alpha = 1;
    let baseIdx = 0;
    if (buf.length === 1) {
      ia = ib = baseIdx = 0;
      alpha = 1;
    } else if (renderTime <= buf[0].at) {
      ia = 0; ib = 1; baseIdx = 0; alpha = 0;
    } else if (renderTime >= latestEntry.at) {
      ia = buf.length - 2; ib = buf.length - 1; baseIdx = ib; alpha = 1;
    } else {
      for (let i = 0; i < buf.length - 1; i++) {
        if (renderTime >= buf[i].at && renderTime <= buf[i + 1].at) {
          ia = i; ib = i + 1; baseIdx = i;
          alpha = clamp((renderTime - buf[i].at) / Math.max(1, buf[i + 1].at - buf[i].at), 0, 1);
          break;
        }
      }
    }
    const A = buf[ia].snap;
    const B = buf[ib].snap;
    const extrapSec = clamp((renderTime - buf[baseIdx].at) / 1000, 0, 0.12);
    const baseSnap = buf[baseIdx].snap;

    // Self pilot
    const selfNow = findCoopEntity(latest.players, coop.selfId);
    if (selfNow) {
      coop.selfSlot = selfNow.slot || 0;
      const pa = findCoopEntity(A.players, coop.selfId) || findCoopEntity(B.players, coop.selfId) || selfNow;
      const pb = findCoopEntity(B.players, coop.selfId) || findCoopEntity(A.players, coop.selfId) || selfNow;
      player.x = lerp(pa.x, pb.x, alpha);
      player.y = lerp(pa.y, pb.y, alpha);
      const snapAngle = lerpAngle(pa.angle, pb.angle, alpha);
      player.angle = selfNow.dead ? snapAngle : coop.lastAim;
      player.vx = selfNow.vx;
      player.vy = selfNow.vy;
      player.hp = selfNow.hp;
      player.maxHp = selfNow.maxHp;
      player.level = selfNow.level;
      player.xp = selfNow.xp;
      player.xpNeed = selfNow.xpNeed;
      player.dead = selfNow.dead;
      player.downTimer = selfNow.downTimer;
      player.dashTimer = selfNow.dashTimer;
      player.dashCd = selfNow.dashCd;
      player.dashTime = selfNow.dashTime;
      player.invuln = selfNow.invuln;
      player.kills = selfNow.kills || 0;
      player.novaTimer = selfNow.novaTimer || 0;
      player.novaCd = selfNow.novaCd || NOVA_CD;
      player.wardTimer = selfNow.wardTimer || 0;
      player.wardCd = selfNow.wardCd || WARD_CD;
      player.wardTime = selfNow.wardTime || 0;
      player.wardDuration = selfNow.wardDuration || WARD_TIME;
      player.regen = selfNow.regen || 0;
      player.nukeGain = selfNow.nukeGain || 1;
      player.up = Object.assign({}, selfNow.up || {});
      if (now < (coop.novaLock || 0)) player.novaTimer = Math.max(player.novaTimer, 0.1);
      if (now < (coop.wardLock || 0)) player.wardTimer = Math.max(player.wardTimer, 0.1);
      player.overdrive = 0;
      player.recoil = Math.max(0, (player.recoil || 0) - 20 * 0.016);
    }

    // Squad display list
    const players = [];
    for (const p of latest.players) {
      const pa = findCoopEntity(A.players, p.id) || findCoopEntity(B.players, p.id) || p;
      const pb = findCoopEntity(B.players, p.id) || findCoopEntity(A.players, p.id) || p;
      players.push({
        id: p.id, name: p.name, slot: p.slot, frame: p.frame,
        x: lerp(pa.x, pb.x, alpha), y: lerp(pa.y, pb.y, alpha),
        angle: p.dead ? pb.angle : lerpAngle(pa.angle, pb.angle, alpha),
        vx: p.vx, vy: p.vy, hp: p.hp, maxHp: p.maxHp, level: p.level, xp: p.xp, xpNeed: p.xpNeed,
        dead: p.dead, downTimer: p.downTimer, dashTimer: p.dashTimer, dashCd: p.dashCd, dashTime: p.dashTime,
        invuln: p.invuln, kills: p.kills || 0,
        novaTimer: p.novaTimer || 0, novaCd: p.novaCd || NOVA_CD,
        wardTimer: p.wardTimer || 0, wardCd: p.wardCd || WARD_CD, wardTime: p.wardTime || 0, wardDuration: p.wardDuration || WARD_TIME,
        up: p.up || {},
      });
    }
    players.sort((a, b) => a.slot - b.slot);
    coop.displayPlayers = players;
    game.coopPlayers = players;
    const anyAlive = players.find((p) => !p.dead);
    coop.camAnchor = anyAlive ? { x: anyAlive.x, y: anyAlive.y, angle: anyAlive.angle } : null;

    // Enemies (interpolated)
    const enemies = [];
    for (const e of latest.enemies || []) {
      const pa = findCoopEntity(A.enemies, e.id) || findCoopEntity(B.enemies, e.id) || e;
      const pb = findCoopEntity(B.enemies, e.id) || findCoopEntity(A.enemies, e.id) || e;
      const def = ENEMY_TYPES[e.type] || ENEMY_TYPES.grunt;
      enemies.push({
        id: e.id, type: e.type, boss: false, elite: !!e.elite,
        x: lerp(pa.x, pb.x, alpha), y: lerp(pa.y, pb.y, alpha),
        angle: lerpAngle(pa.angle, pb.angle, alpha),
        r: e.r, hp: e.hp, maxHp: e.maxHp, color: def.color, age: e.age || 0, spawnAge: 1.3,
        hitFlash: (coop.hitFlashes[e.id] || 0) > now ? 0.09 : 0,
        windup: e.windup || 0, windupMax: e.windupMax || 0.44,
        wobble: (e.id % 17) * 0.7, strafeDir: 1, dead: false,
      });
    }
    const bossView = buildCoopBossView(latest, A, B, alpha, now);
    if (bossView) enemies.push(bossView);
    game.enemies = enemies;
    game.boss = bossView;

    // Spawn markers + heal pickups from the freshest snapshot
    game.spawnMarkers = (latest.markers || []).map((m) => ({
      x: m.x, y: m.y, type: m.type, elite: !!m.elite, timer: m.timer, duration: m.duration,
    }));
    game.pickups = (latest.pickups || []).map((p) => ({
      kind: 'heal', x: p.x, y: p.y, vx: 0, vy: 0, value: 0, age: 0, seed: (p.id % 13) * 0.5, r: 11, dead: false,
    }));

    // Bullets + enemy bullets (extrapolated from the base snapshot using velocity)
    game.bullets = (baseSnap.bullets || []).map((b) => ({
      x: b.x + b.vx * extrapSec, y: b.y + b.vy * extrapSec, vx: b.vx, vy: b.vy,
      crit: !!b.crit, color: b.color || '#4df5ff', r: b.crit ? 4.8 : 4.1, dead: false,
    }));
    game.enemyBullets = (baseSnap.ebullets || []).map((b) => ({
      x: b.x + b.vx * extrapSec, y: b.y + b.vy * extrapSec, vx: b.vx, vy: b.vy,
      r: b.r || 6, color: b.color || '#ff4d6d', dead: false,
    }));

    game.wave = latest.wave;
    game.waveActive = latest.waveActive;
    game.intermission = latest.intermission;
    game.score = latest.score;
    game.kills = latest.kills;
    game.elapsed = latest.elapsed;
    game.combo = latest.combo;
    game.comboTimer = latest.comboTimer;
    game.purgeCharge = latest.purgeCharge || 0;
    game.purgeGoal = latest.purgeGoal || PURGE_GOAL;
  }

  function readCoopControls(neutral) {
    let mx = 0;
    let my = 0;
    let fire = false;
    let aim = coop.lastAim;
    if (!neutral) {
      const k = input.keys;
      let ix = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0) + (touch.moveX || 0);
      let iy = (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0) - (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) + (touch.moveY || 0);
      const il = Math.hypot(ix, iy);
      if (il > 1) { ix /= il; iy /= il; }
      mx = ix;
      my = iy;
      const touchAiming = touch.aiming && Math.hypot(touch.aimX, touch.aimY) > 0.15;
      const nowMs = performance.now();
      const mouseDriven = mouse.down || (mouse.recentAt > 0 && nowMs - mouse.recentAt < 2200);
      if (touchAiming) {
        aim = Math.atan2(touch.aimY, touch.aimX);
        fire = true;
      } else if (inputMode === 'touch' && !mouseDriven) {
        fire = false;
      } else {
        const z = view.zoom || 1;
        const mwx = camera.x + mouse.x / z;
        const mwy = camera.y + mouse.y / z;
        aim = Math.atan2(mwy - player.y, mwx - player.x);
        fire = mouse.down;
      }
      coop.lastAim = aim;
    }
    return { mx, my, aim: coop.lastAim, fire: !!fire, dash: false };
  }

  function onSelfShotVisual() {
    player.recoil = Math.min(5.5, (player.recoil || 0) + 1.9);
    game.crosshairPulse = Math.min(1, game.crosshairPulse + 0.45);
    const mx = player.x + Math.cos(player.angle) * (player.radius + 19);
    const my = player.y + Math.sin(player.angle) * (player.radius + 19);
    emit(mx, my, 5, '#bffcff', { angle: player.angle, spread: 0.55, speed: [140, 420], life: [0.08, 0.2], size: [1, 2.3], drag: 6, dotChance: 0.25 });
    Sound.play('shoot');
  }

  function updateCoop(dt, paused = false) {
    if (!coop.active) return;
    const now = performance.now();
    const neutral = paused || coop.levelUpOpen;
    const controls = readCoopControls(neutral);
    coop.controls = controls;
    updateCoopVisuals(now, neutral);

    game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
    game.damageFlash = Math.max(0, game.damageFlash - dt * 2.8);
    game.healFlash = Math.max(0, game.healFlash - dt * 2.2);
    game.purgeFlash = Math.max(0, (game.purgeFlash || 0) - dt * 0.9);
    game.crosshairPulse = Math.max(0, game.crosshairPulse - dt * 5.5);
    player.recoil *= Math.exp(-11 * dt);
    updateEffects(dt);

    if (!neutral) {
      let guard = 0;
      while (coop.pendingShots > 0 && guard < 3) {
        guard++;
        coop.pendingShots -= 1;
        onSelfShotVisual();
      }
    } else {
      coop.pendingShots = 0;
    }

    // Dash ghosts + trail while the server-side dash is active.
    if (!neutral && !player.dead && player.dashTime > 0) {
      player.ghostAcc = (player.ghostAcc || 0) + dt;
      if (player.ghostAcc >= 0.018) {
        player.ghostAcc = 0;
        game.ghosts.push({ x: player.x, y: player.y, angle: player.angle, life: 0.24, maxLife: 0.24 });
      }
      if (Math.random() < dt * 80) {
        const back = player.angle + Math.PI;
        addParticle({
          x: player.x + Math.cos(back) * 12 + rand(-6, 6), y: player.y + Math.sin(back) * 12 + rand(-6, 6),
          vx: -player.vx * 0.2 + rand(-50, 50), vy: -player.vy * 0.2 + rand(-50, 50),
          life: 0.26, maxLife: 0.26, size: rand(1, 2.4), color: Math.random() < 0.35 ? '#5d8cff' : '#3df5ff', drag: 4, dot: Math.random() < 0.3,
        });
      }
    }

    // 30 Hz input stream to the authoritative server.
    coop.inputAcc += dt;
    if (coop.inputAcc >= COOP_INPUT_INTERVAL) {
      coop.inputAcc = 0;
      const Net = window.NeonNet;
      if (Net && Net.sendInput) {
        let dash = false;
        let nova = false;
        let ward = false;
        let nuke = false;
        if (coop.dashQueued) {
          if (!neutral && !player.dead) dash = true;
          coop.dashQueued = false;
        }
        if (coop.novaQueued) {
          if (!neutral && !player.dead) nova = true;
          coop.novaQueued = false;
        }
        if (coop.wardQueued) {
          if (!neutral && !player.dead) ward = true;
          coop.wardQueued = false;
        }
        if (coop.nukeQueued) {
          if (!neutral && !player.dead) nuke = true;
          coop.nukeQueued = false;
        }
        Net.sendInput({ mx: controls.mx, my: controls.my, aim: controls.aim, fire: controls.fire, dash, nova, ward, nuke });
      }
    }

    // Camera follows the pilot, or an alive teammate while rebooting. Boss framing still applies.
    const anchor = player.dead && coop.camAnchor ? coop.camAnchor : player;
    const ct = cameraTargetFor(anchor);
    const ck = 1 - Math.exp(-6.8 * dt);
    camera.x += (ct.x - camera.x) * ck;
    camera.y += (ct.y - camera.y) * ck;
  }

  function drawCoopTeammates(t) {
    if (game.mode !== 'coop' || !coop.displayPlayers) return;
    for (const p of coop.displayPlayers) {
      if (p.id === coop.selfId) continue;
      const col = COOP_SLOT_COLORS[p.slot % COOP_SLOT_COLORS.length] || '#3df5ff';
      if (p.dead) {
        drawCoopDownBeacon(p.x, p.y, p.downTimer || 0, col, p.name, p.slot);
        continue;
      }
      const blink = p.invuln > 0 && Math.sin(t * 46) > 0;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      drawGlow(0, 0, p.dashTime > 0 ? 96 : 74, col, p.dashTime > 0 ? 0.45 : 0.24);
      ctx.restore();
      if (p.wardTime > 0) drawWardBubble(t, p.wardTime, p.wardDuration || WARD_TIME);
      ctx.globalAlpha = blink ? 0.42 : 1;
      ctx.rotate(p.angle);
      const sp = Math.hypot(p.vx || 0, p.vy || 0);
      const flick = 0.7 + Math.sin(t * 38 + p.slot * 1.7) * 0.2 + Math.min(1, sp / 340) * 0.25;
      const flameLen = 15 * flick + (p.dashTime > 0 ? 22 : 0);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const fg = ctx.createLinearGradient(-11, 0, -11 - flameLen, 0);
      fg.addColorStop(0, 'rgba(255,255,255,.92)');
      fg.addColorStop(0.45, hexA(col, 0.7));
      fg.addColorStop(1, hexA(col, 0));
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.moveTo(-11, -5.5);
      ctx.lineTo(-11 - flameLen, 0);
      ctx.lineTo(-11, 5.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.moveTo(23, 0);
      ctx.lineTo(3, -9);
      ctx.lineTo(-11, -15);
      ctx.lineTo(-7, -4.5);
      ctx.lineTo(-11, 0);
      ctx.lineTo(-7, 4.5);
      ctx.lineTo(-11, 15);
      ctx.lineTo(3, 9);
      ctx.closePath();
      const hull = ctx.createLinearGradient(-12, -14, 22, 10);
      const hullCols = shipHullColors(col);
      hull.addColorStop(0, hullCols[0]);
      hull.addColorStop(0.6, hullCols[1]);
      hull.addColorStop(1, hullCols[2]);
      ctx.fillStyle = hull;
      ctx.fill();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = col;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.lineTo(2, 0);
      ctx.strokeStyle = 'rgba(255,255,255,.6)';
      ctx.lineWidth = 1.3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(5.5, 0, 3.4, 0, TAU);
      ctx.fillStyle = '#f0fdff';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(5.5, 0, 1.6, 0, TAU);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.restore();

      // Callsign + health bar
      ctx.save();
      ctx.translate(p.x, p.y);
      const w = Math.max(48, Math.min(96, 32 + p.name.length * 6));
      const by = -35;
      ctx.font = '700 10px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(3,6,14,.9)';
      ctx.strokeText(p.name, 0, by - 6);
      ctx.fillStyle = col;
      ctx.fillText(p.name, 0, by - 6);
      const ratio = clamp(p.hp / Math.max(1, p.maxHp), 0, 1);
      ctx.fillStyle = 'rgba(4,8,18,.84)';
      ctx.fillRect(-w / 2 - 1.5, by - 1.5, w + 3, 7);
      ctx.fillStyle = 'rgba(255,255,255,.14)';
      ctx.fillRect(-w / 2, by, w, 4);
      ctx.fillStyle = col;
      ctx.fillRect(-w / 2, by, w * ratio, 4);
      ctx.restore();
    }

    // If the local pilot is down, draw their reboot beacon at their last position.
    const selfNow = coop.latest && coop.latest.players ? findCoopEntity(coop.latest.players, coop.selfId) : null;
    if (selfNow && selfNow.dead && coop.camAnchor) {
      drawCoopDownBeacon(selfNow.x, selfNow.y, selfNow.downTimer || 0, '#3df5ff', 'YOU', selfNow.slot);
    }
  }

  function drawCoopDownBeacon(x, y, downTimer, col, name, slot) {
    ctx.save();
    ctx.translate(x, y);
    const k = 1 - clamp(downTimer / 6, 0, 1);
    ctx.strokeStyle = 'rgba(255,77,109,.55)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, 25, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 19, -Math.PI / 2, -Math.PI / 2 + TAU * k);
    ctx.stroke();
    ctx.fillStyle = '#ffe3a0';
    ctx.font = '700 11px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${Math.max(0, downTimer).toFixed(1)}s`, 0, 0);
    ctx.restore();

    ctx.save();
    ctx.font = '700 10px "JetBrains Mono", "Cascadia Mono", Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.strokeStyle = 'rgba(3,6,14,.9)';
    const label = `${name} · REBOOTING`;
    ctx.strokeText(label, x, y - 34);
    ctx.fillStyle = '#ffb3c1';
    ctx.fillText(label, x, y - 34);
    ctx.restore();
  }

  function syncCoopRoster() {
    const el = ui.coopRoster;
    if (!el) return;
    if (game.mode !== 'coop' || !coop.active || !coop.latest || game.state === 'result') {
      if (!el.hidden) el.hidden = true;
      return;
    }
    const players = coop.latest.players || [];
    if (!players.length) return;
    const html = players.slice().sort((a, b) => a.slot - b.slot).map((p) => {
      const col = COOP_SLOT_COLORS[p.slot % COOP_SLOT_COLORS.length] || '#3df5ff';
      const pct = clamp(p.hp / Math.max(1, p.maxHp), 0, 1);
      const me = p.id === coop.selfId;
      return `<div class="coop-roster-row${me ? ' me' : ''}${p.dead ? ' dead' : ''}" style="--slot-color:${col}">` +
        `<div class="coop-roster-top"><span class="coop-roster-name">${escHtml(p.name)}${me ? ' · YOU' : ''}</span><span class="coop-roster-lv">LV ${pad(p.level)} · ${Math.ceil(p.hp)}/${p.maxHp}</span></div>` +
        `<span class="coop-roster-hp"><i style="transform:scaleX(${pct.toFixed(3)})"></i></span>` +
        (p.dead ? `<span class="coop-roster-state">DOWN · REBOOT ${Math.max(0, p.downTimer || 0).toFixed(1)}s</span>` : '') +
        `</div>`;
    }).join('');
    if (el._html !== html) {
      el._html = html;
      el.innerHTML = html;
    }
    if (el.hidden) el.hidden = false;
  }

  function hideCoopLevelUpUi() {
    if (!coop.levelUpOpen) return;
    coop.levelUpOpen = false;
    coop.levelUpBusy = false;
    coop.levelUpChoices = [];
    coop.pendingLevelUp = null;
    if (game.mode === 'coop' && game.state === 'playing' && ui.screenLevelup && !ui.screenLevelup.hidden) {
      showScreen(null);
    }
  }

  function openCoopLevelUp(msg) {
    if (!msg || !Array.isArray(msg.choices) || !msg.choices.length) return;
    if (game.mode !== 'coop' || !coop.active) return;
    coop.levelUpOpen = true;
    coop.levelUpBusy = false;
    coop.pendingLevelUp = null;
    coop.levelUpChoices = msg.choices.map((id) => UPGRADES.find((u) => u.id === id) || (id === 'overcharge' ? OVERCHARGE : UPGRADES[0]));
    const stacks = msg.stacks || {};
    const queued = Math.max(0, msg.queued || 0);
    ui.levelupQueue.hidden = queued <= 0;
    ui.levelupQueue.textContent = queued > 0 ? `+${queued} MORE QUEUED` : '';
    ui.levelupSub.textContent = `Co-op link active — choose fast, the fight keeps going! Level ${msg.level} pilot`;
    if (ui.btnTreeLevelup) ui.btnTreeLevelup.hidden = true;
    ui.upgradeCards.innerHTML = upgradeCardsHtml(coop.levelUpChoices, (u) => Number(stacks[u.id]) || 0);
    ui.screenLevelup.scrollTop = 0;
    Sound.play('levelup');
    showScreen('levelup');
  }

  function chooseCoopUpgradeByIndex(index) {
    if (game.mode !== 'coop' || !coop.levelUpOpen || coop.levelUpBusy) return;
    const u = coop.levelUpChoices[index];
    if (!u) return;
    const Net = window.NeonNet;
    if (!Net || !Net.chooseUpgrade) return;
    coop.levelUpBusy = true;
    Sound.resume();
    Sound.play('ui');
    Net.chooseUpgrade(u.id).catch((err) => {
      coop.levelUpBusy = false;
      showToast('AUGMENT LINK', 'Could not install augment', (err && err.message) || String(err), '#ff4d6d', 3000);
    });
  }

  function onCoopGameEvent(msg) {
    if (!msg || !msg.t) return;
    if (msg.t === 'coop_levelup') {
      if (game.mode === 'coop' && coop.active) {
        // While the overlay is already open, a fresh offer means "you just picked and another level is queued".
        if (game.state === 'playing') openCoopLevelUp(msg);
        else coop.pendingLevelUp = msg;
      }
    } else if (msg.t === 'coop_levelup_done') {
      coop.levelUpBusy = false;
      coop.pendingLevelUp = null;
      if (coop.levelUpOpen) {
        coop.levelUpOpen = false;
        coop.levelUpChoices = [];
        if (game.mode === 'coop' && game.state === 'playing') {
          showScreen(null);
          mouse.overUI = false;
          focusGameInput();
          lastFrame = performance.now();
          syncHud(true);
        }
      }
    } else if (msg.t === 'coop_result') {
      if (game.mode === 'coop') showCoopResult(msg.result);
    }
  }

  function showCoopResult(result) {
    if (!result || coop.resultShown) return;
    coop.resultShown = true;
    coop.levelUpOpen = false;
    coop.levelUpBusy = false;
    coop.pendingLevelUp = null;
    coop.levelUpChoices = [];
    mouse.down = false;
    resetAllSticks();
    input.keys.clear();
    if (ui.coopRoster) ui.coopRoster.hidden = true;
    const selfMember = (result.members || []).find((m) => m.id === coop.selfId);
    const reason = result.reason || 'wipe';
    renderResultScreen({
      kicker: '// ROOM REPORT // ADVENTURE COMPLETE',
      title: reason === 'wipe' ? 'SQUAD WIPED' : 'ADVENTURE ENDED',
      sub: `ROOM ${result.code || (coop.room && coop.room.code) || '------'} · WAVE ${pad(result.wave || 1)} · ${formatTime(result.elapsed || 0)}`,
      accent: '#ff6b84', win: false,
      stats: [
        { label: 'TEAM SCORE', value: formatScore(result.score || 0), tone: 'good' },
        { label: 'WAVE REACHED', value: String(result.wave || 1) },
        { label: 'TEAM KILLS', value: String(result.kills || 0) },
        { label: 'YOUR KILLS', value: String(selfMember ? selfMember.kills : 0) },
        { label: 'YOUR LEVEL', value: String(selfMember ? selfMember.level : player.level) },
        { label: 'TIME', value: formatTime(result.elapsed || 0) },
      ],
      note: 'Every pilot has to be down at once for a squad wipe. Downed pilots reboot after 6 seconds while a teammate is still flying — and clearing a wave brings the whole squad back. Head back to the Room Hub to create a new room and share a fresh code with your friends.',
      actions: [
        { label: 'BACK TO ROOM HUB', primary: true, action: 'coop-hub' },
        { label: 'MAIN MENU', action: 'menu' },
      ],
    });
    setState('result');
    showScreen('result');
    Sound.play('gameover');
  }

  function leaveCoopResultToHub() {
    const Net = window.NeonNet;
    coop.resultShown = false;
    hideCoopLevelUpUi();
    openSquadHub();
    if (!Net) return;
    const p = Net.leaveRoom();
    if (p && p.catch) p.catch(() => {});
  }

  /* ───────────────────────────── HUD sync ───────────────────────────── */

  function txt(el, key, val, force) {
    if (force || hudCache[key] !== val) {
      hudCache[key] = val;
      el.textContent = val;
    }
  }
  function transform(el, key, val, force) {
    if (force || hudCache[key] !== val) {
      hudCache[key] = val;
      el.style.transform = val;
    }
  }
  function toggleClass(el, key, cls, on, force) {
    if (force || hudCache[key] !== on) {
      hudCache[key] = on;
      el.classList.toggle(cls, on);
    }
  }

  function syncHud(force = false) {
    if (!player || !game) return;

    const hpRatio = clamp(player.hp / player.maxHp, 0, 1);
    transform(ui.hpFill, 'hpFill', `scaleX(${hpRatio.toFixed(3)})`, force);
    txt(ui.hudHp, 'hp', String(Math.max(0, Math.ceil(player.hp))), force);
    txt(ui.hudHpMax, 'hpMax', String(Math.round(player.maxHp)), force);
    toggleClass(ui.hpTrack, 'hpLow', 'low', hpRatio <= 0.3, force);

    const need = xpNeeded(player.level);
    const xpRatio = clamp(player.xp / need, 0, 1);
    transform(ui.xpFill, 'xpFill', `scaleX(${xpRatio.toFixed(3)})`, force);
    txt(ui.hudLevel, 'level', 'LV ' + pad(player.level), force);
    txt(ui.hudXp, 'xp', `${Math.floor(player.xp)} / ${need} XP`, force);

    if (game.mode === 'ranked' && game.duel) {
      const d = game.duel;
      txt(ui.hudWave, 'wave', formatTime(Math.max(0, Math.ceil(d.timeLeft))), force);
      txt(ui.hudRemaining, 'rem', d.intro > 0 ? 'READY' : 'AUTO-AIM ON', force);
    } else if (game.mode === 'coop') {
      const snap = coop.latest;
      txt(ui.hudWave, 'wave', pad(Math.max(1, game.wave || 1)), force);
      let remText;
      if (player.dead) remText = `REBOOTING ${Math.max(0, player.downTimer || 0).toFixed(1)}s`;
      else if (snap && snap.waveActive) remText = `HOSTILES ${snap.remaining}`;
      else if (!snap || snap.wave === 0) remText = 'STANDBY';
      else remText = `NEXT WAVE ${Math.max(0, snap.intermission || 0).toFixed(1)}s`;
      txt(ui.hudRemaining, 'rem', remText, force);
    } else if (game.mode === 'planet') {
      txt(ui.hudWave, 'wave', `${pad(Math.max(1, game.wave))}/${Math.max(1, game.totalWaves)}`, force);
      let remText;
      if (game.levelEnding > 0) remText = 'LEVEL CLEAR';
      else if (game.waveActive) remText = `HOSTILES ${enemiesRemaining()}`;
      else if (game.wave === 0) remText = 'STANDBY';
      else remText = `NEXT WAVE ${Math.max(0, game.intermission).toFixed(1)}s`;
      txt(ui.hudRemaining, 'rem', remText, force);
    } else {
      txt(ui.hudWave, 'wave', pad(Math.max(1, game.wave)), force);
      let remText;
      if (game.waveActive) remText = `HOSTILES ${enemiesRemaining()}`;
      else if (game.wave === 0) remText = 'STANDBY';
      else remText = `NEXT WAVE ${Math.max(0, game.intermission).toFixed(1)}s`;
      txt(ui.hudRemaining, 'rem', remText, force);
    }

    txt(ui.hudScore, 'score', padScore(game.score), force);
    txt(ui.hudTime, 'time', formatTime(game.elapsed), force);
    let bestLine = 'BEST ' + padScore(Math.max(bestScore, game.score));
    if (game.mode === 'coop') {
      const ps = (coop.latest && coop.latest.players) || [];
      const aliveN = ps.filter((p) => !p.dead).length;
      bestLine = `SQUAD ${aliveN}/${Math.max(0, ps.length)} ALIVE`;
    }
    txt(ui.hudBest, 'best', bestLine, force);

    const mult = 1 + Math.min(game.combo, 20) * 0.05;
    const comboOn = game.combo >= 2 && game.state === 'playing' && game.comboTimer > 0;
    toggleClass(ui.combo, 'comboOn', 'active', comboOn, force);
    toggleClass(ui.combo, 'comboHot', 'hot', comboOn && mult >= 1.5, force);
    txt(ui.comboMult, 'comboMult', '×' + mult.toFixed(2), force);
    txt(ui.comboCount, 'comboCount', `${game.combo} CHAIN`, force);

    const dashRatio = clamp(1 - player.dashTimer / player.dashCd, 0, 1);
    const dashReady = player.dashTimer <= 0;
    toggleClass(ui.dashMeter, 'dashCharging', 'charging', !dashReady, force);
    toggleClass(ui.dashMeter, 'dashReady', 'ready', dashReady, force);
    const deg = `${Math.round(dashRatio * 360)}deg`;
    if (force || hudCache.dashDeg !== deg) {
      hudCache.dashDeg = deg;
      ui.dashRing.style.setProperty('--p', deg);
      if (ui.touchDashRing) ui.touchDashRing.style.setProperty('--p', deg);
    }
    if (ui.btnDashTouch) {
      toggleClass(ui.btnDashTouch, 'touchDashReady', 'ready', dashReady, force);
    }
    txt(ui.dashStatus, 'dashStatus', dashReady ? 'READY' : player.dashTimer.toFixed(1) + 's', force);
    txt(ui.touchDashStatus, 'touchDashStatus', dashReady ? 'READY' : player.dashTimer.toFixed(1) + 's', force);

    // Pulse Nova / Aegis Ward / Purge Warhead HUD + touch rings.
    const novaReady = (player.novaTimer || 0) <= 0;
    const novaRatio = clamp(1 - (player.novaTimer || 0) / Math.max(0.01, player.novaCd || NOVA_CD), 0, 1);
    const novaDeg = `${Math.round(novaRatio * 360)}deg`;
    toggleClass(ui.abilityNova, 'novaCharging', 'charging', !novaReady, force);
    toggleClass(ui.abilityNova, 'novaReady', 'ready', novaReady, force);
    if (ui.btnNovaTouch) {
      toggleClass(ui.btnNovaTouch, 'touchNovaCharging', 'charging', !novaReady, force);
      toggleClass(ui.btnNovaTouch, 'touchNovaReady', 'ready', novaReady, force);
    }
    if (force || hudCache.novaDeg !== novaDeg) {
      hudCache.novaDeg = novaDeg;
      if (ui.abilityNovaRing) ui.abilityNovaRing.style.setProperty('--p', novaDeg);
      if (ui.touchNovaRing) ui.touchNovaRing.style.setProperty('--p', novaDeg);
    }
    const novaText = novaReady ? 'READY' : (player.novaTimer || 0).toFixed(1) + 's';
    txt(ui.abilityNovaStatus, 'novaStatus', novaText, force);
    txt(ui.touchNovaStatus, 'touchNovaStatus', novaReady ? 'READY' : (player.novaTimer || 0).toFixed(1) + 's', force);

    const wardReady = (player.wardTimer || 0) <= 0;
    const wardActive = (player.wardTime || 0) > 0;
    const wardRatio = wardActive ? clamp((player.wardTime || 0) / Math.max(0.01, player.wardDuration || WARD_TIME), 0, 1) : clamp(1 - (player.wardTimer || 0) / Math.max(0.01, player.wardCd || WARD_CD), 0, 1);
    const wardDeg = `${Math.round(wardRatio * 360)}deg`;
    toggleClass(ui.abilityWard, 'wardCharging', 'charging', !wardReady && !wardActive, force);
    toggleClass(ui.abilityWard, 'wardActive', 'active', wardActive, force);
    toggleClass(ui.abilityWard, 'wardReady', 'ready', wardReady && !wardActive, force);
    if (ui.btnWardTouch) {
      toggleClass(ui.btnWardTouch, 'touchWardCharging', 'charging', !wardReady && !wardActive, force);
      toggleClass(ui.btnWardTouch, 'touchWardActive', 'active', wardActive, force);
      toggleClass(ui.btnWardTouch, 'touchWardReady', 'ready', wardReady && !wardActive, force);
    }
    if (force || hudCache.wardDeg !== wardDeg) {
      hudCache.wardDeg = wardDeg;
      if (ui.abilityWardRing) ui.abilityWardRing.style.setProperty('--p', wardDeg);
      if (ui.touchWardRing) ui.touchWardRing.style.setProperty('--p', wardDeg);
    }
    const wardText = wardActive ? `ACTIVE ${(player.wardTime || 0).toFixed(1)}s` : wardReady ? 'READY' : (player.wardTimer || 0).toFixed(1) + 's';
    txt(ui.abilityWardStatus, 'wardStatus', wardText, force);
    txt(ui.touchWardStatus, 'touchWardStatus', wardActive ? `${(player.wardTime || 0).toFixed(1)}s` : wardReady ? 'READY' : (player.wardTimer || 0).toFixed(1) + 's', force);

    const purgeCharge = game.purgeCharge || 0;
    const purgeGoal = game.purgeGoal || PURGE_GOAL;
    const purgeArmed = purgeCharge >= purgeGoal;
    const purgeRatio = clamp(purgeCharge / Math.max(1, purgeGoal), 0, 1);
    const purgeDeg = `${Math.round(purgeRatio * 360)}deg`;
    toggleClass(ui.abilityNuke, 'nukeArmed', 'armed', purgeArmed, force);
    toggleClass(ui.abilityNuke, 'nukeCharging', 'charging', !purgeArmed, force);
    if (ui.btnNukeTouch) {
      toggleClass(ui.btnNukeTouch, 'touchNukeArmed', 'armed', purgeArmed, force);
      toggleClass(ui.btnNukeTouch, 'touchNukeCharging', 'charging', !purgeArmed, force);
    }
    if (force || hudCache.purgeDeg !== purgeDeg) {
      hudCache.purgeDeg = purgeDeg;
      if (ui.abilityNukeRing) ui.abilityNukeRing.style.setProperty('--p', purgeDeg);
      if (ui.touchNukeRing) ui.touchNukeRing.style.setProperty('--p', purgeDeg);
    }
    const purgeText = purgeArmed ? 'ARMED [F]' : `${Math.floor(purgeCharge)} / ${purgeGoal}`;
    txt(ui.abilityNukeStatus, 'nukeStatus', purgeText, force);
    txt(ui.touchNukeStatus, 'touchNukeStatus', purgeArmed ? 'ARMED' : `${Math.floor(purgeCharge)}/${purgeGoal}`, force);

    const buffOn = player.overdrive > 0 && !player.dead;
    if (force || hudCache.buffOn !== buffOn) {
      hudCache.buffOn = buffOn;
      ui.buffChip.hidden = !buffOn;
    }
    if (buffOn) txt(ui.buffTimer, 'buffTimer', player.overdrive.toFixed(1) + 's', force);

    const boss = game.boss;
    const duel = game.mode === 'ranked' ? game.duel : null;
    let bossOn;
    if (duel) {
      bossOn = !!(duel.opponent && !duel.opponent.dead && duel.intro <= 0 && (game.state === 'playing' || game.state === 'paused'));
    } else {
      bossOn = !!(boss && !boss.dead && (game.state === 'playing' || game.state === 'paused' || game.state === 'levelup'));
    }
    if (force || hudCache.bossOn !== bossOn || hudCache.bossMode !== game.mode) {
      hudCache.bossOn = bossOn;
      hudCache.bossMode = game.mode;
      ui.bossBar.hidden = !bossOn;
      document.body.classList.toggle('boss-active', bossOn);
    }
    if (bossOn && duel) {
      const o = duel.opponent;
      const br = clamp(o.hp / o.maxHp, 0, 1);
      transform(ui.bossFill, 'bossFill', `scaleX(${br.toFixed(3)})`, force);
      txt(ui.bossName, 'bossName', o.name.toUpperCase(), force);
      txt(ui.bossTier, 'bossTier', `// RANKED // ${duel.stake} CR`, force);
      txt(ui.bossPhase, 'bossPhase', `${Math.ceil(o.hp)} / ${Math.round(o.maxHp)} HP`, force);
    } else if (bossOn) {
      const br = clamp(boss.hp / boss.maxHp, 0, 1);
      transform(ui.bossFill, 'bossFill', `scaleX(${br.toFixed(3)})`, force);
      txt(ui.bossName, 'bossName', boss.bossName || 'GIANT BOSS', force);
      const tierTitle = (boss.bossTitle || 'THREAT OMEGA').replace(/\s+(OVERSEER|COLOSSUS|HIVE QUEEN|QUEEN)$/, '');
      txt(ui.bossTier, 'bossTier', `// ${tierTitle} // TIER ${roman(boss.tier || 1)}`, force);
      const phaseLabel = boss.enraged ? 'ENRAGED' : `PHASE ${['I', 'II', 'III'][boss.phase - 1] || 'I'}`;
      txt(ui.bossPhase, 'bossPhase', `${phaseLabel} · ${formatScore(Math.ceil(boss.hp))} HP`, force);
    }

    if (ui.campaignPanel && game.mode === 'planet') {
      const pinfo = planetById(game.planet);
      const total = Math.max(1, game.totalWaves);
      const rem = enemiesRemaining();
      const waveFraction = game.waveActive ? clamp(1 - rem / Math.max(1, game.waveTotalSpawns || 1), 0, 1) : (game.wave >= total ? 1 : 0);
      const pct = clamp(((Math.max(0, game.wave - 1) + waveFraction) / total) * 100, 0, 100);
      txt(ui.campaignPanelPlanet, 'cpPlanet', pinfo.name, force);
      txt(ui.campaignPanelLevel, 'cpLevel', `LEVEL ${game.level}`, force);
      txt(ui.campaignPanelWave, 'cpWave', `${Math.max(1, game.wave)} / ${total}`, force);
      txt(ui.campaignPanelEarned, 'cpEarned', `+${formatScore(game.creditsEarned || 0)}`, force);
      txt(ui.campaignPanelBank, 'cpBank', formatScore(campaign.credits), force);
      const pctKey = Math.round(pct);
      if (force || hudCache.cpFillPct !== pctKey || hudCache.cpFillColor !== pinfo.color) {
        hudCache.cpFillPct = pctKey;
        hudCache.cpFillColor = pinfo.color;
        ui.campaignPanelFill.style.width = pct.toFixed(0) + '%';
        ui.campaignPanelFill.style.background = pinfo.color;
      }
    }

    syncMissionHud();
    syncCoopRoster();
  }

  /* ───────────────────────────── Screens & flow ───────────────────────────── */

  function showScreen(name) {
    for (const key in overlayEls) overlayEls[key].hidden = key !== name;
    if (name && overlayEls[name]) overlayEls[name].scrollTop = 0;
  }

  function setState(next) {
    game.state = next;
    document.body.dataset.state = next;
    if ('inert' in ui.hud) ui.hud.inert = next !== 'playing';
    if (next !== 'playing') resetAllSticks();
  }

  function hideBanner() {
    clearTimeout(bannerTimer);
    ui.banner.hidden = true;
    ui.banner.classList.remove('show');
  }

  function showBanner(opts) {
    clearTimeout(bannerTimer);
    const b = ui.banner;
    const rawDuration = opts.duration || 2300;
    // Phones get a short, unobtrusive callout instead of a long overlay.
    const duration = compactUiActive() ? Math.min(rawDuration, 1500) : rawDuration;
    b.hidden = false;
    b.className = 'banner' + (opts.variant ? ' ' + opts.variant : '');
    b.style.setProperty('--banner-accent', opts.accent || '#3df5ff');
    b.style.setProperty('--banner-duration', duration + 'ms');
    ui.bannerKicker.textContent = opts.kicker || '';
    ui.bannerTitle.textContent = opts.title || '';
    ui.bannerSub.textContent = opts.sub || '';
    void b.offsetWidth;
    b.classList.add('show');
    bannerTimer = window.setTimeout(() => {
      b.hidden = true;
      b.classList.remove('show');
    }, duration + 80);
  }

  function setBodyMode(mode) {
    document.body.classList.remove('mode-planet', 'mode-ranked', 'mode-endless', 'mode-coop');
    if (mode === 'planet' || mode === 'ranked' || mode === 'endless' || mode === 'coop') {
      document.body.dataset.mode = mode;
      document.body.classList.add('mode-' + mode);
    } else {
      delete document.body.dataset.mode;
    }
    if (ui.controlsHint) ui.controlsHint.innerHTML = mode === 'ranked' ? RANKED_HUD_HINT : DEFAULT_HUD_HINT;
  }

  function refreshDailyIfNeeded() {
    if (daily.date !== todayKey()) {
      daily = loadDailyProgress();
      renderDailyUI();
    }
  }

  function newRun(mode = 'endless', opts = {}) {
    game = createEmptyGame();
    game.mode = mode === 'planet' || mode === 'ranked' || mode === 'coop' ? mode : 'endless';
    if (ui.coopRoster && game.mode !== 'coop') ui.coopRoster.hidden = true;
    if (game.mode === 'planet') {
      game.planet = clamp(Number(opts.planet) || 1, 1, PLANETS.length);
      game.level = clamp(Number(opts.level) || 1, 1, 5);
      game.totalWaves = planetWaveCount(game.level);
    }
    player = createPlayer();
    if (game.mode === 'planet') {
      applyShipSnapshot(player, buildShipSnapshot(settings.frame, campaign.upgrades));
    } else {
      applyFrameToPlayer(player);
    }
    nextEntityId = 1;
    mouse.down = false;
    hideBanner();
    ui.bossBar.hidden = true;
    document.body.classList.remove('boss-active');
    resetAllSticks();
    if (game.mode === 'endless') initMissions();
    else { game.missions = []; missionRefs = []; }
    if (game.mode === 'planet') {
      const pinfo = planetById(game.planet);
      document.body.dataset.planet = pinfo.slug;
      document.body.style.setProperty('--planet-tint', pinfo.color);
      document.body.style.setProperty('--planet-glow', pinfo.glow);
    } else {
      delete document.body.dataset.planet;
      document.body.style.removeProperty('--planet-tint');
      document.body.style.removeProperty('--planet-glow');
    }
    resetCamera();
    syncHud(true);
  }

  function startEndless() {
    Sound.init();
    Sound.resume();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    refreshDailyIfNeeded();
    newRun('endless');
    setBodyMode('endless');
    setState('playing');
    showScreen(null);
    mouse.overUI = false;
    mouse.inside = true;
    input.keys.clear();
    resetAllSticks();
    Sound.play('start');
    beginWave();
    focusGameInput();
    lastFrame = performance.now();
  }

  function startGame() {
    startEndless();
  }

  function startPlanetLevel(planet, level) {
    const p = clamp(Math.round(Number(planet) || 1), 1, PLANETS.length);
    const lv = clamp(Math.round(Number(level) || 1), 1, 5);
    if (p > campaign.planet) return false;
    const cleared = campaign.progress[p] || 0;
    if (lv > Math.min(5, cleared + 1)) return false;
    Sound.init();
    Sound.resume();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    refreshDailyIfNeeded();
    newRun('planet', { planet: p, level: lv });
    setBodyMode('planet');
    setState('playing');
    showScreen(null);
    mouse.overUI = false;
    mouse.inside = true;
    input.keys.clear();
    resetAllSticks();
    Sound.play('start');
    beginWave();
    focusGameInput();
    lastFrame = performance.now();
    return true;
  }

  function renderPlanetResult(data) {
    const pinfo = planetById(data.planet);
    const nextTxt = data.nextLevel ? `${planetById(data.nextLevel.planet).name} LEVEL ${data.nextLevel.level}` : '';
    let note = '';
    if (data.win) {
      if (data.allCleared) note = 'All five planets are cleared. The grid belongs to you. Keep farming credits or climb the Ranked board.';
      else if (data.unlockedPlanet) note = `New planet unlocked: ${data.unlockedPlanet.name}. Stock up in the Ship Bay before you drop in.`;
      else note = 'Next level unlocked. If a level feels too hard, replay earlier levels for credits and upgrade your ship.';
      note += ' Enemy health rises with your ship upgrades, so each upgrade still matters.';
    } else {
      note = 'Credits you picked up are kept. Spend them in the Ship Bay, then try the level again.';
    }
    const actions = [];
    if (data.win && data.nextLevel) {
      actions.push({ label: data.nextLevel.level === 1 ? 'NEXT PLANET' : 'NEXT LEVEL', primary: true, action: 'planet-next' });
    } else if (data.win) {
      actions.push({ label: 'PLANET MAP', primary: true, action: 'open-planets' });
    } else {
      actions.push({ label: 'RETRY LEVEL', primary: true, action: 'planet-retry' });
    }
    actions.push({ label: 'SHIP BAY', action: 'open-planets' });
    actions.push({ label: 'MAIN MENU', action: 'menu' });
    renderResultScreen({
      kicker: data.win ? (data.level === 5 ? '// PLANET CONQUERED' : '// LEVEL COMPLETE') : '// PILOT DOWN',
      title: data.win ? (data.level === 5 ? 'PLANET CLEARED' : 'LEVEL CLEAR') : 'RUN LOST',
      sub: `${pinfo.name} · LEVEL ${data.level}`,
      accent: data.win ? pinfo.glow : '#ff4d6d',
      win: !!data.win,
      stats: [
        { label: 'CREDITS EARNED', value: `+${data.earned}`, tone: 'good' },
        { label: 'BANK', value: formatScore(campaign.credits) },
        { label: 'SHIP POWER', value: String(shipPower()) },
        { label: 'SCORE', value: formatScore(data.score) },
        { label: 'KILLS', value: String(data.kills) },
      ],
      note,
      actions,
    });
  }

  function finishPlanetLevel(win) {
    if (!game || game.mode !== 'planet') return;
    if (game.state === 'result') return;
    const planet = game.planet;
    const level = game.level;
    const prevProgress = campaign.progress[planet] || 0;
    let unlockedPlanet = null;
    let nextLevel = null;
    let allCleared = false;
    const earned = game.creditsEarned || 0;
    if (win) {
      if (level > prevProgress) campaign.progress[planet] = level;
      if (level === 5) {
        if (planet < PLANETS.length && campaign.planet <= planet) {
          campaign.planet = planet + 1;
          unlockedPlanet = planetById(planet + 1);
        } else if (planet === PLANETS.length) {
          allCleared = true;
        }
      }
      saveCampaignLocal();
      queueCloudSync(true);
    } else {
      saveCampaignLocal();
      queueCloudSync(false);
    }
    const clearedNow = campaign.progress[planet] || 0;
    if (level < 5 && clearedNow >= level) nextLevel = { planet, level: level + 1 };
    if (level === 5 && unlockedPlanet) nextLevel = { planet: unlockedPlanet.id, level: 1 };
    mouse.down = false;
    resetAllSticks();
    input.keys.clear();
    setState('result');
    showScreen('result');
    Sound.play(win ? 'levelup' : 'gameover');
    lastResult = { type: 'planet', planet, level, win: !!win, nextLevel, unlockedPlanet, allCleared };
    renderPlanetResult({ planet, level, win: !!win, earned, score: game.score, kills: game.kills, nextLevel, unlockedPlanet, allCleared });
    refreshAccountUi();
  }

  function pauseRow(color, title, value, desc, pct) {
    return `<div class="pause-contract" style="--m-color:${color}">` +
      `<div class="pause-contract-top"><strong>${title}</strong><span>${value}</span></div>` +
      `<p>${desc}</p>` + (pct === null ? '' : `<i><b style="width:${clamp(pct, 0, 100).toFixed(0)}%"></b></i>`) + `</div>`;
  }

  function renderPauseContracts() {
    if (!ui.pauseContractsList) return;
    if (game.mode === 'coop') {
      const room = coop.room;
      const ps = (coop.latest && coop.latest.players) || [];
      const aliveN = ps.filter((p) => !p.dead).length;
      ui.pauseInfoTitle.textContent = 'SQUAD ADVENTURE';
      ui.pauseContractsCount.textContent = `WAVE ${Math.max(1, game.wave || 1)}`;
      ui.pauseContractsList.innerHTML =
        pauseRow('#8cff6b', room ? `SQUAD ${room.code}` : 'CO-OP ADVENTURE', `${aliveN}/${Math.max(1, ps.length)} ALIVE`, 'Shared XP · bosses every 5 waves · downed pilots reboot after 6 seconds while a teammate is still flying.', null) +
        pauseRow('#ffd166', 'TEAM SCORE', formatScore(game.score || 0), `Team kills ${game.kills || 0} · Tougher enemies, slower level-ups, bigger squad fights.`, null) +
        pauseRow('#3df5ff', 'NO PAUSE ONLINE', 'LIVE', inputMode === 'touch' ? 'The fight continues while this menu is open. Your pilot holds position; leave the adventure to stop playing.' : 'The fight continues while this menu is open. Your pilot holds position; press P or Esc to jump back in.', null);
      return;
    }
    if (game.mode === 'planet') {
      const pinfo = planetById(game.planet);
      const wavePct = ((Math.max(0, game.wave - 1) / Math.max(1, game.totalWaves)) * 100);
      ui.pauseInfoTitle.textContent = 'PLANET MISSION';
      ui.pauseContractsCount.textContent = `LEVEL ${game.level}`;
      ui.pauseContractsList.innerHTML =
        pauseRow(pinfo.color, pinfo.name, `WAVE ${game.wave} / ${game.totalWaves}`, `Level ${game.level} of 5${game.level === 5 ? ' · Boss on the final wave' : ''}`, wavePct) +
        pauseRow('#ffd166', 'CREDITS', `${game.creditsEarned} RUN`, `Bank: ${formatScore(campaign.credits)} credits · Power ${shipPower()}`, null) +
        pauseRow('#3df5ff', 'MANUAL AIM', 'ACTIVE', inputMode === 'touch' ? 'Aim with the right stick. Phase Dash with the DASH button.' : 'Aim with the mouse and hold fire. Phase Dash with Space.', null);
      return;
    }
    if (game.mode === 'ranked' && game.duel) {
      const d = game.duel;
      const o = d.opponent;
      ui.pauseInfoTitle.textContent = 'RANKED DUEL';
      ui.pauseContractsCount.textContent = `${Math.max(0, Math.ceil(d.timeLeft))}s`;
      ui.pauseContractsList.innerHTML =
        pauseRow('#ff4d6d', o.name.toUpperCase(), `RATING ${o.rating}`, `Power ${o.power} · ${o.is_bot ? 'AI pilot' : 'Saved ship piloted by AI'}`, (o.hp / o.maxHp) * 100) +
        pauseRow('#ffd166', 'ARENA STAKE', `${d.stake} CR`, 'Win to get double your stake back. Lose and the stake stays in the arena.', null) +
        pauseRow('#3df5ff', 'AUTO-AIM', 'ACTIVE', inputMode === 'touch' ? 'Move with the left stick. Dash with the DASH button.' : 'Steer with WASD or arrows. Dash with Space. Your ship fires on its own.', null);
      return;
    }
    ui.pauseInfoTitle.textContent = 'CONTRACTS';
    ui.pauseContractsCount.textContent = `${game.missionsCompleted || 0} DONE`;
    ui.pauseContractsList.innerHTML = game.missions.map((m) => {
      const pct = m.completed ? 100 : clamp(m.progress / m.goal, 0, 1) * 100;
      const prog = m.completed ? 'CLEAR' : `${Math.floor(Math.min(m.progress, m.goal))}/${m.goal}`;
      return `<div class="pause-contract${m.completed ? ' done' : ''}" style="--m-color:${m.color}">` +
        `<div class="pause-contract-top"><strong>${m.title}</strong><span>${prog}</span></div>` +
        `<p>${m.desc}</p><i><b style="width:${pct.toFixed(0)}%"></b></i></div>`;
    }).join('');
  }

  /* ───────────────────────────── Augment Tree overlay ───────────────────────────── */

  function renderTree() {
    if (!ui.treeBoard || !ui.treePowers) return;
    const owned = (player && player.up) || {};
    const charge = game.mode === 'coop' ? (game.purgeCharge || 0) : (game.purgeCharge || 0);
    const goal = game.purgeGoal || PURGE_GOAL;
    const dashPct = clamp(1 - (player.dashTimer || 0) / Math.max(0.01, player.dashCd || 1.5), 0, 1);
    const novaPct = clamp(1 - (player.novaTimer || 0) / Math.max(0.01, player.novaCd || NOVA_CD), 0, 1);
    const wardPct = (player.wardTime || 0) > 0 ? clamp((player.wardTime || 0) / Math.max(0.01, player.wardDuration || WARD_TIME), 0, 1) : clamp(1 - (player.wardTimer || 0) / Math.max(0.01, player.wardCd || WARD_CD), 0, 1);
    const powers = [
      {
        name: 'PHASE DASH', key: 'SPACE', color: '#3df5ff', pct: dashPct,
        status: (player.dashTimer || 0) > 0 ? `${player.dashTimer.toFixed(1)}s` : 'READY',
        desc: 'Burst forward and phase through danger.',
        icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 2 5 13h6l-1 9 8-12h-6l1-8Z"/></svg>',
      },
      {
        name: 'PULSE NOVA', key: 'Q', color: '#ff45d8', pct: novaPct,
        status: (player.novaTimer || 0) > 0 ? `${player.novaTimer.toFixed(1)}s` : 'READY',
        desc: 'EMP ring damages, shoves and deletes enemy fire.',
        icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3"/></svg>',
      },
      {
        name: 'AEGIS WARD', key: 'E', color: '#b6ff5c', pct: wardPct,
        status: (player.wardTime || 0) > 0 ? `ACTIVE ${player.wardTime.toFixed(1)}s` : (player.wardTimer || 0) > 0 ? `${player.wardTimer.toFixed(1)}s` : 'READY',
        desc: 'Energy shield that absorbs shots and contact damage.',
        icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 4 5.5v6.3c0 4.6 3.2 8.2 8 10.2 4.8-2 8-5.6 8-10.2V5.5L12 2Z"/><path d="m8.8 12 2.2 2.2 4.4-4.4"/></svg>',
      },
      {
        name: 'PURGE WARHEAD', key: 'F', color: '#ffd23f', pct: clamp(charge / Math.max(1, goal), 0, 1),
        status: charge >= goal ? 'ARMED · READY' : `${Math.floor(charge)} / ${goal}`,
        desc: 'At 350 charge: vaporize every hostile and jump to the next wave.',
        icon: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="2.2"/><path d="M12 2v5.5M12 16.5V22M2 12h5.5M16.5 12H22"/><circle cx="12" cy="12" r="8.2"/></svg>',
      },
    ];
    ui.treePowers.innerHTML = powers.map((p) => (
      `<div class="tree-power" style="--power-color:${p.color}">` +
        `<span class="tree-power-icon">${p.icon}</span>` +
        `<div class="tree-power-copy"><span class="tree-power-top"><span class="tree-power-name">${p.name}</span><kbd>${p.key}</kbd></span>` +
        `<strong class="tree-power-status">${p.status}</strong><p>${p.desc}</p>` +
        `<i class="tree-power-meter"><b style="width:${(p.pct * 100).toFixed(0)}%"></b></i></div>` +
      `</div>`
    )).join('');

    ui.treeBoard.innerHTML = AUGMENT_BRANCHES.map((branch) => {
      const list = UPGRADES.filter((u) => u.branch === branch.id);
      const nodes = list.map((u) => {
        const stack = Math.max(0, owned[u.id] || 0);
        const reqOk = !u.requires || u.requires(owned);
        const state = stack > 0 ? 'installed' : reqOk ? 'available' : 'locked';
        let pips = '';
        for (let k = 0; k < u.max; k++) pips += `<i class="${k < stack ? 'on' : ''}"></i>`;
        const stateLabel = stack > 0 ? `INSTALLED ${stack}/${u.max}` : reqOk ? 'AVAILABLE' : 'LOCKED';
        const req = u.requires ? `<span class="tree-node-req">${reqOk ? 'LINK' : 'REQ'} · ${u.reqText}</span>` : '';
        return `<div class="tree-node ${state}" style="--node-color:${u.color}">` +
          `<div class="tree-node-top"><span class="tree-node-icon">${u.icon}</span><span class="tree-node-tier">T${u.tier || 1}</span></div>` +
          `<strong class="tree-node-name">${u.name}</strong>` +
          `<p class="tree-node-desc">${u.desc}</p>` +
          `<div class="tree-node-foot"><span class="tree-pips" aria-hidden="true">${pips}</span><span class="tree-node-state">${stateLabel}</span></div>` +
          req +
        `</div>`;
      }).join('');
      return `<section class="tree-branch" style="--branch-color:${branch.color}">` +
        `<header class="tree-branch-head"><span class="tree-branch-code">${branch.code}</span>` +
        `<div><h3>${branch.name}</h3><p>${branch.hint}</p></div></header>` +
        `<div class="tree-branch-nodes">${nodes}</div>` +
      `</section>`;
    }).join('');

    const installed = Object.values(owned).reduce((a, b) => a + (Number(b) || 0), 0);
    if (ui.treeSub) {
      ui.treeSub.textContent = `${game.mode === 'coop' ? 'Co-op link' : 'Pilot'} level ${player.level || 1} · ${installed} augment${installed === 1 ? '' : 's'} installed · deeper tiers unlock as you level up.`;
    }
  }

  function openTree(returnTo) {
    treeReturn = returnTo === 'levelup' ? 'levelup' : 'pause';
    Sound.resume();
    Sound.play('ui');
    renderTree();
    setState('tree');
    showScreen('tree');
  }

  function closeTree() {
    if (game.state !== 'tree') return;
    Sound.play('ui');
    if (treeReturn === 'levelup' && game.mode !== 'coop') {
      setState('levelup');
      showScreen('levelup');
    } else {
      setState('paused');
      showScreen('pause');
      renderPauseContracts();
    }
  }

  function openPause() {
    if (game.state !== 'playing') return;
    if (game.mode === 'coop' && coop.levelUpOpen) return;
    mouse.down = false;
    resetAllSticks();
    Sound.play('ui');
    setState('paused');
    showScreen('pause');
    renderPauseContracts();
    if (ui.pauseControls) ui.pauseControls.innerHTML = game.mode === 'ranked' ? RANKED_PAUSE_HINT : DEFAULT_PAUSE_HINT;
    const coopMode = game.mode === 'coop';
    const resumeSpan = ui.btnResume ? ui.btnResume.querySelector('span') : null;
    const pauseEyebrow = ui.screenPause ? ui.screenPause.querySelector('.eyebrow') : null;
    if (pauseEyebrow) pauseEyebrow.innerHTML = '<span class="eyebrow-dot"></span>' + (coopMode ? 'SQUAD LINK ACTIVE' : 'SIMULATION HALTED');
    if (ui.pauseTitle) ui.pauseTitle.textContent = coopMode ? 'SQUAD MENU' : 'PAUSED';
    if (ui.pauseSub) ui.pauseSub.textContent = coopMode ? 'The shared adventure keeps running while this menu is open. Your pilot holds position.' : 'Take a breath. The swarm will wait.';
    if (resumeSpan) resumeSpan.textContent = coopMode ? 'BACK TO ADVENTURE' : 'RESUME RUN';
    const restartBtn = ui.btnRestartPause;
    const quitBtn = ui.btnQuit;
    if (coopMode) {
      restartBtn.hidden = true;
      quitBtn.textContent = 'LEAVE ADVENTURE';
    } else if (game.mode === 'ranked') {
      restartBtn.hidden = true;
      quitBtn.textContent = 'FORFEIT DUEL';
    } else if (game.mode === 'planet') {
      restartBtn.hidden = false;
      restartBtn.textContent = 'RESTART LEVEL';
      quitBtn.textContent = 'LEAVE LEVEL';
    } else {
      restartBtn.hidden = false;
      restartBtn.textContent = 'RESTART RUN';
      quitBtn.textContent = 'QUIT TO MENU';
    }
  }

  function resumeGame() {
    if (game.state !== 'paused') return;
    Sound.resume();
    Sound.play('ui');
    setState('playing');
    showScreen(null);
    mouse.overUI = false;
    resetAllSticks();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    if (game.mode === 'coop' && coop.pendingLevelUp) {
      const msg = coop.pendingLevelUp;
      coop.pendingLevelUp = null;
      openCoopLevelUp(msg);
      return;
    }
    focusGameInput();
    lastFrame = performance.now();
  }

  function goMenu() {
    Sound.resume();
    Sound.play('ui');
    refreshDailyIfNeeded();
    newRun('endless');
    setBodyMode('menu');
    setState('menu');
    showScreen('menu');
    ui.menuBest.textContent = padScore(bestScore);
    renderDailyUI();
    updateFrameUi();
    renderMenuMeta();
    refreshAccountUi();
    menuTime = 0;
    mouse.down = false;
    input.keys.clear();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    lastFrame = performance.now();
  }

  /* ───────────────────────────── Online, account and mode screens ───────────────────────────── */

  let accountBusy = false;
  let accountNeedsProfile = false;
  let rankedBusy = false;
  let leaderboardReturn = 'menu';
  const boardCache = { power: null, rating: null };
  const boardLoading = { power: false, rating: false };
  const boardFailed = { power: false, rating: false };

  function renderResultScreen(cfg) {
    const card = ui.screenResult.querySelector('.modal-result');
    if (card) {
      card.classList.toggle('good', !!cfg.win);
      card.style.setProperty('--result-accent', cfg.accent || '#ff4d6d');
    }
    ui.resultKicker.innerHTML = '<span class="eyebrow-dot"></span>' + escHtml(cfg.kicker || '// REPORT');
    ui.resultTitle.textContent = cfg.title || '';
    ui.resultSub.textContent = cfg.sub || '';
    ui.resultStats.innerHTML = (cfg.stats || []).map((s) => (
      `<div class="result-stat"><span>${escHtml(s.label)}</span><strong${s.tone ? ` class="tone-${s.tone}"` : ''}>${escHtml(s.value)}</strong></div>`
    )).join('');
    ui.resultNote.hidden = !cfg.note;
    ui.resultNote.textContent = cfg.note || '';
    ui.resultActions.hidden = !(cfg.actions && cfg.actions.length);
    ui.resultActions.innerHTML = (cfg.actions || []).map((a) => (
      `<button class="btn ${a.primary ? 'btn-primary' : 'btn-ghost'}" type="button" data-result-action="${escHtml(a.action)}"><span>${escHtml(a.label)}</span></button>`
    )).join('');
    ui.screenResult.scrollTop = 0;
  }

  function handleResultAction(action) {
    Sound.resume();
    Sound.play('ui');
    if (action === 'planet-next') {
      if (lastResult && lastResult.nextLevel) startPlanetLevel(lastResult.nextLevel.planet, lastResult.nextLevel.level);
    } else if (action === 'planet-retry') {
      if (lastResult) startPlanetLevel(lastResult.planet, lastResult.level);
    } else if (action === 'open-planets') {
      const p = lastResult && lastResult.planet ? lastResult.planet : selectedPlanet;
      const lv = lastResult && lastResult.nextLevel ? lastResult.nextLevel.level : null;
      openPlanetsScreen(p, lv);
    } else if (action === 'duel-again') {
      openRankedScreen();
      findRankedFight();
    } else if (action === 'open-ranked') {
      openRankedScreen();
    } else if (action === 'coop-hub') {
      leaveCoopResultToHub();
    } else if (action === 'menu') {
      if (game.mode === 'coop' && window.NeonNet) {
        const p = window.NeonNet.leaveRoom();
        if (p && p.catch) p.catch(() => {});
      }
      goMenu();
    }
  }

  function quitFromPause() {
    if (game.mode === 'coop') {
      leaveCoopToHub();
      return;
    }
    if (game.mode === 'ranked' && game.duel && !game.duel.ended) {
      finishDuel(false, 'forfeit');
      return;
    }
    if (game.mode === 'planet') {
      saveCampaignLocal();
      queueCloudSync(true);
    }
    goMenu();
  }

  async function syncCloudNow() {
    if (!online.user || !window.NeonOnline) return;
    try {
      const profile = await window.NeonOnline.syncProfile(campaignSavePayload(), settings.frame);
      if (profile) {
        online.profile = profile;
        refreshAccountUi();
      }
    } catch (err) { /* keep playing, sync again on the next change */ }
  }

  function queueCloudSync(immediate = false) {
    if (!online.user) return;
    if (syncTimer) { window.clearTimeout(syncTimer); syncTimer = 0; }
    if (immediate) {
      syncCloudNow();
      return;
    }
    syncTimer = window.setTimeout(() => {
      syncTimer = 0;
      syncCloudNow();
    }, 1400);
  }

  function applyProfileToCampaign(profile) {
    if (!profile) return;
    const next = sanitizeCampaign({
      ...(profile.save || {}),
      credits: profile.credits != null ? profile.credits : (profile.save && profile.save.credits),
      rating: profile.rating,
      wins: profile.wins,
      losses: profile.losses,
    });
    campaign = next;
    selectedPlanet = clamp(selectedPlanet || campaign.planet, 1, PLANETS.length);
    selectedLevel = clamp((campaign.progress[selectedPlanet] || 0) + 1, 1, 5);
    saveCampaignLocal();
  }

  function renderMenuMeta() {
    if (ui.menuBest) ui.menuBest.textContent = padScore(bestScore);
    const pinfo = planetById(campaign.planet);
    const nextLv = Math.min(5, (campaign.progress[campaign.planet] || 0) + 1);
    if (ui.modePlanetsSub) ui.modePlanetsSub.textContent = `${pinfo.name} · Level ${nextLv}`;
    if (ui.modeRankedSub) ui.modeRankedSub.textContent = `Rating ${campaign.rating} · ${formatScore(campaign.credits)} CR`;
    if (ui.modeEndlessSub) ui.modeEndlessSub.textContent = `Best ${padScore(bestScore)}`;
    if (ui.planetsCredits) ui.planetsCredits.textContent = formatScore(campaign.credits);
    if (ui.rankedCredits) ui.rankedCredits.textContent = formatScore(campaign.credits);
  }

  function syncAccountModal() {
    if (!ui.accountForms) return;
    const signed = !!(online.user && online.profile);
    ui.accountForms.hidden = signed;
    ui.accountSigned.hidden = !signed;
    if (signed) {
      ui.accountTitle.textContent = 'PILOT LINKED';
      ui.accountSub.textContent = 'Your ship, credits and rank are saved online.';
      ui.accountPilot.textContent = online.profile.pilot_name;
      ui.accountSyncNote.textContent = `Cloud save active · Rating ${campaign.rating} · Power ${shipPower()}`;
    } else {
      ui.accountTitle.textContent = 'PILOT ACCOUNT';
      ui.accountSub.textContent = accountMode === 'signup'
        ? 'Create an account to save your ship, credits and rank online.'
        : 'Sign in to load your cloud save and leaderboard rank.';
    }
  }

  function refreshAccountUi() {
    const signed = !!(online.user && online.profile);
    const pname = signed ? online.profile.pilot_name : 'Guest pilot';
    if (ui.accountDot) ui.accountDot.classList.toggle('online', signed);
    if (ui.accountKicker) ui.accountKicker.textContent = signed ? 'ONLINE PILOT' : 'GUEST PILOT';
    if (ui.accountName) ui.accountName.textContent = signed ? `${pname} · ${formatScore(campaign.credits)} CR` : 'Local save only';
    if (ui.btnAccount) ui.btnAccount.querySelector('span').textContent = signed ? 'ACCOUNT' : 'SIGN IN';
    for (const btn of [ui.btnPlanetsAccount, ui.btnRankedAccount]) {
      if (btn) btn.querySelector('span').textContent = signed ? pname.toUpperCase() : 'SIGN IN';
    }
    if (ui.planetsCredits) ui.planetsCredits.textContent = formatScore(campaign.credits);
    if (ui.rankedCredits) ui.rankedCredits.textContent = formatScore(campaign.credits);
    syncAccountModal();
    renderMenuMeta();
  }

  function showAccountError(msg) {
    ui.accountError.textContent = msg || '';
    ui.accountError.hidden = !msg;
  }

  function setAccountTab(tab) {
    accountMode = tab === 'signup' ? 'signup' : 'signin';
    if (accountMode === 'signin') accountNeedsProfile = false;
    const signup = accountMode === 'signup';
    ui.tabSignin.classList.toggle('selected', !signup);
    ui.tabSignup.classList.toggle('selected', signup);
    ui.tabSignin.setAttribute('aria-selected', String(!signup));
    ui.tabSignup.setAttribute('aria-selected', String(signup));
    ui.fieldPilot.hidden = !signup;
    ui.accPassword.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    ui.btnAccountSubmit.querySelector('span').textContent = accountNeedsProfile ? 'FINISH SETUP' : signup ? 'CREATE ACCOUNT' : 'SIGN IN';
    showAccountError('');
    syncAccountModal();
  }

  function openAccountModal(returnState) {
    accountReturn = returnState && returnState !== 'account' ? returnState : 'menu';
    accountNeedsProfile = false;
    setAccountTab('signin');
    ui.accPassword.value = '';
    showAccountError('');
    Sound.resume();
    Sound.play('ui');
    setState('account');
    showScreen('account');
    focusAccountFirstField();
  }

  function focusAccountFirstField() {
    if (online.user && online.profile) return;
    const field = accountMode === 'signup' ? ui.accName : ui.accEmail;
    try { field.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
  }

  function closeAccountModal() {
    Sound.play('ui');
    const ret = accountReturn || 'menu';
    if (ret === 'planets') {
      setState('planets');
      showScreen('planets');
      renderPlanetScreen();
    } else if (ret === 'ranked') {
      setState('ranked');
      showScreen('ranked');
      renderRankedScreen();
    } else if (ret === 'squad') {
      setState('squad');
      showScreen('coop');
      if (ui.screenCoop) ui.screenCoop.scrollTop = 0;
      if (window.NeonNet && window.NeonNet.openHub) window.NeonNet.openHub();
    } else {
      setState('menu');
      showScreen('menu');
      renderMenuMeta();
    }
    refreshAccountUi();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  async function submitAccountForm(ev) {
    if (ev) ev.preventDefault();
    if (accountBusy) return;
    showAccountError('');
    if (!window.NeonOnline) {
      showAccountError('Online services are not available right now.');
      return;
    }
    const email = ui.accEmail.value.trim();
    const password = ui.accPassword.value;
    const name = ui.accName.value.trim();
    const signup = accountMode === 'signup';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { showAccountError('Enter a valid email address.'); return; }
    if (password.length < 6) { showAccountError('Password must be at least 6 characters.'); return; }
    if (signup && !/^[A-Za-z0-9_ .-]{2,18}$/.test(name)) {
      showAccountError('Pilot name must be 2 to 18 letters, numbers, spaces, dots, dashes or underscores.');
      return;
    }
    accountBusy = true;
    const span = ui.btnAccountSubmit.querySelector('span');
    const oldLabel = span.textContent;
    span.textContent = accountNeedsProfile ? 'SAVING...' : signup ? 'CREATING...' : 'SIGNING IN...';
    ui.btnAccountSubmit.disabled = true;
    try {
      let profile = null;
      if (accountNeedsProfile && online.user) {
        profile = await window.NeonOnline.createProfile(name, campaignSavePayload(), settings.frame);
        accountNeedsProfile = false;
      } else if (signup) {
        profile = await window.NeonOnline.signUp(email, password, name, campaignSavePayload(), settings.frame);
      } else {
        const res = await window.NeonOnline.signIn(email, password);
        if (res.needsProfile) {
          accountNeedsProfile = true;
          setAccountTab('signup');
          accountNeedsProfile = true;
          ui.btnAccountSubmit.querySelector('span').textContent = 'FINISH SETUP';
          showAccountError('Pick a pilot name to finish setting up this account.');
          return;
        }
        profile = res.profile;
      }
      const st = window.NeonOnline.state();
      online.available = st.available;
      online.user = st.user;
      online.profile = profile || st.profile;
      applyProfileToCampaign(online.profile);
      Sound.play('upgrade');
      refreshAccountUi();
      syncAccountModal();
      const ret = accountReturn || 'menu';
      if (ret === 'planets') { setState('planets'); showScreen('planets'); renderPlanetScreen(); }
      else if (ret === 'ranked') { setState('ranked'); showScreen('ranked'); renderRankedScreen(); loadLeaderboard('power', true); loadLeaderboard('rating', true); }
      else if (ret === 'squad') {
        setState('squad');
        showScreen('coop');
        if (ui.screenCoop) ui.screenCoop.scrollTop = 0;
        if (window.NeonNet && window.NeonNet.openHub) window.NeonNet.openHub();
      } else { setState('menu'); showScreen('menu'); renderMenuMeta(); }
      const pilot = online.profile ? online.profile.pilot_name : 'Pilot';
      showToast('PILOT LINKED', pilot, 'Cloud saves and online rank are active.', '#3df5ff', 2800);
    } catch (err) {
      showAccountError(err && err.message ? err.message : 'Could not complete that request. Try again.');
    } finally {
      accountBusy = false;
      ui.btnAccountSubmit.disabled = false;
      if (span) span.textContent = accountNeedsProfile ? 'FINISH SETUP' : accountMode === 'signup' ? 'CREATE ACCOUNT' : 'SIGN IN';
    }
  }

  async function doAccountSignOut() {
    if (!window.NeonOnline) return;
    try { await window.NeonOnline.signOut(); } catch (err) { /* ignore */ }
    online.user = null;
    online.profile = null;
    accountNeedsProfile = false;
    refreshAccountUi();
    syncAccountModal();
    Sound.play('ui');
    showToast('SIGNED OUT', 'Playing as guest', 'Your cloud save stays safe online.', '#8da3c8', 2600);
  }

  async function initOnline() {
    if (!window.NeonOnline) {
      online.available = false;
      refreshAccountUi();
      return;
    }
    window.NeonOnline.onChange((st) => {
      online.available = st.available;
      online.user = st.user;
      online.profile = st.profile;
      refreshAccountUi();
    });
    try {
      const st = await window.NeonOnline.init();
      online.available = st.available;
      online.user = st.user;
      online.profile = st.profile;
      if (st.profile) applyProfileToCampaign(st.profile);
      refreshAccountUi();
      if (game && game.state === 'menu') renderMenuMeta();
    } catch (err) {
      online.available = false;
      refreshAccountUi();
    }
  }

  /* Planet map */

  function openPlanetsScreen(planet, level) {
    Sound.resume();
    Sound.play('ui');
    const p = clamp(Number(planet) || selectedPlanet || campaign.planet, 1, PLANETS.length);
    selectedPlanet = p;
    const cleared = Math.min(5, campaign.progress[p] || 0);
    const nextDefault = Math.min(5, cleared + 1);
    const wanted = level == null ? nextDefault : clamp(Number(level) || 1, 1, 5);
    selectedLevel = p <= campaign.planet ? wanted : 1;
    setBodyMode('menu');
    setState('planets');
    showScreen('planets');
    renderPlanetScreen();
    refreshAccountUi();
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  function buyUpgrade(id) {
    const def = SHIP_UPGRADES.find((u) => u.id === id);
    if (!def) return;
    const lvl = campaign.upgrades[id] || 0;
    if (lvl >= def.max) return;
    const cost = shipUpgradeCost(def, lvl);
    if (campaign.credits < cost) { Sound.play('ui'); return; }
    campaign.credits -= cost;
    campaign.upgrades[id] = lvl + 1;
    saveCampaignLocal();
    queueCloudSync(true);
    Sound.init();
    Sound.resume();
    Sound.play('upgrade');
    renderPlanetScreen();
    refreshAccountUi();
  }

  function planetArtMarkup() {
    return `<span class="pa-body"><i class="pa-tex"></i><i class="pa-cloud"></i><i class="pa-crack"></i><i class="pa-core"></i></span>` +
      `<span class="pa-atmo"></span><span class="pa-ring"></span><span class="pa-ring pa-ring-2"></span>` +
      `<span class="pa-orbit"><i></i><i></i><i></i></span>`;
  }

  function renderPlanetScreen() {
    if (!ui.screenPlanets) return;
    const sel = clamp(selectedPlanet, 1, PLANETS.length);
    const pinfo = planetById(sel);
    const unlockedPlanet = sel <= campaign.planet;
    const cleared = unlockedPlanet ? Math.min(5, campaign.progress[sel] || 0) : 0;
    const maxLevel = unlockedPlanet ? Math.min(5, cleared + 1) : 0;
    if (selectedLevel > maxLevel) selectedLevel = Math.max(1, maxLevel);
    selectedLevel = clamp(selectedLevel, 1, 5);
    const levelAvailable = unlockedPlanet && selectedLevel <= maxLevel;
    const board = ui.screenPlanets.querySelector ? ui.screenPlanets.querySelector('.planet-board') : null;
    if (board) {
      board.style.setProperty('--p-color', pinfo.color);
      board.style.setProperty('--p-glow', pinfo.glow);
      board.style.setProperty('--p-accent', pinfo.accent);
      board.dataset.planet = pinfo.slug;
    }

    ui.planetsCredits.textContent = formatScore(campaign.credits);
    ui.planetOrbs.innerHTML = PLANETS.map((p) => {
      const unlocked = p.id <= campaign.planet;
      const done = unlocked && (campaign.progress[p.id] || 0) >= 5;
      const prog = unlocked ? (campaign.progress[p.id] || 0) : 0;
      const cls = `planet-orb p-${p.slug}${p.id === sel ? ' selected' : ''}${unlocked ? '' : ' locked'}${done ? ' done' : ''}`;
      let pips = '';
      for (let k = 1; k <= 5; k++) pips += `<i class="${k <= prog ? 'on' : ''}"></i>`;
      return `<button class="${cls}" type="button" data-planet="${p.id}" style="--p-color:${p.color};--p-glow:${p.glow};--p-accent:${p.accent}">` +
        `<span class="orb-visual planet-art p-${p.slug}">${planetArtMarkup()}</span>` +
        `<span class="orb-copy"><small>PLANET 0${p.id} <b>T-${p.threat}</b></small><strong>${escHtml(p.name)}</strong>` +
        `<span class="orb-pips" aria-hidden="true">${pips}</span>` +
        `<em>${!unlocked ? 'SIGNAL LOST' : done ? 'CONQUERED' : `${prog} / 5 CLEARED`}</em></span>` +
        `</button>`;
    }).join('');

    const bossName = (ENEMY_TYPES[pinfo.boss] || ENEMY_TYPES.boss).name;
    const threatText = ['', '', '', 'ELEVATED', 'SEVERE', 'APOCALYPTIC'][clamp(pinfo.threat || 3, 1, 5)] || 'SEVERE';
    let threatPips = '';
    for (let k = 1; k <= 5; k++) threatPips += `<i class="${k <= (pinfo.threat || 3) ? 'on' : ''}"></i>`;
    ui.planetInfo.innerHTML =
      `<div class="planet-hero p-${pinfo.slug}" style="--p-color:${pinfo.color};--p-glow:${pinfo.glow};--p-accent:${pinfo.accent}">` +
        `<div class="planet-hero-stage" aria-hidden="true">` +
          `<span class="hero-scan"></span>` +
          `<div class="planet-hero-orb planet-art p-${pinfo.slug}">${planetArtMarkup()}</div>` +
        `</div>` +
        `<div class="planet-hero-copy">` +
          `<span class="eyebrow">PLANET 0${pinfo.id} <span class="eyebrow-id">// ${unlockedPlanet ? (cleared >= 5 ? 'CONQUERED' : `${cleared} OF 5 CLEARED`) : 'SIGNAL LOCKED'}</span></span>` +
          `<h3>${escHtml(pinfo.name)}</h3>` +
          `<p class="planet-sub">${escHtml(pinfo.subtitle)} <b>// ${escHtml(pinfo.hazard)}</b></p>` +
          `<p class="planet-desc">${escHtml(pinfo.desc)}</p>` +
          `<div class="planet-meta-row">` +
            `<span class="planet-threat"><small>THREAT</small><span class="intel-pips" aria-hidden="true">${threatPips}</span><b>${threatText}</b></span>` +
            `<span class="planet-boss-tag">FINAL BOSS: ${escHtml(bossName)}</span>` +
            `<span class="planet-atmo-tag">ATMO: ${escHtml(pinfo.atmo)}</span>` +
          `</div>` +
        `</div>` +
      `</div>`;

    ui.planetLevels.innerHTML = [1, 2, 3, 4, 5].map((lv) => {
      const done = unlockedPlanet && lv <= cleared;
      const next = unlockedPlanet && lv === maxLevel && cleared < 5;
      const available = unlockedPlanet && lv <= maxLevel;
      const isBoss = lv === 5;
      const cls = `planet-level${lv === selectedLevel ? ' selected' : ''}${done ? ' cleared' : ''}${next ? ' next' : ''}${isBoss ? ' boss' : ''}${available ? '' : ' locked'}`;
      const stateLabel = !unlockedPlanet ? 'LOCKED' : done ? 'CLEARED' : next ? 'NEXT UP' : available ? 'REPLAY' : 'LOCKED';
      return `<button class="${cls}" type="button" data-level="${lv}" ${available ? '' : 'disabled'} aria-label="Level ${lv} ${stateLabel}">` +
        `<span class="level-node">${done ? '✓' : isBoss ? 'B' : lv}</span>` +
        `<span class="level-copy"><strong>${isBoss ? 'BOSS' : 'LEVEL ' + lv}</strong><small>${stateLabel}</small></span>` +
        `</button>`;
    }).join('');

    const launchSpan = ui.btnPlanetLaunch.querySelector('span');
    if (!unlockedPlanet) {
      launchSpan.textContent = 'PLANET LOCKED';
      ui.btnPlanetLaunch.disabled = true;
      const prev = planetById(Math.max(1, pinfo.id - 1));
      ui.planetHint.textContent = `Clear ${prev.name} to unlock this planet.`;
    } else {
      const lvDone = selectedLevel <= cleared;
      launchSpan.textContent = selectedLevel === 5 ? (lvDone ? 'REPLAY BOSS' : 'FIGHT BOSS') : lvDone ? `REPLAY LEVEL ${selectedLevel}` : `LAUNCH LEVEL ${selectedLevel}`;
      ui.btnPlanetLaunch.disabled = !levelAvailable;
      ui.planetHint.textContent = selectedLevel === 5
        ? `Final level. Beat ${bossName.replace(/^THE /, '')} to unlock ${pinfo.id < PLANETS.length ? planetById(pinfo.id + 1).name : 'the end of the campaign'}.`
        : 'Clear 3 waves to finish the level. Replay cleared levels any time to farm credits.';
    }

    const ship = buildShipSnapshot(settings.frame, campaign.upgrades);
    const frameDef = FRAMES[ship.frame] || FRAMES.vanguard;
    ui.shipBayTitle.textContent = frameDef.name;
    ui.shipPower.textContent = String(ship.power);
    ui.shipStats.innerHTML =
      `<span><small>HULL</small><b>${ship.maxHp}</b></span>` +
      `<span><small>DAMAGE</small><b>${ship.damage}</b></span>` +
      `<span><small>FIRE RATE</small><b>${ship.fireRate}/s</b></span>` +
      `<span><small>SPEED</small><b>${ship.speed}</b></span>` +
      `<span><small>DASH</small><b>${ship.dashCd}s</b></span>`;
    ui.shipUpgradeList.innerHTML = SHIP_UPGRADES.map((def) => {
      const lvl = campaign.upgrades[def.id] || 0;
      const maxed = lvl >= def.max;
      const cost = shipUpgradeCost(def, lvl);
      const afford = campaign.credits >= cost;
      const pct = (lvl / def.max) * 100;
      return `<div class="ship-upgrade${maxed ? ' maxed' : ''}" style="--u-color:${def.color}">` +
        `<div class="su-head"><span class="su-name">${escHtml(def.name)}</span><span class="su-level">LV ${lvl} / ${def.max}</span></div>` +
        `<p class="su-desc">${escHtml(def.desc)}</p>` +
        `<i class="su-bar"><b style="width:${pct.toFixed(0)}%"></b></i>` +
        `<button class="btn btn-ghost su-buy" type="button" data-buy="${def.id}" ${maxed || !afford ? 'disabled' : ''}>` +
          `<span>${maxed ? 'MAXED' : `UPGRADE · ${formatScore(cost)} CR`}</span>` +
        `</button>` +
        `</div>`;
    }).join('');
    refreshAccountUi();
  }

  /* Ranked lobby and leaderboard */

  function localBoardRows(sort) {
    const rows = BOT_PILOTS.map((bot) => {
      const ship = buildShipSnapshot(bot.frame, bot.upgrades);
      const wins = Math.max(0, Math.floor((bot.rating - 700) / 20));
      const losses = Math.max(0, Math.floor((1300 - bot.rating) / 25));
      return { id: bot.id, pilot_name: bot.pilot_name, power: ship.power, rating: bot.rating, wins, losses, planet: 1, level: 1, frame: bot.frame, is_bot: true };
    });
    const signed = !!(online.user && online.profile);
    rows.push({
      id: 'local-pilot', pilot_name: signed ? online.profile.pilot_name : 'You (guest)',
      power: shipPower(), rating: campaign.rating, wins: campaign.wins, losses: campaign.losses,
      planet: campaign.planet, level: Math.min(5, (campaign.progress[campaign.planet] || 0) + 1), frame: settings.frame, is_bot: false,
    });
    rows.sort((a, b) => sort === 'rating' ? (b.rating - a.rating || b.power - a.power) : (b.power - a.power || b.rating - a.rating));
    return rows.map((r, i) => ({ ...r, rank: i + 1 }));
  }

  function getBoardRows(sort) {
    const s = sort === 'rating' ? 'rating' : 'power';
    if (Array.isArray(boardCache[s]) && boardCache[s].length && !boardFailed[s]) return boardCache[s];
    return localBoardRows(s);
  }

  function ratingTitle(rating) {
    if (rating >= 1450) return 'GRID CHAMPION';
    if (rating >= 1300) return 'STAR BREAKER';
    if (rating >= 1150) return 'VOID CHALLENGER';
    if (rating >= 1020) return 'ARENA REGULAR';
    return 'SCRAPYARD ROOKIE';
  }

  function openRankedScreen() {
    Sound.resume();
    Sound.play('ui');
    setBodyMode('menu');
    setState('ranked');
    showScreen('ranked');
    renderRankedScreen();
    refreshAccountUi();
    loadLeaderboard('power', true);
    loadLeaderboard('rating', true);
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  function renderRankedMiniBoard() {
    if (!ui.rankedMiniBoard) return;
    const rows = getBoardRows('power').slice(0, 5);
    if (boardLoading.power && !boardCache.power) {
      ui.rankedMiniBoard.innerHTML = '<p class="board-empty">Loading standings...</p>';
      return;
    }
    const me = (online.user && online.profile) ? online.profile.pilot_name : null;
    ui.rankedMiniBoard.innerHTML = `<div class="mini-row mini-head"><span>#</span><span>PILOT</span><span>POWER</span><span>RATING</span></div>` +
      rows.map((r) => `<div class="mini-row${me && r.pilot_name === me ? ' me' : ''}"><span>${r.rank}</span><span>${escHtml(r.pilot_name)}${r.is_bot ? ' <i>AI</i>' : ''}</span><span>${r.power}</span><span>${r.rating}</span></div>`).join('') +
      (boardFailed.power ? '<p class="board-empty">Offline standings shown.</p>' : '');
  }

  function renderRankedScreen() {
    if (!ui.screenRanked) return;
    const affordable = RANKED_STAKES.filter((s) => campaign.credits >= s);
    if (!affordable.includes(rankedStake)) rankedStake = affordable.length ? affordable[affordable.length - 1] : RANKED_STAKES[0];
    ui.rankedCredits.textContent = formatScore(campaign.credits);
    ui.rankedRating.textContent = String(campaign.rating);
    ui.rankedRecord.textContent = `${campaign.wins} WINS · ${campaign.losses} LOSSES`;
    ui.rankedRankTitle.textContent = ratingTitle(campaign.rating);
    ui.stakeOptions.innerHTML = RANKED_STAKES.map((s) => {
      const can = campaign.credits >= s;
      return `<button class="stake-btn${s === rankedStake ? ' selected' : ''}" type="button" role="radio" aria-checked="${s === rankedStake}" data-stake="${s}" ${can ? '' : 'disabled'}>` +
        `<strong>${s}</strong><span>CREDITS</span></button>`;
    }).join('');
    ui.stakeDesc.textContent = `Stake ${rankedStake} credits. Win and you get ${rankedStake * 2} back plus rating. Lose and the ${rankedStake} credit stake stays in the arena.`;
    const ship = buildShipSnapshot(settings.frame, campaign.upgrades);
    const frameDef = FRAMES[ship.frame] || FRAMES.vanguard;
    ui.rankedShip.innerHTML =
      `<div class="ranked-ship-head"><span class="eyebrow">YOUR DUEL SHIP</span><strong style="color:${frameDef.color}">${escHtml(frameDef.name)}</strong><small>POWER ${ship.power}</small></div>` +
      `<div class="ranked-ship-stats">` +
        `<span><small>HULL</small><b>${ship.maxHp * 10}</b></span>` +
        `<span><small>DAMAGE</small><b>${ship.damage}</b></span>` +
        `<span><small>FIRE RATE</small><b>${ship.fireRate}/s</b></span>` +
        `<span><small>SPEED</small><b>${ship.speed}</b></span>` +
        `<span><small>DASH</small><b>${ship.dashCd}s</b></span>` +
      `</div>` +
      `<p class="ranked-ship-note">Hull is scaled x10 for duels. Change your Pilot Frame on the main menu and upgrade the ship in Planets.</p>`;
    const canFight = campaign.credits >= 50 && !rankedBusy;
    ui.btnRankedFight.disabled = !canFight;
    ui.btnRankedFight.querySelector('span').textContent = campaign.credits < 50 ? 'NEED 50 CREDITS' : rankedBusy ? 'SEARCHING...' : `FIND DUEL · ${rankedStake} CR`;
    const signed = !!(online.user && online.profile);
    ui.rankedGuestNote.textContent = campaign.credits < 50
      ? 'You need at least 50 credits to stake a duel. Earn credits in Planets first.'
      : signed
        ? 'Online matchmaking is on. You will face a real pilot\'s saved ship when one is close to your rating, with sparring AI as backup.'
        : 'Playing as guest. Duel rating and credits save on this device. Sign in to join the online leaderboard and face other pilots.';
    renderRankedMiniBoard();
  }

  async function findRankedFight() {
    if (rankedBusy) return;
    const affordable = RANKED_STAKES.filter((s) => campaign.credits >= s);
    if (!affordable.includes(rankedStake)) {
      renderRankedScreen();
      return;
    }
    rankedBusy = true;
    if (ui.btnRankedFight) {
      ui.btnRankedFight.disabled = true;
      ui.btnRankedFight.querySelector('span').textContent = 'SEARCHING FOR OPPONENT...';
    }
    let raw = null;
    let isOnlineMatch = false;
    if (online.user && window.NeonOnline) {
      try {
        raw = await window.NeonOnline.findMatch(campaign.rating);
        isOnlineMatch = !!raw;
      } catch (err) {
        raw = null;
        isOnlineMatch = false;
      }
    }
    if (!raw) {
      const bot = localBotOpponent(campaign.rating);
      raw = { id: bot.id, pilot_name: bot.name, rating: bot.rating, power: bot.power, frame: bot.frame, ship: bot.ship, is_bot: true };
      isOnlineMatch = false;
    }
    rankedBusy = false;
    const started = startRankedDuel(raw, rankedStake, isOnlineMatch);
    if (!started) {
      ui.btnRankedFight.disabled = false;
      renderRankedScreen();
    }
  }

  async function loadLeaderboard(sort, force = false) {
    const s = sort === 'rating' ? 'rating' : 'power';
    if (!window.NeonOnline) {
      boardFailed[s] = true;
      renderLeaderboard();
      renderRankedMiniBoard();
      return;
    }
    if (!force && Array.isArray(boardCache[s]) && boardCache[s].length && !boardFailed[s]) {
      renderLeaderboard();
      renderRankedMiniBoard();
      return;
    }
    boardLoading[s] = true;
    renderLeaderboard();
    renderRankedMiniBoard();
    try {
      const rows = await window.NeonOnline.getLeaderboard(s);
      boardCache[s] = Array.isArray(rows) ? rows : [];
      boardFailed[s] = false;
    } catch (err) {
      boardFailed[s] = true;
    }
    boardLoading[s] = false;
    renderLeaderboard();
    renderRankedMiniBoard();
  }

  function openLeaderboard(fromState) {
    leaderboardReturn = fromState === 'ranked' ? 'ranked' : 'menu';
    Sound.resume();
    Sound.play('ui');
    setState('leaderboard');
    showScreen('leaderboard');
    renderLeaderboard();
    loadLeaderboard(leaderboardSort, true);
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  function closeLeaderboard() {
    Sound.play('ui');
    if (leaderboardReturn === 'ranked') {
      setState('ranked');
      showScreen('ranked');
      renderRankedScreen();
    } else {
      setState('menu');
      showScreen('menu');
      renderMenuMeta();
      refreshAccountUi();
    }
  }

  function renderLeaderboard() {
    if (!ui.screenLeaderboard) return;
    const tabs = ui.screenLeaderboard.querySelectorAll('.board-tab');
    for (const tab of tabs) {
      const on = tab.dataset.board === leaderboardSort;
      tab.classList.toggle('selected', on);
      tab.setAttribute('aria-selected', String(on));
    }
    const rows = getBoardRows(leaderboardSort);
    const me = (online.user && online.profile) ? online.profile.pilot_name : null;
    if (boardLoading[leaderboardSort] && !boardCache[leaderboardSort]) {
      ui.leaderboardList.innerHTML = '<p class="board-empty">Loading standings...</p>';
    } else {
      const head = leaderboardSort === 'rating'
        ? '<div class="leader-row leader-head"><span>#</span><span>PILOT</span><span>RATING</span><span>W / L</span><span>POWER</span></div>'
        : '<div class="leader-row leader-head"><span>#</span><span>PILOT</span><span>POWER</span><span>RATING</span><span>W / L</span></div>';
      const body = rows.slice(0, 60).map((r) => {
        const numA = leaderboardSort === 'rating' ? r.rating : r.power;
        const numB = leaderboardSort === 'rating' ? r.power : r.rating;
        return `<div class="leader-row${me && r.pilot_name === me ? ' me' : ''}${r.is_bot ? ' bot' : ''}">` +
          `<span class="leader-rank">${r.rank}</span>` +
          `<span class="leader-name">${escHtml(r.pilot_name)}${r.is_bot ? ' <i>AI</i>' : ''}${me && r.pilot_name === me ? ' <em>YOU</em>' : ''}</span>` +
          `<span>${numA}</span><span>${numB}</span><span>${r.wins} / ${r.losses}</span>` +
          `</div>`;
      }).join('');
      ui.leaderboardList.innerHTML = head + body;
    }
    let note = leaderboardSort === 'rating'
      ? 'Ranked rating comes from duels. Win to climb, lose and you drop.'
      : 'Power comes from permanent ship upgrades bought with credits in Planets.';
    if (boardFailed[leaderboardSort]) note += ' The arena is offline, so local standings are shown.';
    else if (!(online.user && online.profile)) note += ' Sign in to put your own name on the board.';
    ui.leaderboardNote.textContent = note;
  }

  /* ───────────────────────────── Augment selection ───────────────────────────── */

  function rollUpgrades() {
    const pool = UPGRADES.filter((u) => (player.up[u.id] || 0) < u.max && upgradeUnlocked(u, player.up));
    if (pool.length === 0) return [OVERCHARGE];
    shuffle(pool);
    return pool.slice(0, 3);
  }

  function upgradeCardsHtml(choices, stackOf) {
    return choices.map((u, i) => {
      const stack = Math.max(0, Number(stackOf(u, i)) || 0);
      const nextTier = Math.min(stack + 1, u.max);
      let pips = '';
      for (let k = 0; k < u.max; k++) pips += `<i class="pip${k < nextTier ? ' on' : ''}"></i>`;
      const tierLabel = stack > 0 ? `TIER ${nextTier} / ${u.max}` : `NEW // MAX ${u.max}`;
      const aria = `${u.name}: ${stripTags(u.desc)} ${stack > 0 ? `Upgrade to tier ${nextTier} of ${u.max}.` : `New augment, max tier ${u.max}.`}`;
      return `<button class="upgrade-card" type="button" data-index="${i}" data-branch="${u.branch || 'core'}" style="--accent:${u.color}" aria-label="${aria.replace(/"/g, '&quot;')}">` +
        `<div class="card-top"><span class="card-index">${pad(i + 1)}</span><span class="card-tag">${u.tag}</span></div>` +
        `<div class="card-icon">${u.icon}</div>` +
        `<h3 class="card-name">${u.name}</h3>` +
        `<p class="card-desc">${u.desc}</p>` +
        `<div class="card-foot"><div class="card-pips" aria-hidden="true">${pips}</div><span class="card-tier">${tierLabel}</span></div>` +
        `</button>`;
    }).join('');
  }

  function renderLevelUpChoices() {
    const choices = rollUpgrades();
    game.levelChoices = choices;
    const queued = Math.max(0, game.pendingLevelUps - 1);
    ui.levelupQueue.hidden = queued <= 0;
    ui.levelupQueue.textContent = queued > 0 ? `+${queued} MORE QUEUED` : '';
    ui.levelupSub.textContent = `Install one augment to continue. Level ${player.level} pilot`;
    ui.upgradeCards.innerHTML = upgradeCardsHtml(choices, (u) => player.up[u.id] || 0);
    ui.screenLevelup.scrollTop = 0;
  }

  function openLevelUp() {
    if (game.state !== 'playing' || game.pendingLevelUps <= 0) return;
    // Keep mouse.down as-is: keyboard picks resume fire immediately if the trigger is still held;
    // releasing the mouse or clicking a card naturally clears it via window pointerup.
    Sound.play('levelup');
    if (ui.btnTreeLevelup) ui.btnTreeLevelup.hidden = false;
    setState('levelup');
    showScreen('levelup');
    renderLevelUpChoices();
  }

  function chooseUpgrade(index) {
    if (game.mode === 'coop') { chooseCoopUpgradeByIndex(index); return; }
    if (game.state !== 'levelup') return;
    const u = game.levelChoices[index];
    if (!u) return;
    Sound.resume();
    u.apply(player);
    player.up[u.id] = (player.up[u.id] || 0) + 1;
    game.pendingLevelUps = Math.max(0, game.pendingLevelUps - 1);
    Sound.play('upgrade');

    addShockwave(player.x, player.y, 130, 0.45, '#3df5ff', 3);
    emit(player.x, player.y, 18, '#3df5ff', { speed: [80, 290], life: [0.25, 0.52], size: [1.2, 2.5], drag: 3, dotChance: 0.3 });

    if (game.pendingLevelUps > 0) {
      renderLevelUpChoices();
      return;
    }
    setState('playing');
    showScreen(null);
    mouse.overUI = false;
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
    focusGameInput();
    lastFrame = performance.now();
    syncHud(true);
  }

  /* ───────────────────────────── UI helpers ───────────────────────────── */

  function updateMuteUi() {
    const m = Sound.isMuted();
    ui.btnMute.setAttribute('aria-pressed', String(m));
    ui.btnMute.setAttribute('aria-label', m ? 'Unmute audio' : 'Mute audio');
    ui.btnMute.title = (m ? 'Unmute audio' : 'Mute audio') + ' (M)';
    ui.iconSoundOn.hidden = m;
    ui.iconSoundOff.hidden = !m;
  }

  function toggleMute() {
    Sound.init();
    Sound.resume();
    const next = !Sound.isMuted();
    Sound.setMuted(next);
    saveMuted(next);
    updateMuteUi();
    if (!next) Sound.play('ui');
  }

  function togglePauseFromButton() {
    if (game.state === 'playing') openPause();
  }

  function updateFrameUi() {
    const buttons = ui.frameOptions.querySelectorAll('.frame-btn');
    for (const btn of buttons) {
      const on = btn.dataset.frame === settings.frame;
      btn.classList.toggle('selected', on);
      btn.setAttribute('aria-checked', String(on));
    }
  }

  function focusGameInput() {
    try { if (window.focus) window.focus(); } catch (err) { /* ignore */ }
    try {
      if (canvas.focus) canvas.focus({ preventScroll: true });
    } catch (err) {
      try { if (canvas.focus) canvas.focus(); } catch (err2) { /* ignore */ }
    }
  }

  function syncOptionsUi() {
    const currentLayout = inputMode === 'touch' ? 'touch sticks' : 'keyboard + mouse';
    ui.optInput.value = settings.input;
    if (ui.optInputDesc) {
      ui.optInputDesc.textContent = settings.input === 'auto'
        ? `Auto-detected: ${currentLayout}.`
        : `Currently using: ${currentLayout}.`;
    }
    ui.optDifficulty.value = settings.difficulty;
    ui.optDifficultyDesc.textContent = (DIFFICULTIES[settings.difficulty] || DIFFICULTIES.pilot).desc;
    ui.optStickSize.value = settings.stickSize;
    ui.optShake.value = settings.shake;
    ui.optVolume.value = String(settings.volume);
    ui.optVolumeVal.textContent = settings.volume + '%';
    ui.optLeftHanded.checked = !!settings.leftHanded;
    ui.optDamage.checked = !!settings.damageNumbers;
  }

  function applySettingsVisuals(resizeView = true) {
    Sound.setVolume(settings.volume / 100);
    document.body.classList.toggle('left-handed', !!settings.leftHanded);
    document.documentElement.style.setProperty('--stick-scale', String(STICK_SIZES[settings.stickSize] || 1));
    if (resizeView) resize();
  }

  function optionsChanged() {
    saveSettings();
    applySettingsVisuals(true);
    syncOptionsUi();
    updateFrameUi();
  }

  function openOptions(from = 'menu') {
    if (game.state === 'playing') {
      openPause();
      optionsReturn = 'pause';
    } else if (game.state === 'paused') {
      optionsReturn = 'pause';
    } else if (game.state === 'menu' || game.state === 'options') {
      optionsReturn = from === 'pause' ? 'pause' : 'menu';
    } else if (from === 'pause') {
      optionsReturn = 'pause';
    }
    syncOptionsUi();
    setState('options');
    showScreen('options');
    Sound.play('ui');
  }

  function closeOptions() {
    Sound.play('ui');
    if (optionsReturn === 'pause') {
      setState('paused');
      showScreen('pause');
    } else {
      setState('menu');
      showScreen('menu');
      menuTime = 0;
      renderDailyUI();
      updateFrameUi();
    }
    const ae = document.activeElement;
    if (ae && ae.blur) ae.blur();
  }

  function resetOptions() {
    settings = { ...DEFAULT_SETTINGS };
    optionsChanged();
    Sound.play('ui');
  }

  function selectFrame(id) {
    if (!FRAMES[id] || settings.frame === id) return;
    settings.frame = id;
    saveSettings();
    updateFrameUi();
    Sound.resume();
    Sound.play('ui');
  }

  /* ───────────────────────────── Input ───────────────────────────── */

  const MOVE_CODES = new Set([
    'KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space', 'ShiftLeft', 'ShiftRight',
  ]);
  const KNOWN_CODES = new Set([
    ...MOVE_CODES, 'KeyP', 'KeyM', 'KeyQ', 'KeyE', 'KeyF', 'KeyT', 'Escape', 'Enter',
    'Digit1', 'Digit2', 'Digit3', 'Numpad1', 'Numpad2', 'Numpad3',
  ]);
  const KEY_FALLBACK = {
    w: 'KeyW', a: 'KeyA', s: 'KeyS', d: 'KeyD', p: 'KeyP', m: 'KeyM', q: 'KeyQ', e: 'KeyE', f: 'KeyF', t: 'KeyT',
    ' ': 'Space', spacebar: 'Space', shift: 'ShiftLeft', escape: 'Escape', esc: 'Escape', enter: 'Enter',
    arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
    '1': 'Digit1', '2': 'Digit2', '3': 'Digit3',
  };

  function eventCode(e) {
    const raw = typeof e.code === 'string' ? e.code : '';
    const key = typeof e.key === 'string' ? e.key : '';
    const lk = key.toLowerCase();
    // Physical key first; fall back to the printed key for virtual, remote,
    // non-QWERTY, or unusual keyboards that report an empty/unknown code.
    if (KNOWN_CODES.has(raw)) return raw;
    if (KEY_FALLBACK[lk]) return KEY_FALLBACK[lk];
    if (/^[123]$/.test(lk)) return 'Digit' + lk;
    return raw;
  }

  function onKeyDown(e) {
    const code = eventCode(e);
    const target = e.target;
    const typing = !!(target && /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName || ''));

    if (game.state === 'options') {
      if (!e.repeat && code === 'Escape') {
        e.preventDefault();
        closeOptions();
      }
      return;
    }
    if (game.state === 'account') {
      if (!e.repeat && code === 'Escape') {
        e.preventDefault();
        closeAccountModal();
      }
      return;
    }
    if (typing) return;

    if (game.state === 'tree') {
      if (!e.repeat && (code === 'Escape' || code === 'KeyT')) {
        e.preventDefault();
        closeTree();
      }
      return;
    }

    if (game.state === 'result') {
      if (!e.repeat && code === 'Enter') {
        e.preventDefault();
        const btn = ui.resultActions.querySelector('.btn-primary');
        if (btn) btn.click();
      }
      return;
    }
    if (game.state === 'leaderboard' || game.state === 'planets' || game.state === 'ranked' || game.state === 'squad') {
      if (!e.repeat && code === 'Escape') {
        e.preventDefault();
        if (game.state === 'leaderboard') closeLeaderboard();
        else if (game.state === 'squad') { if (window.__neonCoopBridge && window.__neonCoopBridge.closeHub) window.__neonCoopBridge.closeHub(); }
        else goMenu();
      }
      return;
    }

    if (code === 'KeyM' && !e.repeat) {
      e.preventDefault();
      toggleMute();
      return;
    }

    // Co-op level-up cards are non-blocking: the squad keeps fighting while you choose an augment.
    if (game.mode === 'coop' && coop.levelUpOpen && game.state === 'playing') {
      if (!e.repeat) {
        const m = /^(?:Digit|Numpad)([1-3])$/.exec(code);
        if (m) {
          e.preventDefault();
          chooseUpgrade(parseInt(m[1], 10) - 1);
        } else if (code === 'Escape' || code === 'KeyP') {
          e.preventDefault();
        }
      }
      return;
    }

    // Track held movement keys regardless of state so resuming never feels sticky.
    if (MOVE_CODES.has(code)) input.keys.add(code);

    if (game.state === 'playing') {
      if ((code.startsWith('Arrow') || code === 'Space') && MOVE_CODES.has(code)) e.preventDefault();
      if (e.repeat) return;
      if (code === 'KeyP' || code === 'Escape') {
        e.preventDefault();
        openPause();
      } else if (code === 'Space' || code === 'ShiftLeft' || code === 'ShiftRight') {
        triggerDash();
      } else if (code === 'KeyQ') {
        e.preventDefault();
        triggerNova();
      } else if (code === 'KeyE') {
        e.preventDefault();
        triggerWard();
      } else if (code === 'KeyF') {
        e.preventDefault();
        triggerPurge();
      }
      return;
    }

    if (game.state === 'paused') {
      if (e.repeat) return;
      if (code === 'KeyP' || code === 'Escape') {
        e.preventDefault();
        resumeGame();
      } else if (code === 'KeyT') {
        e.preventDefault();
        openTree('pause');
      }
      return;
    }

    if (game.state === 'levelup') {
      if (e.repeat) return;
      const m = /^(?:Digit|Numpad)([1-3])$/.exec(code);
      if (m) {
        e.preventDefault();
        chooseUpgrade(parseInt(m[1], 10) - 1);
      } else if (code === 'KeyT' && game.mode !== 'coop') {
        e.preventDefault();
        openTree('levelup');
      }
      return;
    }

    if (game.state === 'menu') {
      if (e.repeat) return;
      if (code === 'Enter') {
        const ae = document.activeElement;
        if (!ae || ae === document.body || ae === canvas) {
          e.preventDefault();
          openPlanetsScreen();
        }
      }
      return;
    }

    if (game.state === 'gameover') {
      if (e.repeat) return;
      if (code === 'Enter') {
        const ae = document.activeElement;
        if (!ae || ae === document.body || ae === canvas) {
          e.preventDefault();
          startEndless();
        }
      } else if (code === 'Escape') {
        e.preventDefault();
        goMenu();
      }
    }
  }

  function onKeyUp(e) {
    const code = eventCode(e);
    input.keys.delete(code);
    if (e.code) input.keys.delete(e.code);
  }

  // Capture phase so focused buttons/controls can never swallow movement keys.
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);

  window.addEventListener('blur', () => {
    input.keys.clear();
    mouse.down = false;
    resetAllSticks();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      input.keys.clear();
      mouse.down = false;
      if (game.state === 'playing') openPause();
    }
  });

  function setupStick(zone, base, knob, which) {
    let pid = null;
    const reset = () => {
      const oldPid = pid;
      pid = null;
      touch.pointers[which] = null;
      if (oldPid !== null) {
        try { if (zone.hasPointerCapture && zone.hasPointerCapture(oldPid)) zone.releasePointerCapture(oldPid); } catch (err) { /* ignore */ }
      }
      knob.style.transform = 'translate3d(0,0,0)';
      zone.classList.remove('active');
      if (which === 'move') { touch.moveX = 0; touch.moveY = 0; }
      else { touch.aimX = 0; touch.aimY = 0; touch.aiming = false; }
    };
    const update = (e) => {
      const rect = base.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      let dx = e.clientX - cx;
      let dy = e.clientY - cy;
      const len = Math.hypot(dx, dy);
      const max = Math.max(20, rect.width * 0.27);
      const k = len > 0 ? Math.min(1, len / max) : 0;
      if (k > 0) { dx /= len; dy /= len; } else { dx = 0; dy = 0; }
      const travel = max * k;
      knob.style.transform = `translate3d(${(dx * travel).toFixed(1)}px, ${(dy * travel).toFixed(1)}px, 0)`;
      const dead = 0.16;
      const value = k <= dead ? 0 : (k - dead) / (1 - dead);
      const vx = dx * value;
      const vy = dy * value;
      if (which === 'move') {
        touch.moveX = vx;
        touch.moveY = vy;
      } else {
        touch.aimX = vx;
        touch.aimY = vy;
        touch.aiming = value > 0.02;
      }
    };
    zone.addEventListener('pointerdown', (e) => {
      if (game.state !== 'playing' || pid !== null) return;
      if (e.pointerType === 'mouse' && inputMode !== 'touch') return;
      pid = e.pointerId;
      touch.pointers[which] = pid;
      zone.classList.add('active');
      try { zone.setPointerCapture(pid); } catch (err) { /* ignore */ }
      update(e);
      e.preventDefault();
      e.stopPropagation();
    });
    zone.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pid) return;
      update(e);
      e.preventDefault();
    });
    const finish = (e) => {
      if (pid === null) return;
      if (e && e.pointerId !== undefined && e.pointerId !== pid) return;
      reset();
      if (e) e.preventDefault();
    };
    zone.addEventListener('pointerup', finish);
    zone.addEventListener('pointercancel', finish);
    zone.addEventListener('lostpointercapture', finish);
    stickResetters.push(reset);
  }

  setupStick($('zone-move'), $('stick-move'), $('knob-move'), 'move');
  setupStick($('zone-aim'), $('stick-aim'), $('knob-aim'), 'aim');

  ui.btnDashTouch.addEventListener('pointerdown', (e) => {
    if (game.state !== 'playing') return;
    Sound.resume();
    triggerDash();
    ui.btnDashTouch.classList.add('pressed');
    window.setTimeout(() => ui.btnDashTouch.classList.remove('pressed'), 150);
    e.preventDefault();
    e.stopPropagation();
  });

  function bindTouchPower(btn, fn) {
    if (!btn) return;
    btn.addEventListener('pointerdown', (e) => {
      if (game.state !== 'playing') return;
      Sound.resume();
      fn();
      btn.classList.add('pressed');
      window.setTimeout(() => btn.classList.remove('pressed'), 150);
      e.preventDefault();
      e.stopPropagation();
    });
  }
  bindTouchPower(ui.btnNovaTouch, triggerNova);
  bindTouchPower(ui.btnWardTouch, triggerWard);
  bindTouchPower(ui.btnNukeTouch, triggerPurge);

  function bindHudPower(btn, fn) {
    if (!btn) return;
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (game.state !== 'playing') return;
      Sound.resume();
      fn();
    });
  }
  bindHudPower(ui.dashMeter, triggerDash);
  bindHudPower(ui.abilityNova, triggerNova);
  bindHudPower(ui.abilityWard, triggerWard);
  bindHudPower(ui.abilityNuke, triggerPurge);

  if (ui.btnTreePause) ui.btnTreePause.addEventListener('click', () => openTree('pause'));
  if (ui.btnTreeLevelup) ui.btnTreeLevelup.addEventListener('click', () => openTree('levelup'));
  if (ui.btnTreeClose) ui.btnTreeClose.addEventListener('click', closeTree);

  window.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.inside = true;
    mouse.recentAt = performance.now();
    const t = e.target;
    mouse.overUI = !!(t && t.closest && t.closest('button, .overlay, a, select, input, label'));
  });

  document.documentElement.addEventListener('pointerleave', () => {
    mouse.inside = false;
  });

  canvas.addEventListener('pointerenter', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.inside = true;
    mouse.recentAt = performance.now();
    mouse.overUI = false;
  });

  canvas.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch' || e.button !== 0) return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.inside = true;
    mouse.recentAt = performance.now();
    mouse.overUI = false;
    if (game.state === 'playing') {
      mouse.down = true;
      focusGameInput();
      e.preventDefault();
    }
  });

  window.addEventListener('pointerup', (e) => {
    if (e.pointerType === 'touch') return;
    if (e.button === 0) mouse.down = false;
  });

  window.addEventListener('pointercancel', (e) => {
    if (e.pointerType === 'touch') return;
    mouse.down = false;
  });

  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', () => {
    resetAllSticks();
    window.setTimeout(() => {
      resize();
      if (game.state === 'playing') resetCamera();
    }, 80);
  });

  /* ───────────────────────────── Main loop ───────────────────────────── */

  function frame(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - lastFrame) / 1000));
    lastFrame = now;
    const t = now / 1000;

    if (game.state === 'playing') {
      updateGame(dt);
    } else if (game.mode === 'coop' && game.state === 'paused') {
      // The shared adventure never pauses: keep interpolating snapshots and sending idle inputs.
      updateCoop(dt, true);
    } else if (game.state === 'menu' || game.state === 'squad') {
      updateMenuCamera(dt);
    } else if (game.state === 'gameover') {
      updateEffects(dt);
      game.shake = Math.max(0, game.shake - (16 + game.shake * 4.5) * dt);
      game.damageFlash = 0;
      game.healFlash = 0;
      game.particles = game.particles.filter((p) => p.life > 0);
      game.shockwaves = game.shockwaves.filter((s) => s.life > 0);
      game.floaters = game.floaters.filter((f) => f.life > 0);
      game.ghosts = game.ghosts.filter((g) => g.life > 0);
    }

    render(t);
    if (game.state !== 'menu' && game.state !== 'squad') syncHud();
    requestAnimationFrame(frame);
  }

  /* ───────────────────────────── Wiring & init ───────────────────────────── */

  ui.btnModeCoop.addEventListener('click', openSquadHub);
  ui.btnModePlanets.addEventListener('click', () => openPlanetsScreen());
  ui.btnModeRanked.addEventListener('click', () => openRankedScreen());
  ui.btnModeEndless.addEventListener('click', startEndless);
  ui.btnLeaderboardMenu.addEventListener('click', () => openLeaderboard('menu'));
  ui.btnAccount.addEventListener('click', () => openAccountModal('menu'));
  ui.btnPlanetsAccount.addEventListener('click', () => openAccountModal('planets'));
  ui.btnRankedAccount.addEventListener('click', () => openAccountModal('ranked'));
  ui.btnPlanetsBack.addEventListener('click', goMenu);
  ui.btnRankedBack.addEventListener('click', goMenu);
  ui.btnRetry.addEventListener('click', startEndless);
  ui.btnResume.addEventListener('click', resumeGame);
  ui.btnRestartPause.addEventListener('click', () => {
    if (game.mode === 'ranked') return;
    Sound.play('ui');
    if (game.mode === 'planet') startPlanetLevel(game.planet, game.level);
    else startEndless();
  });
  ui.btnQuit.addEventListener('click', quitFromPause);
  ui.btnPause.addEventListener('click', togglePauseFromButton);
  ui.btnOptionsMenu.addEventListener('click', () => openOptions('menu'));
  ui.btnOptionsPause.addEventListener('click', () => openOptions('pause'));
  ui.btnOptionsHud.addEventListener('click', () => openOptions('auto'));
  ui.btnOptionsBack.addEventListener('click', closeOptions);
  ui.btnOptionsReset.addEventListener('click', resetOptions);
  ui.btnShare.addEventListener('click', shareScore);
  ui.btnMute.addEventListener('click', () => {
    toggleMute();
  });
  ui.frameOptions.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('.frame-btn') : null;
    if (btn) selectFrame(btn.dataset.frame);
  });
  ui.upgradeCards.addEventListener('click', (e) => {
    const card = e.target.closest ? e.target.closest('.upgrade-card') : null;
    if (!card) return;
    chooseUpgrade(Number(card.dataset.index));
  });

  ui.btnPlanetLaunch.addEventListener('click', () => startPlanetLevel(selectedPlanet, selectedLevel));
  ui.planetOrbs.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-planet]') : null;
    if (!btn) return;
    selectedPlanet = clamp(Number(btn.dataset.planet) || 1, 1, PLANETS.length);
    const cleared = selectedPlanet <= campaign.planet ? Math.min(5, campaign.progress[selectedPlanet] || 0) : 0;
    selectedLevel = selectedPlanet <= campaign.planet ? Math.min(5, cleared + 1) : 1;
    Sound.resume();
    Sound.play('ui');
    renderPlanetScreen();
  });
  ui.planetLevels.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-level]') : null;
    if (!btn || btn.disabled) return;
    selectedLevel = clamp(Number(btn.dataset.level) || 1, 1, 5);
    Sound.play('ui');
    renderPlanetScreen();
  });
  ui.shipUpgradeList.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-buy]') : null;
    if (!btn || btn.disabled) return;
    buyUpgrade(btn.dataset.buy);
  });
  ui.stakeOptions.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-stake]') : null;
    if (!btn || btn.disabled) return;
    rankedStake = RANKED_STAKES.includes(Number(btn.dataset.stake)) ? Number(btn.dataset.stake) : 50;
    Sound.play('ui');
    renderRankedScreen();
  });
  ui.btnRankedFight.addEventListener('click', findRankedFight);
  ui.btnRankedFullboard.addEventListener('click', () => openLeaderboard('ranked'));
  ui.btnLeaderboardClose.addEventListener('click', closeLeaderboard);
  ui.screenLeaderboard.addEventListener('click', (e) => {
    const tab = e.target.closest ? e.target.closest('.board-tab') : null;
    if (!tab) return;
    leaderboardSort = tab.dataset.board === 'rating' ? 'rating' : 'power';
    Sound.play('ui');
    renderLeaderboard();
    loadLeaderboard(leaderboardSort, false);
  });
  ui.resultActions.addEventListener('click', (e) => {
    const btn = e.target.closest ? e.target.closest('[data-result-action]') : null;
    if (btn) handleResultAction(btn.dataset.resultAction);
  });

  ui.tabSignin.addEventListener('click', () => { if (!accountBusy) setAccountTab('signin'); });
  ui.tabSignup.addEventListener('click', () => { if (!accountBusy) setAccountTab('signup'); });
  ui.accountForm.addEventListener('submit', submitAccountForm);
  ui.btnAccountClose.addEventListener('click', closeAccountModal);
  ui.btnAccountDone.addEventListener('click', closeAccountModal);
  ui.btnAccountSignout.addEventListener('click', doAccountSignOut);

  ui.optInput.addEventListener('change', () => { settings.input = ui.optInput.value; optionsChanged(); });
  ui.optDifficulty.addEventListener('change', () => { settings.difficulty = ui.optDifficulty.value; optionsChanged(); });
  ui.optStickSize.addEventListener('change', () => { settings.stickSize = ui.optStickSize.value; optionsChanged(); });
  ui.optShake.addEventListener('change', () => { settings.shake = ui.optShake.value; optionsChanged(); });
  ui.optVolume.addEventListener('input', () => {
    settings.volume = clamp(Number(ui.optVolume.value) || 0, 0, 100);
    ui.optVolumeVal.textContent = settings.volume + '%';
    Sound.setVolume(settings.volume / 100);
    saveSettings();
  });
  ui.optVolume.addEventListener('change', optionsChanged);
  ui.optLeftHanded.addEventListener('change', () => { settings.leftHanded = ui.optLeftHanded.checked; optionsChanged(); });
  ui.optDamage.addEventListener('change', () => { settings.damageNumbers = ui.optDamage.checked; optionsChanged(); });

  Sound.setMuted(loadMuted());
  applySettingsVisuals(false);
  updateMuteUi();
  ui.menuBest.textContent = padScore(bestScore);

  game = createEmptyGame();
  player = createPlayer();
  applyFrameToPlayer(player);
  document.body.dataset.state = 'menu';
  if ('inert' in ui.hud) ui.hud.inert = true;
  initMissions();
  renderDailyUI();
  updateFrameUi();
  syncOptionsUi();
  setBodyMode('menu');
  renderMenuMeta();
  refreshAccountUi();
  showScreen('menu');
  resize();
  resetCamera();
  syncHud(true);
  initOnline();
  initCoopNet();
  requestAnimationFrame((now) => {
    lastFrame = now;
    requestAnimationFrame(frame);
  });

  /* ───────────────────────────── Debug / test hook ───────────────────────────── */

  window.__neonPurge = {
    snapshot() {
      return {
        state: game.state, wave: game.wave, waveActive: game.waveActive, score: game.score, kills: game.kills,
        combo: game.combo, maxCombo: game.maxCombo, hp: player.hp, maxHp: player.maxHp, level: player.level,
        xp: player.xp, xpNeeded: xpNeeded(player.level), pendingLevelUps: game.pendingLevelUps,
        enemies: game.enemies.length, queued: game.spawnQueue.length - game.spawnCursor, markers: game.spawnMarkers.length,
        bullets: game.bullets.length, enemyBullets: game.enemyBullets.length, pickups: game.pickups.length,
        boss: game.boss ? {
          hp: game.boss.hp, maxHp: game.boss.maxHp, phase: game.boss.phase, enraged: game.boss.enraged, tier: game.boss.tier,
          type: game.boss.type, kind: game.boss.bossKind, r: game.boss.r, windupKind: game.boss.windupKind,
        } : null,
        dashTimer: player.dashTimer, elapsed: game.elapsed, upgrades: { ...player.up },
        novaTimer: player.novaTimer || 0, novaCd: player.novaCd || NOVA_CD, novaRadius: player.novaRadius || NOVA_RADIUS,
        wardTimer: player.wardTimer || 0, wardCd: player.wardCd || WARD_CD, wardTime: player.wardTime || 0, wardDuration: player.wardDuration || WARD_TIME,
        purgeCharge: game.purgeCharge || 0, purgeGoal: game.purgeGoal || PURGE_GOAL, purgeReady: (game.purgeCharge || 0) >= (game.purgeGoal || PURGE_GOAL),
        purging: !!game.purging, treeOpen: game.state === 'tree',
        coopPlayers: game.mode === 'coop' ? (coop.displayPlayers || []).map((p) => ({
          id: p.id, name: p.name, slot: p.slot, level: p.level, dead: p.dead,
          novaTimer: p.novaTimer || 0, novaCd: p.novaCd || NOVA_CD,
          wardTimer: p.wardTimer || 0, wardCd: p.wardCd || WARD_CD, wardTime: p.wardTime || 0,
          dashTimer: p.dashTimer || 0, dashTime: p.dashTime || 0, up: Object.assign({}, p.up || {}),
        })) : [],
        x: player.x, y: player.y, angle: player.angle, levelChoices: game.levelChoices.map((u) => u.id),
        bestScore, mouseDown: mouse.down, overUI: mouse.overUI,
        inputMode, zoom: view.zoom, worldW: view.worldW, worldH: view.worldH,
        settings: { ...settings }, frame: settings.frame, overdrive: player.overdrive || 0,
        missionRefs: game.missions.map((m) => ({ id: m.id, progress: Math.round(m.progress * 10) / 10, goal: m.goal, done: m.completed })),
        missionsCompleted: game.missionsCompleted, daily: { ...daily, def: getDailyDef().id },
        touch: { moveX: touch.moveX, moveY: touch.moveY, aimX: touch.aimX, aimY: touch.aimY, aiming: touch.aiming },
        mode: game.mode, planet: game.planet, level: game.level, totalWaves: game.totalWaves, creditsEarned: game.creditsEarned || 0,
        missions: game.missions.length, campaign: { credits: campaign.credits, upgrades: { ...campaign.upgrades }, planet: campaign.planet, progress: { ...campaign.progress }, rating: campaign.rating, wins: campaign.wins, losses: campaign.losses, power: shipPower() },
        online: { available: online.available, user: online.user ? { id: online.user.id, email: online.user.email } : null, profile: online.profile ? { pilot_name: online.profile.pilot_name, rating: online.profile.rating, credits: online.profile.credits, power: online.profile.power } : null },
        duel: game.duel ? {
          intro: game.duel.intro, timeLeft: game.duel.timeLeft, stake: game.duel.stake, online: game.duel.online, ended: game.duel.ended,
          opponent: { name: game.duel.opponent.name, rating: game.duel.opponent.rating, power: game.duel.opponent.power, hp: game.duel.opponent.hp, maxHp: game.duel.opponent.maxHp, dead: game.duel.opponent.dead, is_bot: game.duel.opponent.is_bot, id: game.duel.opponent.id },
          result: game.duel.result || null,
        } : null,
      };
    },
    start: startEndless, pause: openPause, resume: resumeGame, choose: chooseUpgrade, menu: goMenu,
    options: openOptions, closeOptions, triggerNova, triggerWard, triggerPurge, openTree, closeTree,
    upgradeTree: AUGMENT_BRANCHES, upgrades: UPGRADES, purgeGoal: PURGE_GOAL,
    openPlanets: openPlanetsScreen, openRanked: openRankedScreen, openLeaderboard, startPlanetLevel,
    debug: {
      setCredits(v) { campaign.credits = Math.max(0, Math.round(Number(v) || 0)); saveCampaignLocal(); queueCloudSync(true); refreshAccountUi(); renderMenuMeta(); },
      buyUpgrade(id) { buyUpgrade(id); },
      renderPlanets() { renderPlanetScreen(); },
      renderRanked() { renderRankedScreen(); },
      findDuel() { return findRankedFight(); },
      forceDuelResult(won) { if (game.duel && !game.duel.ended) finishDuel(!!won, 'debug'); },
      hurtDuelOpponent(amount) { if (game.duel) damageDuelOpponent(amount, false, 0, 0); },
      setDuelTime(t) { if (game.duel) game.duel.timeLeft = Math.max(0, Number(t) || 0); },
      skipIntro() { if (game.duel) game.duel.intro = 0; },
      finishPlanet(win) { finishPlanetLevel(!!win); },
      setCampaign(raw) { campaign = sanitizeCampaign(raw); saveCampaignLocal(); refreshAccountUi(); renderMenuMeta(); },
      syncNow() { return syncCloudNow(); },
      boardRows(sort) { return getBoardRows(sort || 'power'); },
      trackMission, trackDaily: progressDaily, forceBoss(type, x, y) {
        if (game.state !== 'playing') return null;
        const e = spawnEnemy(type || 'boss', x === undefined ? clamp(player.x + 280, 160, WORLD.w - 160) : x, y === undefined ? player.y : y, false, { spawnFx: true });
        return e ? e.id : null;
      },
      setTouch(mx = 0, my = 0, ax = 0, ay = 0, aiming = true) {
        touch.moveX = mx; touch.moveY = my; touch.aimX = ax; touch.aimY = ay; touch.aiming = aiming;
      },
      refreshDaily() { daily = loadDailyProgress(); renderDailyUI(); },
      resetDaily() { daily.progress = 0; daily.claimed = false; saveDailyProgress(); renderDailyUI(); },
      addXp(amount) { addXp(amount); },
      hurt(amount) {
        if (game.state !== 'playing') return;
        player.hp = Math.max(0, player.hp - amount);
        game.damageFlash = 1;
        if (player.hp <= 0) gameOver();
      },
      grant(id) {
        const u = UPGRADES.find((x) => x.id === id);
        if (u) { u.apply(player); player.up[u.id] = (player.up[u.id] || 0) + 1; syncHud(true); }
      },
      addPurge(amount) {
        game.purgeCharge = clamp((game.purgeCharge || 0) + (Number(amount) || 0), 0, game.purgeGoal || PURGE_GOAL);
        syncHud(true);
      },
      setPurgeCharge(amount) {
        game.purgeCharge = clamp(Number(amount) || 0, 0, game.purgeGoal || PURGE_GOAL);
        syncHud(true);
      },
      spawn(type, x, y, elite = false) {
        if (game.state !== 'playing') return null;
        const ex = x === undefined ? clamp(player.x + 260, 90, WORLD.w - 90) : x;
        const ey = y === undefined ? player.y : y;
        const e = spawnEnemy(type, ex, ey, !!elite, { spawnFx: true });
        return e ? e.id : null;
      },
      killAll() {
        for (const e of [...game.enemies]) killEnemy(e);
      },
      setMouseDown(v) { mouse.down = !!v; },
      setPlayerPos(x, y) {
        player.x = clamp(x, 60, WORLD.w - 60);
        player.y = clamp(y, 60, WORLD.h - 60);
        resetCamera();
      },
      forceWave(w) {
        if (game.state !== 'playing') return;
        for (const e of game.enemies) e.dead = true;
        game.enemies = [];
        game.enemyBullets = [];
        game.spawnQueue = [];
        game.spawnCursor = 0;
        game.spawnMarkers = [];
        game.boss = null;
        game.wave = Math.max(0, w - 1);
        game.waveActive = false;
        game.intermission = 0.05;
      },
      hurtBoss(amount) {
        if (game.state !== 'playing' || !game.boss) return false;
        damageEnemy(game.boss, Math.max(1, amount), false, 0, 0, game.boss.x, game.boss.y);
        return true;
      },
      stats() {
        return { game, player, mouse, keys: [...input.keys], camera, view, world: WORLD };
      },
    },
  };
})();
