// core/src/game.js
// Deterministic RTS simulation. Everything that affects game state uses
// integers or raw fixed-point BigInts from tickstep-wasm, never floats,
// and entities are always processed in ascending id order.
//
// tickstep-wasm features used here:
//   Rng                 all randomness (spawn spread)
//   vecFromAngle        spawn positions on an arc in front of the castle
//   vecWithin           exact attack-range checks (no square root)
//   vecMoveTowardMany   every unit's movement in one call per tick
//   StateHasher         per-tick desync hash (hashGame)
import {
  AGGRO_RANGE,
  CASTLE,
  CASTLE_POSITIONS,
  INCOME_AMOUNT,
  INCOME_EVERY,
  KIND_CODE,
  MAP_H,
  MAP_W,
  MAX_IDS_PER_COMMAND,
  MAX_QUEUE,
  MAX_UNITS,
  START_GOLD,
  UNIT_RADIUS,
  UNITS,
} from "./constants.js";

const sq = (v) => v * v;

/**
 * Create a new match.
 * @param ts the initialised tickstep-wasm module
 */
export function createGame(ts, { seed, playerCount = 2 }) {
  if (playerCount !== 2) throw new Error("only 2 players are supported for now");
  const F = (n) => ts.fxFromInt(n);
  const stats = {};
  for (const [kind, u] of Object.entries(UNITS)) {
    stats[kind] = {
      ...u,
      speed: ts.fxFromRatio(u.speed[0], u.speed[1]),
      reach: F(u.range),
    };
  }

  const game = {
    ts,
    stats,
    tick: 0,
    rng: new ts.Rng(seed >>> 0),
    nextId: 1,
    winner: null,
    players: [],
    entities: [],
    consts: {
      aggro2: sq(F(AGGRO_RANGE)),
      castleR: F(CASTLE.radius),
      unitR: F(UNIT_RADIUS),
      sep2: sq(F(UNIT_RADIUS * 2)),
      push: ts.fxFromRatio(1, 2),
      pi: ts.fxPi(),
      mapW: F(MAP_W),
      mapH: F(MAP_H),
    },
  };

  for (let p = 0; p < playerCount; p++) {
    const [cx, cy] = CASTLE_POSITIONS[p];
    const castle = spawn(game, p, "castle", F(cx), F(cy), CASTLE.hp);
    game.players.push({ gold: START_GOLD, castleId: castle.id, queue: [] });
  }
  return game;
}

function spawn(game, owner, kind, x, y, hp) {
  const e = { id: game.nextId++, owner, kind, x, y, hp, cooldown: 0, order: null, target: 0 };
  game.entities.push(e); // ids only grow, so the array stays sorted by id
  return e;
}

const byId = (game, id) => game.entities.find((e) => e.id === id);
const unitCount = (game, p) => game.entities.filter((e) => e.owner === p && e.kind !== "castle").length;
const isInt = (v) => Number.isInteger(v);
const clampInt = (v, lo, hi) => Math.min(hi, Math.max(lo, v | 0));

/**
 * Apply one command from `player`. Commands come from the network, so
 * every field is checked; anything invalid is ignored on all clients alike.
 * Returns true if the command did something.
 */
