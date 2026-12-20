# NEON PURGE

A fast top-down **2D arena shooter** for desktop and phone with **live-server co-op adventures**, friends by username, a planet campaign, ranked duels and an online leaderboard.

The existing static site at **https://yahyahackedyouu.github.io/** can host the campaign, Ranked and Endless, but live co-op and friends need the Node server in this repo — run it locally below or deploy it (config included).

## Play now (local server)

The co-op server is included in this repo. It serves the game and hosts live squads over WebSocket.

```powershell
cd C:\Users\aland\Desktop\agario
npm install
npm start
```

Open **http://localhost:8080**. Everyone who can reach that server (same Wi-Fi/LAN, or the public URL after you deploy it) can play together in the same squads.

Run the automated server + simulation checks with `npm test`.

## Co-op Adventures (live, 1–4 pilots)

Open **CO-OP ADVENTURES** from the main menu to enter the Squad Hub.

- **Quick Play** drops you into an open public adventure — or spins up a fresh public run that anyone can join mid-fight.
- **Create Party** opens a private lobby. Invite friends from the Friends list, share the 4-character squad code, or switch the party to **Open to Everyone**.
- **Open Adventures** lists public squads you can join right now, including runs already in progress (up to 4 pilots).
- **Late joiners** get a catch-up link: they match the squad's average level with automatic augments and spawn with a short shield.
- **All enemies are server-authoritative and shared** — every pilot shoots the same health bars and bosses. Bosses appear every 5th wave and cycle between the Overseer, Colossus and Hive Queen.
- **Shared XP + team score**: every kill feeds the whole squad, with a shared chain multiplier. If a pilot goes down, they reboot automatically after 6 seconds while any teammate is still flying. Clearing a wave brings every downed pilot back. A run ends only when the whole squad is down at once.
- **No pause online**: opening the Squad Menu (P / Esc) does not pause the shared world, so use **Leave Adventure** if you want to stop.
- **Manual aim** everywhere in co-op (mouse on desktop, right stick on phone).

### Friends by username

- The first time you open the Squad Hub you claim a **pilot callsign** (2–18 characters: letters, numbers, spaces, `_` or `-`). It is linked to that browser via a private token and saved locally.
- Add a friend by typing their **exact callsign** into **Add friend by username**. They receive the request in their Squad Hub and can accept or decline.
- Your Friends list shows live presence: online, in a lobby, or in an adventure. Use **Invite** to pull an online friend into your party, or **Join** to jump into their lobby/adventure if there is room.
- Squad invites, friend requests and friend accepts arrive as in-app notifications and in the hub lists.
- Friend lists, pending requests and callsigns are stored on the Node server in `data/store.json` (or `DATA_DIR`/`STORE_FILE`). They are separate from your Supabase cloud account (which still handles email sign-in, credits, ship upgrades, ranked and the leaderboard).

## Harder enemies + slower level-ups

This update rebalances difficulty across every mode, including co-op:

- **Tougher enemies**: normal enemy health is multiplied by **1.7×** and bosses by **1.45×**, on top of the existing wave/planet scaling. Co-op enemies also gain health per extra pilot (+50% normal, +62% boss per additional pilot) and wave spawn counts scale with squad size.
- **Bigger, clearer health bars**: every enemy shows a larger health bar, and damaged enemies, elites and Brutes show numeric HP. The boss HUD shows its current HP next to its phase. Enemy health is rounded cleanly so full-health enemies always read full.
- **Slower level-ups**: the XP curve is much steeper.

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

- In co-op, shared XP is additionally divided by squad size scaling so a four-pilot squad still has to earn its upgrades. Level-up cards appear without pausing the fight; picks are sent to the server and stack exactly like solo augments.

## Other game modes (preserved)

- **Planets (campaign)**: five planets × five levels, credits, permanent Ship Bay upgrades, a boss on level 5 of each planet. Enemies keep their attack patterns but now have the tougher health values above.
- **Ranked Duel**: async PvP against another pilot's saved ship (AI-flown if they are offline), stakes, Elo-style rating and leaderboard. Auto-aim is Ranked-only.
- **Endless**: classic wave survival with contracts, Daily Directive, Overdrive, 12 augments and giant bosses every fifth wave.
- **Accounts & cloud saves**: optional Supabase email/password sign-in for cloud campaign progress and leaderboard profile. If you sign in, your account pilot name is suggested when claiming a live callsign.

