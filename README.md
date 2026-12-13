# Qup RTS

> **Example game for [tickstep](https://github.com/janegil-staff/tickstep-rs)**, a deterministic lockstep toolkit in Rust + WebAssembly
> · [crates.io/crates/tickstep](https://crates.io/crates/tickstep) · [npm: tickstep-wasm](https://www.npmjs.com/package/tickstep-wasm)

![Knights and archers clashing in Qup RTS](docs/battle.gif)

A 1v1 browser real-time strategy game with **deterministic lockstep networking**. Both players run the full simulation locally and only send each other their *commands*. The simulation uses [`tickstep-wasm`](https://www.npmjs.com/package/tickstep-wasm) (Rust compiled to WebAssembly) for fixed-point math, the seeded RNG, state hashing and tick scheduling, so both clients stay bit-identical. Desyncs are detected within 10 ticks.

## Play it

**Play vs bot** runs entirely in your browser: the bot gets its own lockstep session and talks to yours over an in-page network with simulated lag, so the match goes through exactly the same `Lockstep`, input delay and desync checks as an online game. No server is needed.

**Online 1v1** needs the Node server (rooms + WebSocket relay).

```bash
npm install
bash scripts/copy-assets.sh "/path/to/Tiny Swords (Free Pack)"   # sprites, see below
npm start            # http://localhost:3000: vs bot, or online in two windows
npm test             # core, server, bot matches, full headless match over WebSockets
```

![Full match view](docs/screenshot.png)

**Controls:** drag to select · right-click ground to move, enemy to attack · `Q` warrior · `W` archer · `S` stop · `A` select all

## Graphics

The art is Pixel Frog's [Tiny Swords (Free Pack)](https://pixelfrog-assets.itch.io/tiny-swords). `scripts/copy-assets.sh` copies just the 36 sprites the game uses into `client/assets/` with simple names. That folder is gitignored so the repo doesn't redistribute the pack; copy the assets on your server too when deploying (or commit them only in a private repo). Without the sprites the game still runs with plain shapes.

Rendering lives in `client/render/` and only **reads** game state. Animation, facing, arrows, explosions and map decoration are purely visual, so they can never cause a desync. Map decoration is placed from the match seed, so both players see the same map.

## How it works

```
 client A                         server (relay)                       client B
 ┌──────────────┐  input(tick, cmds)  ┌────────────┐  input(player, ...)  ┌──────────────┐
 │ Session      │ ──────────────────▶ │ rooms,     │ ───────────────────▶ │ Session      │
 │  Lockstep    │ ◀────────────────── │ seed,      │ ◀─────────────────── │  Lockstep    │
 │  core.step() │  hash(tick, hash)   │ relay only │                      │  core.step() │
 └──────────────┘                     └────────────┘                      └──────────────┘
```

- **20 ticks/s, 4-tick input delay** (200 ms). A command for tick `t` is sent while the clients are still at `t − 4`, so it normally arrives before anyone needs it. If it doesn't, that client waits for it.
- The **server never simulates**. It creates rooms, picks the seed, and relays messages. Player ids are taken from the socket, never from the message, so nobody can send input as someone else.
- Every 10 ticks each client sends a 64-bit **state hash**. A mismatch ends the match with "Desync at tick N".
- Commands come from the network, so `core` **validates everything** (ownership, gold, queue size, ids, coordinates). Invalid commands are ignored the same way on every client.

### How Qup RTS uses tickstep

| tickstep-wasm | Used for | Where |
|---|---|---|
| `Lockstep` | input buffer, 4-tick input delay, waiting for the other player, hash comparison | `client/session.js` |
| `Rng` | all randomness in the simulation (spawn spread) | `core/src/game.js` |
| `StateHasher` | 64-bit state hash every 10 ticks for desync detection | `hashGame` in `core/src/game.js` |
| `vecMoveTowardMany` | every unit's movement in one call per tick | `step` in `core/src/game.js` |
| `vecWithin` | exact attack-range checks (no square root, no rounding) | `inReach` in `core/src/game.js` |
| `vecFromAngle`, `fxPi` | units spawn on an arc in front of their castle | `step` in `core/src/game.js` |
| `fxFromInt`, `fxFromRatio`, `fxMul` | fixed-point positions, speeds and distances | everywhere in `core/` |
| `fxToNumber` | converting to floats for drawing only | `client/render/` |

Each tick, units first all decide (target, attack) from the same positions, then all move together in a single `vecMoveTowardMany` call. That keeps movement independent of processing order. The whole simulation takes about 0.3 ms per tick with 80 units fighting, against a 50 ms budget at 20 ticks/s.

### Determinism rules in `core/`

- Positions are raw fixed-point `BigInt`s. Floats are used only for drawing.
- Anything random comes from the shared seeded `Rng`.
- Entities live in an array sorted by id and are always processed in that order.

## Layout

```
core/       deterministic game simulation (no DOM, no network)
  src/constants.js   all gameplay numbers
  src/game.js        createGame, applyCommand, step, hashGame
server/     Express + ws relay
  src/routes/        route definitions only
  src/controllers/   roomsController (REST), matchController (WebSocket relay)
  src/lib/rooms.js   in-memory room store
client/     static browser client (served by the server, or built to dist/)
  session.js         lockstep session, DOM-free (also used by the Node e2e test)
  local-net.js       in-page stand-in for the relay server (vs bot, static hosting)
  bot.js             computer opponent: trains, defends, attacks in growing waves
  main.js            lobby, input, game loop
  render/            sprite definitions, asset loader, renderer
scripts/copy-assets.sh  copy the Tiny Swords sprites into client/assets
scripts/build-static.mjs  build dist/ for static hosting
```

## REST + WebSocket API

| | |
|---|---|
| `GET /api/rooms` | open public rooms |
| `POST /api/rooms` `{ public?: boolean }` | create a room → `{ code }` |
| `GET /api/rooms/:code` | room info |
| `WS /ws` | `join` → `joined`, `lobby`, `start {seed, inputDelay, tickRate}` · `input {tick, cmds}` · `hash {tick, hash}` · `left` |

## Deploying the static version (Vercel)

The "Play vs bot" mode needs no server, so the game can be hosted as a static site. The build includes your local sprites, and you deploy it from your own machine, so the sprites never go into git.

```bash
npm run build:static            # -> dist/ (page, core, tickstep WASM, sprites)
npx vercel deploy dist --prod   # first time: log in and accept the defaults
```

The static build hides the online lobby automatically.

## Deploying on Railway (online 1v1)

Railway runs the `Dockerfile` straight from this repo and supports WebSockets. The sprites aren't in this repo, so the server can download them at startup from a **private** repo of your own:

1. Put the contents of `client/assets/` in a private GitHub repo (e.g. `qup-rts-assets`), so the repo has `units/`, `terrain/`, `buildings/` and `fx/` at the top.
2. Create a fine-grained GitHub token with **read-only Contents** access to just that repo.
3. In Railway: **New Project → Deploy from GitHub repo → qup-rts**, then set these variables:

| Variable | Value |
|---|---|
| `ASSETS_TARBALL_URL` | `https://api.github.com/repos/<you>/qup-rts-assets/tarball/main` |
| `ASSETS_TOKEN` | the read-only token |
| `ALLOWED_ORIGINS` | your Railway URL, e.g. `https://qup-rts-production.up.railway.app` |

4. **Settings → Networking → Generate Domain**, and set the health check path to `/health`.

Keep it at one replica: rooms live in memory. Without the asset variables the game still runs with plain shapes.

## Deploying (DigitalOcean droplet + Docker)

The server needs long-lived WebSockets, so it runs on a normal server, not on Vercel. It's one container behind nginx. The sprites stay out of the image and are mounted from the droplet.

**One-time setup on the droplet** (Docker and nginx installed):

```bash
sudo mkdir -p /opt/qup-rts && sudo chown $USER /opt/qup-rts
git clone https://github.com/janegil-staff/qup-rts /opt/qup-rts
cd /opt/qup-rts
cp .env.example .env && nano .env        # HOST_PORT, ALLOWED_ORIGINS=https://your-domain
```

**Sprites, from your Mac:**

```bash
bash scripts/upload-assets.sh root@your-droplet-ip /opt/qup-rts
```

**nginx + HTTPS:** point a DNS A record at the droplet, then copy `deploy/nginx/qup-rts.conf` to `/etc/nginx/sites-available/`, set your domain and `HOST_PORT`, enable it, and run `certbot --nginx -d your-domain`.

**Deploy, and every update after:**

```bash
cd /opt/qup-rts && bash deploy/deploy.sh   # git pull, rebuild, restart, health check
```

| Env (`.env`) | Default | |
|---|---|---|
| `HOST_PORT` | `3100` | port on the droplet that nginx proxies to |
| `ALLOWED_ORIGINS` | (any) | comma-separated sites allowed to open the WebSocket |
| `MAX_ROOMS` | `500` | rooms kept in memory at once |

Rooms live in memory, so a restart ends running matches. The server pings every client every 25 s, drops dead connections, and closes sockets cleanly on `docker stop`.

## License

Code: MIT. Graphics: [Tiny Swords](https://pixelfrog-assets.itch.io/tiny-swords) by Pixel Frog, not included in this repo (see [Graphics](#graphics)).
