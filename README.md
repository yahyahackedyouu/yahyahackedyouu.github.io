# NEON PURGE

A fast top-down **2D arena shooter** for desktop and phone with **co-op rooms**, active pilot powers, a 350-kill **Purge Warhead**, an 18-node **Augment Tree**, a five-planet campaign, ranked duels, Endless survival and an online leaderboard — wrapped in the **REDLINE PROTOCOL** neon cyberpunk interface.

The game runs entirely as a static site on **https://yahyahackedyouu.github.io/** — there is no game server to deploy and no server address to enter. Co-op rooms use the existing Supabase project for room matching/signaling and WebRTC data channels for live gameplay.

## Active powers & Purge Warhead

Every pilot has a four-button power loadout (desktop HUD dock or the 2×2 touch power pad). Powers work in Endless, Planets and Co-op; Ranked duels stay dash-only.

| Power | Key | What it does |
| --- | --- | --- |
| **Phase Dash** | `Space` / `Shift` | Burst forward and phase briefly through danger. |
| **Pulse Nova** | `Q` | Radial EMP burst (70 damage, 250 radius, 8s recharge by default): damages and shoves every hostile in range, clears enemy bullets inside the ring. |
| **Aegis Ward** | `E` | Timed energy shield (4.5s, 14s recharge): absorbs enemy shots and contact damage while active. |
| **Purge Warhead** | `F` | Arms at **350 kills** (charged as a team in Co-op). Firing it vaporises every hostile and boss on the map, clears bullets and pending spawns, then instantly advances to the next wave — or completes the mission on the final planet wave. |

Co-op powers are fully networked: each friend's inputs are sent over their WebRTC data channel, the host `CoopSim` executes the ability authoritatively, and snapshots replicate cooldowns, shields and shared Purge charge back to every pilot. Pulse Nova, Aegis Ward and Purge events play their burst, shield and blast effects for the whole room. Upgrade augments can amplify every power, and Fission Core makes every kill charge the Purge Warhead faster.

## Co-op Rooms (host + up to 8 friends)

1. Open **CO-OP ROOMS** from the main menu and sign in with your Neon Purge account (or create one in a few seconds).
2. The host presses **CREATE ROOM** and gets a 6-character room code.
3. Friends open the game on any connection, sign in with their own accounts, choose **CO-OP ROOMS**, type the code into **JOIN A ROOM**, and appear in the host's waiting room.
4. Up to **8 friends** can join (9 pilots total). The host waits until everyone is connected, then presses **START ADVENTURE · N PILOTS**.
5. The whole room drops into the arena together. Use **COPY CODE** or **COPY INVITE TEXT** to send friends the code or a prefilled link (`?room=CODE`).

How it works:

- **Identity** comes from the existing Neon Purge account (`online.js`: Supabase Auth + profile `pilot_name`). Your friends see that pilot name in the lobby and in-game roster.
- **Room matching and WebRTC signaling** use a temporary Supabase Realtime Broadcast channel named for the room code. Only join requests, lobby updates and connection offers are exchanged there.
- **Live gameplay** runs directly between browsers over WebRTC data channels: the host browser runs the authoritative `CoopSim` (shared enemies, bosses, wave scaling, shared XP, team score) and sends snapshots to each friend; friends send inputs and upgrade picks back to the host.
- **Gameplay rules**: up to 9 pilots; shared XP + team score; bosses every 5th wave cycling between the Overseer, Colossus and Hive Queen; downed pilots reboot after 6 seconds while a teammate is still flying; clearing a wave brings everyone back; a run ends only when every pilot is down at once. Level-up cards appear without pausing the fight.
- **No pause online**: opening the co-op menu (P / Esc) does not pause the shared world — use **Leave Room** to stop.
- **Manual aim** everywhere in co-op (mouse on desktop, right stick on phone).
- Network requirements: most home/mobile networks connect directly over WebRTC with STUN. Some restrictive corporate/symmetric NATs may block peer-to-peer connections; if a direct connection cannot be established, the lobby shows a clear timeout message and suggests trying another network or opening a new room.
- Keep the host tab open while playing — the host browser drives the room. If the host closes the room, friends are returned to the Room Hub with a notice.

## Augment Tree (18 augments · 4 branches)

