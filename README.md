# Qup RTS

> **Example game for [tickstep](https://github.com/janegil-staff/tickstep-rs)**, a deterministic lockstep toolkit in Rust + WebAssembly
> · [crates.io/crates/tickstep](https://crates.io/crates/tickstep) · [npm: tickstep-wasm](https://www.npmjs.com/package/tickstep-wasm)

A 1v1 browser real-time strategy game with **deterministic lockstep networking**. Both players run the full simulation locally and only send each other their *commands*. The simulation uses [`tickstep-wasm`](https://www.npmjs.com/package/tickstep-wasm) (Rust compiled to WebAssembly) for fixed-point math, the seeded RNG, state hashing and tick scheduling, so both clients stay bit-identical. Desyncs are detected within 10 ticks.

## Run it

```bash
npm install
bash scripts/copy-assets.sh "/path/to/Tiny Swords (Free Pack)"   # sprites, see below
npm start            # http://localhost:3000
npm test             # core + server + full headless match over WebSockets
```

Open two browser windows: create a game in one, join it from the other.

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
client/     static browser client (served by the server)
  session.js         lockstep session, DOM-free (also used by the Node e2e test)
  main.js            lobby, input, game loop
  render/            sprite definitions, asset loader, renderer
scripts/copy-assets.sh  copy the Tiny Swords sprites into client/assets
```

## REST + WebSocket API

| | |
|---|---|
| `GET /api/rooms` | open public rooms |
| `POST /api/rooms` `{ public?: boolean }` | create a room → `{ code }` |
| `GET /api/rooms/:code` | room info |
| `WS /ws` | `join` → `joined`, `lobby`, `start {seed, inputDelay, tickRate}` · `input {tick, cmds}` · `hash {tick, hash}` · `left` |

## Deploying

The server needs long-lived WebSockets, so use a normal Node host (a DigitalOcean droplet or App Platform, Render, Fly.io). Vercel's serverless functions won't work for this. It's one process with in-memory rooms. Behind nginx, proxy `/ws` with `Upgrade`/`Connection` headers.

## License

Code: MIT. Graphics: [Tiny Swords](https://pixelfrog-assets.itch.io/tiny-swords) by Pixel Frog, not included in this repo (see [Graphics](#graphics)).