export function applyCommand(game, player, cmd) {
  if (!cmd || typeof cmd !== "object" || game.winner !== null) return false;
  const pl = game.players[player];
  const F = (n) => game.ts.fxFromInt(n);

  switch (cmd.t) {
    case "train": {
      const s = game.stats[cmd.kind];
      if (!Object.hasOwn(UNITS, cmd.kind) || !s) return false;
      if (pl.queue.length >= MAX_QUEUE) return false;
      if (unitCount(game, player) + pl.queue.length >= MAX_UNITS) return false;
      if (pl.gold < s.cost) return false;
      pl.gold -= s.cost;
      pl.queue.push({ kind: cmd.kind, left: s.trainTicks });
      return true;
    }
    case "move":
    case "attack": {
      if (!Array.isArray(cmd.ids) || cmd.ids.length > MAX_IDS_PER_COMMAND) return false;
      let order;
      if (cmd.t === "move") {
        if (!isInt(cmd.x) || !isInt(cmd.y)) return false;
        order = { type: "move", x: F(clampInt(cmd.x, 0, MAP_W)), y: F(clampInt(cmd.y, 0, MAP_H)) };
      } else {
        const target = isInt(cmd.target) ? byId(game, cmd.target) : undefined;
        if (!target || target.owner === player) return false;
        order = { type: "attack", target: target.id };
      }
      let any = false;
      for (const id of new Set(cmd.ids)) {
        const e = isInt(id) ? byId(game, id) : undefined;
        if (!e || e.owner !== player || e.kind === "castle") continue;
        e.order = { ...order };
        e.target = order.type === "attack" ? order.target : 0;
        any = true;
      }
      return any;
    }
    case "stop": {
      if (!Array.isArray(cmd.ids) || cmd.ids.length > MAX_IDS_PER_COMMAND) return false;
      for (const id of cmd.ids) {
        const e = isInt(id) ? byId(game, id) : undefined;
        if (e && e.owner === player && e.kind !== "castle") {
          e.order = null;
          e.target = 0;
        }
      }
      return true;
    }
    default:
      return false;
  }
}

const radiusOf = (game, e) => (e.kind === "castle" ? game.consts.castleR : game.consts.unitR);

function inReach(game, e, t) {
  const reach = game.stats[e.kind].reach + radiusOf(game, t);
  return game.ts.vecWithin(e.x, e.y, t.x, t.y, reach);
}

function nearestEnemy(game, e) {
  let best = null;
  let bestD = game.consts.aggro2;
  for (const o of game.entities) {
    if (o.owner === e.owner || o.hp <= 0) continue;
    const d = sq(o.x - e.x) + sq(o.y - e.y);
    if (d < bestD) {
      best = o;
      bestD = d;
    }
  }
  return best;
}

/**
 * Advance one tick. `commands[p]` is the array of commands from player p.
 */