Open **AUGMENT TREE** from the pause menu (or press `T`; also available on the level-up screen in solo modes) to inspect your neural loadout. Branch augments unlock deeper tiers as you level up:

- **ASSAULT** — Rapid Fire, Heavy Rounds → Split Shot, Piercing Rounds, Weak Point → Ricochet.
- **SURVIVAL** — Nano Repair, Bounty Hunter → Adrenaline, Nanoweave (regenerate +1.2 integrity/s per tier).
- **MOBILITY** — Afterburner, Phase Engine, Magnetic Core → Railgun Coils (+15% projectile speed, +8% damage per tier).
- **PROTOCOL** — Pulse Amplifier (+25% Nova damage, +22 radius, faster recharge), Aegis Capacitor (+0.6s Ward, faster recharge) → Overclock Cell (all active abilities recharge 10% faster) → Fission Core (kills charge the Purge Warhead +20% faster).

Deeper nodes only appear on level-up cards once their linked parent augment is installed; the tree shows every node's tier, installed stacks, availability and requirement. The overlay lives in the same HUD language with active power cards, branch rails and pip counters. Co-op clients render their own synced augment stacks from the host snapshot.

## REDLINE PROTOCOL — visual overhaul

- **Cyberpunk interface layer**: animated CRT scanlines, drifting scan beam, corner brackets with magenta/cyan edge telemetry, glitching chromatic logo, neon chrome buttons with sweeping sheen, cut-corner glass panels, hazard stripes and staggered menu boot-in animations.
- **Main menu**: asymmetric bento mode deck with a hero Co-op Rooms tile, numbered neon mode cards, a live tactical radar feed with sweep and ping halos, loadout frame chips, amber daily directive terminal and refreshed briefing panel.
- **HUD**: angular glass vitals with animated HP sheen, neon wave chip, score plate, boss bar with hazard-striped meter, mission tracker, ability dock with radial cooldown rings and an armed-state Purge Warhead button.
- **Enemies & bosses**: warp-in arcs, rotating threat halos, elite rings, grunt afterburner wakes, spitter charge lasers, splitter fission rings, brute armor arcs, boss reactor aura, orbital shards and enraged lightning arcs; death bursts, multi-ring shockwaves and floating damage numbers were amplified.
- **Purge cinematic**: screen-wide warm flash, chromatic glitch slices, layered shockwave rings, huge particle burst and a dedicated `TOTAL PURGE` banner.
- **Holographic augment cards** and the **Augment Matrix** overlay, plus re-skinned Options, Account, Planets, Ship Bay, Ranked, Leaderboard, Pause, Result and Game Over screens and responsive mobile layouts.

## Planets — holo-art worlds & hostile environments

Every planet now has its own animated procedural hologram and its own in-arena atmosphere:

- **KELVAR-9 (Scorched Frontier)** — rust-orange desert world with glowing magma fissures, drifting ember clouds, heat halo and orbital rings.
- **CRYON-4 (Frozen Relay)** — fractured ice world with cryo plates, white-blue lightning cracks, snow bands and dotted aurora rings.
- **VERDANT-7 (Hive Overgrowth)** — living green hive world with pulsing magenta spore sacs, creeping biomass veins and dotted bio-rings.
- **PYRA PRIME (Cinder Forge)** — obsidian forge world with blazing magma rivers, black smoke belts, solar-flare glow and double burning rings.
- **NEXUS ZERO (Machine Throne)** — violet machine world with data-city grid lines, conic energy spokes, twin cyan/magenta energy rings and a blinding core.

The Planet Map contains an orbital planet dossier for each world: large animated planet holo-art with rings, atmosphere glow, orbiting satellites and a scan sweep, plus threat pips, hazard/atmosphere tags, final boss intel, progress pips and themed level nodes/launch button. Selecting a world re-tints the entire planet board (border, hero, level selection, launch CTA and HUD accents).

In-game planet levels are no longer a generic grid:

- **Themed arena ground & lighting** — every world paints its own ground gradient, grid tint, perimeter/corner framing, center reactor sigil and edge ticks.
- **Animated ground terrain** — magma fissures that pulse for Kelvar/Pyra, fractured ice sheets for Cryon, living hive membranes with beating nuclei for Verdant, and animated circuit traces/junctions for Nexus Zero.
- **Planet weather** — rising cinders, drifting snow, glowing spores or falling data rain pass in front of the arena; plus planet-specific HUD accents in the vitals, score block, wave chip and campaign panel.

