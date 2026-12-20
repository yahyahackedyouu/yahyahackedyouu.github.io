# NEON PURGE

A fast top-down 2D arena shooter for desktop and phone, with a planet campaign, a ranked duel arena and an online leaderboard. Runs in the browser with no build step.

Play online: **https://yahyahackedyouu.github.io/**

## Game modes

### Planets (campaign)

- Five planets, each with five levels. Levels 1 to 4 are wave clears. Level 5 is a boss fight.
- Kills and level clears pay credits. Credits are kept even if you fail a level, so you can replay earlier levels to farm them.
- Spend credits in the Ship Bay on six permanent upgrades: Hull Plating, Plasma Cannon, Rapid Loader, Ion Engine, Phase Coils and Salvage Rig.
- Enemy health scales with the planet, the level, your ship upgrades and your level inside the run. Enemy attack patterns do not get extra skills, they just take more punishment.
- Beating a planet boss unlocks the next planet.
- Aim is fully manual here. There is no aimbot on planets.

### Ranked Duel (async PvP)

- Fight another pilot's saved ship. If that pilot is offline, an AI flies their ship using their real frame, upgrades and stats.
- Aim is automatic for both ships in Ranked, and both ships fire on their own. You steer, dodge and Phase Dash.
- Before a duel you pick an arena stake: 50, 150 or 400 credits.
- Win: you get your stake back plus the same amount again, and your rating goes up.
- Lose: your stake stays in the arena and your rating goes down.
- Offline pilots' credit wallets are never touched while they are away. Only their rating and win/loss record change when their AI ship fights.
- Matchmaking looks for real pilots near your rating and fills gaps with built-in sparring pilots.

### Endless

The classic mode, unchanged. Survive escalating waves, take contracts on each run, pick augments on level up and chase a personal best. Aim is manual.

## Accounts and cloud saves

- You can play as a guest right away. Guest progress is saved in the browser on that device.
- Creating an account uploads your credits, upgrades and planet progress, and puts you on the online leaderboard.
- Accounts use Supabase Auth with email and password. Saves live in a Postgres database that only your signed-in session can change, through database functions. The publishable key in the browser cannot read or write other players' rows directly.
- Signing out keeps the current progress on the device as guest progress. Signing back in loads your cloud save.
- Online features need a connection. If the arena is unreachable, guest duels still work against sparring AI and are marked as saved on the device only.

## Controls

### Desktop

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` or arrow keys | Move |
| Mouse | Aim (Planets and Endless) |
| Hold left mouse button | Fire (Planets and Endless) |
| Auto | Aim and fire (Ranked Duel only) |
| `Space` or `Shift` | Phase Dash |
| `1` `2` `3` | Pick an augment on level up |
| `P` or `Esc` | Pause or resume |
| `M` | Mute or unmute |
| `Enter` | Start or confirm from menus |

### Touch

| Input | Action |
| --- | --- |
| Left stick | Move |
| Right stick | Aim and fire (Planets and Endless) |
| DASH button | Phase Dash |
| Ranked Duel | Left stick moves, DASH button dashes, aim is automatic |
| Pause button | Pause, contracts, options, restart or quit |

Options include control layout, Endless difficulty, stick size, left-handed sticks, screen shake, damage numbers and master volume.

## What's inside

- **Planet campaign:** 5 planets times 5 levels, 5 bosses, credits, permanent ship upgrades and scaling enemy health.
- **Ranked arena:** async duels against saved ships, aimbot steering combat, arena stakes, Elo style rating and a live leaderboard sorted by power or rating.
- **Accounts:** email and password sign up, guest play, cloud save sync, leaderboard profile and safe sign out.
- **Endless mode:** rotating contracts, Daily Directive, 12 augments, Overdrive, giant bosses every fifth wave and personal bests.
- **Bosses:** Overseer, Colossus and Hive Queen with multiple phases and tier scaling.
- **Mobile and desktop:** automatic touch detection, twin-stick layout, clean phone HUD, responsive camera that follows you into every corner.
- **Game feel:** particles, glows, screen shake, hit stop, dash ghosts, damage numbers and a synthesized Web Audio soundtrack.

## Files

```
index.html              Markup for the game, HUD, overlays and screens
style.css               Layout, themes, responsive rules and animations
game.js                 Game loop, modes, bosses, campaign, duel engine, UI logic
online.js               Supabase auth, cloud save, leaderboard and matchmaking client
vendor/supabase.min.js  Supabase JS client used by online.js
README.md               You are here
```

## Online backend

The online layer uses a Supabase project (`neon-purge`). The browser only receives the publishable key. Data access goes through database functions with security definer:

- `check_pilot_name`, `create_profile`, `get_my_profile`, `sync_profile` for accounts and cloud saves.
- `find_ranked_match` and `finish_ranked_match` for matchmaking, staked rewards and rating changes.
- `get_leaderboard` for the power and rating boards.

The `profiles` table has row level security enabled and no direct table grants for anon or authenticated roles. Secrets and the database password are never stored in this repository.

Ranked results are reported by the game client after the duel. The database validates the stake, credits, opponent and rating math, but it does not re-simulate the fight. Treat the board as a friendly community ranking, not a tournament anti-cheat system.

## Updating the live site

```powershell
cd C:\Users\aland\Desktop\agario
git add .
git commit -m "Describe your change"
git push
```

GitHub Pages updates in about 30 to 60 seconds. Use `Ctrl+F5` if old assets are cached.
