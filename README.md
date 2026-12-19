# NEON PURGE

A fast top-down **2D arena shooter** that runs entirely in your browser. No build step, no dependencies, no installs — just open the game and start shooting.

The grid is overrun. Outrun the swarm, shred everything that moves, chain kills for a score multiplier, and stack augments between waves. Every fifth wave wakes an Overseer boss.

## Play

Play online at **https://yahyahackedyouu.github.io/** — no install needed.

Or open **`index.html`** locally in any modern desktop browser (Chrome, Edge, Firefox, Safari) and press **START RUN**.

## Controls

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

## What's inside

- **Twin-stick style combat** — WASD movement with mouse aiming and hold-to-fire shooting in a large scrolling arena.
- **Six hostile types** — Stalkers, Mites, Spitters, Splitters, armored Brutes, and the multi-phase **Overseer** boss every 5th wave.
- **Endless escalating waves** — more enemies, elites, tougher health pools and faster projectiles, including telegraphed spawn markers.
- **Roguelite augments** — 10 stackable upgrades chosen from random sets of three on every level-up: fire rate, damage, split shot, piercing, critical hits, movement speed, dash cooldown, magnet, ricochet and max integrity.
- **Score chasing** — kill-chain multiplier, wave-clear bonuses, boss bounties and a personal best saved locally.
- **Game feel** — particles, additive glows, screen shake, hit-stop, dash ghosts, floating damage numbers, waves of enemy bullets with clear telegraphs, and a fully synthesized Web Audio soundtrack and SFX (no audio files needed).
- **Polished UI** — animated main menu, live briefing radar, in-game HUD, wave banners, boss health bar, upgrade cards, pause screen and run summary.

## Files

```
index.html   Markup: canvas, HUD, menus, overlays
style.css    Layout, theming, animations and responsive design
game.js      Game loop, entities, waves, augments, rendering, audio
README.md    You are here
```

Everything is pure HTML, CSS, Canvas 2D and Web Audio. Fonts fall back gracefully to locally available display and monospace fonts, so the game works offline.