## Difficulty & progression

- **Tougher enemies**: normal enemy health is multiplied by **1.7×** and bosses by **1.45×**, on top of wave/planet scaling. Co-op enemies also gain health per extra pilot (+50% normal, +62% boss per additional pilot) and wave spawn counts scale with room size.
- **Bigger, clearer health bars**: every enemy shows a larger health bar, and damaged enemies, elites and Brutes show numeric HP. The boss HUD shows its current HP next to its phase.
- **Slower level-ups**: the XP curve is steeper.

  `xpNeeded(level) = floor(30 + (level - 1) × 20 + (level - 1)^1.55 × 2.8)`

  | Pilot level | Old XP needed | New XP needed |
  | --- | --- | --- |
  | 1 | 14 | 30 |
  | 2 | 23 | 52 |
  | 3 | 33 | 78 |
  | 4 | 44 | 105 |
  | 5 | 56 | 134 |
  | 6 | 68 | 163 |
  | 10 | 119 | 294 |

  In co-op, shared XP is also divided by room-size scaling so a full room still has to earn its upgrades. Level-up cards appear without pausing the fight; picks are sent to the host and stack like solo augments. Every level-up presents three eligible, unlocked augments from the 18-node tree (or **Overcharge** once everything is maxed).

## Other game modes

- **Planets (campaign)**: five planets × five levels, credits, permanent Ship Bay upgrades, a boss on level 5 of each planet.
- **Ranked Duel**: async PvP against another pilot's saved ship (AI-flown if they are offline), stakes, Elo-style rating and leaderboard. Auto-aim is Ranked-only.
- **Endless**: classic wave survival with contracts, Daily Directive, Overdrive, the 18-node Augment Tree and giant bosses every fifth wave.
- **Accounts & cloud saves**: optional Supabase email/password sign-in for cloud campaign progress, leaderboard profile and co-op room identity. Guests can still play solo modes offline; co-op rooms require an account so friends recognize each other.

## Controls

### Desktop

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` or arrow keys | Move |
| Mouse | Aim (all modes except Ranked) |
| Hold left mouse button | Fire |
| `Space` or `Shift` | Phase Dash |
| `Q` | Pulse Nova |
| `E` | Aegis Ward |
| `F` | Purge Warhead (when armed at 350 kills/charge) |
| `1` `2` `3` | Pick an augment |
| `T` | Augment Tree (from pause or solo level-up; closes back) |
| `P` or `Esc` | Pause / co-op menu (co-op keeps running) |
| `M` | Mute / unmute |
| `Enter` | Confirm from menus / result screens |

### Touch

| Input | Action |
| --- | --- |
| Left stick | Move |
| Right stick | Aim and fire |
| 2×2 power pad | DASH · NOVA · WARD · PURGE, each with a cooldown/charge ring |
| Pause button | Pause, Augment Tree, options, contracts or leave |

Options include control layout, Endless difficulty, stick size, left-handed sticks, screen shake, damage numbers and master volume.

## Files

```
index.html              Markup: HUD power dock/touch pad, menus, Co-op Rooms hub, Augment Tree, overlays
style.css               Redline Protocol cyberpunk theme, animations, responsive layouts and Co-op Rooms styling
game.js                 Client game loop, powers/Purge Warhead, modes, bosses, campaign, duel engine, co-op rendering/input, Augment Tree UI
coop.js                 Co-op Rooms: Supabase Realtime signaling, WebRTC data channels, host simulation manager, room hub UI
coop-sim.js             Shared authoritative co-op simulation (40 Hz tick, 13.3 Hz snapshots), powers, Purge Warhead & 18 augments as window.NeonCoopSim
online.js               Supabase auth, cloud save, leaderboard, ranked matchmaking client and shared Realtime client
vendor/supabase.min.js  Supabase JS client used by online.js
```

## Updating the live static site

```powershell
git add .
git commit -m "Describe your change"
git push
```

GitHub Pages updates in about 30 to 60 seconds (use `Ctrl+F5` if assets are cached). The co-op room matching relies on the Supabase project already configured in `online.js`; no extra hosting, environment variables or server URLs are needed.
