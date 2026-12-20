# NEON PURGE

A fast top-down **2D arena shooter** that runs entirely in your browser on desktop and phone. No build step, no dependencies, no installs.

Play online: **https://yahyahackedyouu.github.io/**

The grid is overrun. Outrun the swarm, shred everything that moves, chain kills for a score multiplier, topple giant bosses, complete contracts, and stack augments between waves. Every fifth wave wakes a colossal boss.

## Play

- **Online:** https://yahyahackedyouu.github.io/
- **Offline:** open `index.html` in any modern browser and press **START RUN**.

On a phone or tablet, NEON PURGE detects touch input automatically and switches to a twin-stick layout with an optional aim-assist/auto-fire mode. On desktop, clicking **START RUN** or the arena focuses the game for keyboard input. Options shows the currently detected control layout. Keyboard handling accepts both physical key positions and printed WASD/arrow keys, so non-QWERTY, virtual, and remote keyboards work too.

## Controls

### Desktop

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` or arrow keys | Move |
| Mouse | Aim |
| Hold left mouse button | Fire |
| `Space` or `Shift` | Phase Dash (brief invulnerability + burst of speed) |
| `1` `2` `3` | Pick an augment on level-up |
| `P` or `Esc` | Pause / resume |
| `M` | Mute / unmute |
| `Enter` | Start / retry from menu or game over |

### Touch (phones and tablets)

| Input | Action |
| --- | --- |
| Left stick | Move |
| Right stick | Aim + fire |
| DASH button | Phase Dash |
| Pause button (top-right) | Pause, contracts, options, restart or quit |
| Release sticks | Aim assist auto-targets and fires (can be changed in Options) |

Left-handed players can swap the sticks in Options, and stick size can be set to Compact, Standard or Large.

## What's inside

- **Desktop and mobile detection:** automatic touch layout, twin-stick joysticks, dynamic zoom so phones see enough of the arena, haptic feedback on supported phones, and a manual control-layout override.
- **Three giant bosses:** the **Overseer** (radial bursts and aimed fans), the **Colossus** (huge armored octagon with multi-ring ground slams), and the **Hive Queen** (rotating spiral bullet streams and swarms). Each has three phases, tier scaling, unique attacks and giant models.
- **Rotating contracts:** every run issues three missions such as *Exterminator*, *Weak Point*, *Phase Runner*, *Core Harvester*, *Chain Reaction*, *Untouched*, *Giant Breaker* and *Deep Run*. Completing one pays out score, repairs, XP or **Overdrive** and immediately issues a fresh contract. On phones the contract list stays out of your way during play and lives in the pause screen.
- **Daily Directive:** one shared daily objective per calendar day (kills, score, wave or contracts) with progress saved across runs. Claim it for +1,000 score, a full repair and 8 seconds of Overdrive.
- **Pilot Frames:** choose Vanguard (balanced, +10% XP), Striker (+15% fire rate, +12% speed, -20 integrity) or Juggernaut (+40 integrity, +18% damage, -8% speed).
- **Three difficulties:** Recruit, Pilot and Nightmare (tougher, faster, denser waves with a x1.5 score multiplier).
- **Options panel:** control layout, difficulty, aim assist, stick size, left-handed sticks, screen shake, damage numbers and master volume. Settings save automatically on the device.
- **12 stackable augments:** fire rate, damage, split shot, piercing, critical hits, movement speed, dash cooldown, magnet, ricochet, max integrity, Adrenaline (low-HP fire rate/speed boost) and Bounty Hunter (score + heal drop chance).
- **Endless escalating waves:** more enemies, elites, tougher health pools and faster projectiles, with telegraphed spawn markers. Every fifth wave is a giant boss; tiers rotate between the three boss types and keep scaling.
- **Score chasing and sharing:** kill-chain multiplier, wave-clear bonuses, boss bounties, contract bonuses, Overdrive and a personal best saved locally. The game-over screen can copy a ready-to-send score challenge for your group chat.
- **Game feel:** particles, additive glows, screen shake, hit-stop, dash ghosts, floating damage numbers, enemy bullet telegraphs and a fully synthesized Web Audio soundtrack and SFX (no audio files needed).
- **Clean HUD:** compact desktop HUD with a mission tracker, and a stripped-back phone HUD that keeps only health, level, wave, score and pause controls on screen. A small one-line notice handles contract and daily updates on phones.
- **Camera that follows you:** the camera overscans past the arena walls so the pilot stays clear of the HUD and touch controls, even in the corners and during boss fights.

## Files

```
index.html   Markup: canvas, HUD, touch controls, menus, overlays
style.css    Layout, theming, animations and responsive design
game.js      Game loop, entities, waves, bosses, contracts, rendering, audio
README.md    You are here
```

Everything is pure HTML, CSS, Canvas 2D and Web Audio. Fonts fall back gracefully to locally available display and monospace fonts, so the game works offline.

## Updating the live site

The repository is connected to GitHub Pages from the `main` branch. After changing files:

```powershell
cd C:\Users\aland\Desktop\agario
git add .
git commit -m "Describe your change"
git push
```

The live URL updates automatically in about 30 to 60 seconds. Use `Ctrl+F5` if the old assets are cached.