## Controls

### Desktop

| Input | Action |
| --- | --- |
| `W` `A` `S` `D` or arrow keys | Move |
| Mouse | Aim (all modes except Ranked) |
| Hold left mouse button | Fire |
| `Space` or `Shift` | Phase Dash |
| `1` `2` `3` | Pick an augment |
| `P` or `Esc` | Pause / Squad Menu (co-op keeps running) |
| `M` | Mute / unmute |
| `Enter` | Confirm from menus / result screens |

### Touch

| Input | Action |
| --- | --- |
| Left stick | Move |
| Right stick | Aim and fire |
| DASH button | Phase Dash |
| Pause button | Pause, options, contracts or leave |

Options include control layout, Endless difficulty, stick size, left-handed sticks, screen shake, damage numbers and master volume.

## Deploying for friends on the internet

The repo is ready to deploy as a Node web service. `render.yaml` is a Render Blueprint, and a `Procfile` is included for Railway/Heroku-style hosts.

1. Push this repo to GitHub.
2. Create a new **Web Service** on [Render](https://render.com) (or any Node host) from the repo. Render can read `render.yaml` automatically:
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check: `/health`
   - Node 18+ required.
3. Open the public HTTPS URL Render gives you. The game is served there and the client automatically connects to `wss://<your-service>/ws`.
4. Share that URL with friends. They open it, claim a callsign, add each other by username, and squad up.

Notes:

- Most free hosts use an ephemeral filesystem. To keep pilot callsigns and friend lists across restarts/redeploys, attach a persistent disk and set `DATA_DIR` to a folder on it (for example `/var/data`). Without a disk everything still works for the life of the instance.
- To keep using GitHub Pages (static-only) as the game front end, deploy the Node server separately and put its WebSocket address in `CONFIGURED_SERVER` near the top of `coop.js` (for example `wss://neon-purge-coop.onrender.com/ws`), or share links like `https://your-site/?server=wss://your-server/ws`. On a static page with no server configured, the Squad Hub shows a **Connect to the adventure server** box where players can paste the address.
- `ws://` only works on local/LAN pages served over `http://`. Public HTTPS pages must use a `wss://` server URL.

### Server environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `8080` | HTTP + WebSocket port |
| `HOST` | `0.0.0.0` | Bind address |
| `DATA_DIR` | `./data` | Folder for `store.json` |
| `STORE_FILE` | `$DATA_DIR/store.json` | Full path to the pilot/friends store |

HTTP endpoints: `/` (game), `/health` (JSON status), `/api/info` (open rooms summary), `/ws` (WebSocket). Server internals, source files like `server.js`, and `data/` are never served over HTTP.

## Files

```
index.html              Markup: HUD, menus, Squad Hub, overlays
style.css               Layout, themes, responsive rules and co-op hub styling
game.js                 Client game loop, modes, bosses, campaign, duel engine, co-op client rendering/input
coop.js                 Live client: pilot callsign linking, friends, invites, lobbies, Squad Hub UI
coop-sim.js             Authoritative server-side co-op simulation (40 Hz tick, 20 Hz snapshots)
server.js               HTTP static server + WebSocket backend (pilots, friends, presence, squads, matchmaking)
online.js               Supabase auth, cloud save, leaderboard and ranked matchmaking client
vendor/supabase.min.js  Supabase JS client used by online.js
tests/server.test.js    Unit + integration checks for the simulation and live server (`npm test`)
package.json            Node dependencies + scripts
render.yaml / Procfile  One-click style deployment configs
data/store.json         Runtime pilot + friend store (created automatically, git-ignored)
```

## Updating the live static site

```powershell
git add .
git commit -m "Describe your change"
git push
```

GitHub Pages updates in about 30 to 60 seconds (use `Ctrl+F5` if assets are cached). Remember that GitHub Pages alone cannot run WebSockets — deploy `server.js` (Render config included) for online co-op and friends.