export function step(game, commands) {
  if (game.winner !== null) {
    game.tick++;
    return;
  }
  const { ts } = game;

  // 1. commands, in player order
  commands.forEach((cmds, p) => {
    if (!Array.isArray(cmds) || p >= game.players.length) return;
    for (const c of cmds.slice(0, 32)) applyCommand(game, p, c);
  });

  // 2. income and production
  game.players.forEach((pl, p) => {
    if (game.tick % INCOME_EVERY === 0) pl.gold += INCOME_AMOUNT;
    const job = pl.queue[0];
    if (job && --job.left <= 0) {
      pl.queue.shift();
      const castle = byId(game, pl.castleId);
      if (castle) {
        // on an arc in front of the castle, facing the enemy (+-0.6 rad)
        const facing = p === 0 ? 0n : game.consts.pi;
        const angle = facing + ts.fxFromRatio(game.rng.rangeInt(-60, 60), 100);
        const [dx, dy] = ts.vecFromAngle(angle);
        const dist = ts.fxFromInt(75 + game.rng.rangeInt(0, 15));
        spawn(game, p, job.kind, castle.x + ts.fxMul(dx, dist), castle.y + ts.fxMul(dy, dist), game.stats[job.kind].hp);
      }
    }
  });

  // 3a. units decide: targeting and attacks (ascending id order).
  //     Movement is only collected here, so every unit decides from the
  //     same positions no matter its id.
  const movers = [];
  for (const e of game.entities) {
    if (e.kind === "castle" || e.hp <= 0) continue;
    const s = game.stats[e.kind];
    if (e.cooldown > 0) e.cooldown--;

    let target = e.target ? byId(game, e.target) : null;
    if (target && target.hp <= 0) target = null;
    if (!target) {
      e.target = 0;
      if (e.order?.type === "attack") e.order = null;
      // idle units look for enemies, staggered to spread the cost
      if (!e.order && (game.tick + e.id) % 4 === 0) {
        target = nearestEnemy(game, e);
        e.target = target ? target.id : 0;
      }
    }

    if (target && e.order?.type !== "move") {
      if (inReach(game, e, target)) {
        if (e.cooldown === 0) {
          target.hp -= s.damage;
          e.cooldown = s.cooldown;
        }
      } else {
        movers.push({ e, tx: target.x, ty: target.y, step: s.speed });
      }
    } else if (e.order?.type === "move") {
      movers.push({ e, tx: e.order.x, ty: e.order.y, step: s.speed, order: true });
    }
  }

  // 3b. everyone moves at once: one WASM call for all units
  if (movers.length) {
    const pos = new BigInt64Array(movers.length * 2);
    const tgt = new BigInt64Array(movers.length * 2);
    const steps = new BigInt64Array(movers.length);
    movers.forEach((m, i) => {
      pos[2 * i] = m.e.x;
      pos[2 * i + 1] = m.e.y;
      tgt[2 * i] = m.tx;
      tgt[2 * i + 1] = m.ty;
      steps[i] = m.step;
    });
    const arrived = ts.vecMoveTowardMany(pos, tgt, steps);
    movers.forEach((m, i) => {
      m.e.x = pos[2 * i];
      m.e.y = pos[2 * i + 1];
      if (m.order && arrived[i]) m.e.order = null;
    });
  }

  // 4. separation so units don't stack (pairs in id order, fixed push)
  const units = game.entities.filter((e) => e.kind !== "castle" && e.hp > 0);
  const { sep2, push, mapW, mapH } = game.consts;
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    for (let j = i + 1; j < units.length; j++) {
      const b = units[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      if (sq(dx) + sq(dy) >= sep2) continue;
      let sx = dx > 0n ? 1n : dx < 0n ? -1n : 0n;
      let sy = dy > 0n ? 1n : dy < 0n ? -1n : 0n;
      if (sx === 0n && sy === 0n) sx = (a.id + b.id) % 2 === 0 ? 1n : -1n;
      a.x -= sx * push;
      a.y -= sy * push;
      b.x += sx * push;
      b.y += sy * push;
    }
  }
  for (const u of units) {
    u.x = u.x < 0n ? 0n : u.x > mapW ? mapW : u.x;
    u.y = u.y < 0n ? 0n : u.y > mapH ? mapH : u.y;
  }

  // 5. remove the dead, check for a winner
  game.entities = game.entities.filter((e) => e.hp > 0);
  const alive = game.players
    .map((pl, p) => (byId(game, pl.castleId) ? p : -1))
    .filter((p) => p >= 0);
  if (alive.length === 1) game.winner = alive[0];
  else if (alive.length === 0) game.winner = -1; // draw

  game.tick++;
}

/** 64-bit hash of everything that matters, for desync detection. */
export function hashGame(game) {
  const h = new game.ts.StateHasher();
  h.writeU32(game.tick);
  for (const w of game.rng.state()) h.writeU32(w);
  h.writeI32(game.winner ?? -2);
  for (const pl of game.players) {
    h.writeI32(pl.gold);
    h.writeU32(pl.queue.length);
    for (const j of pl.queue) {
      h.writeU32(KIND_CODE[j.kind]);
      h.writeU32(j.left);
    }
  }
  h.writeU32(game.entities.length);
  for (const e of game.entities) {
    h.writeU32(e.id);
    h.writeU32(e.owner);
    h.writeU32(KIND_CODE[e.kind]);
    h.writeFx(e.x);
    h.writeFx(e.y);
    h.writeI32(e.hp);
    h.writeU32(e.cooldown);
    h.writeU32(e.target);
    h.writeU32(e.order ? (e.order.type === "move" ? 1 : 2) : 0);
  }
  const out = h.finish();
  h.free?.();
  return out;
}
