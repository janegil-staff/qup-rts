// core/test/game.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "./load-tickstep.js";
import { createGame, hashGame, step, UNITS, START_GOLD, TICK_RATE } from "../src/index.js";

const ids = (g, p, kind) => g.entities.filter((e) => e.owner === p && (!kind || e.kind === kind)).map((e) => e.id);

/** A scripted match: both sides train, then everyone attacks the enemy castle. */
function scripted(seed, ticks) {
  const g = createGame(ts, { seed });
  const log = [];
  for (let t = 0; t < ticks; t++) {
    const cmds = [[], []];
    for (const p of [0, 1]) {
      if (t % 40 === p * 7) cmds[p].push({ t: "train", kind: t % 80 < 40 ? "warrior" : "archer" });
      if (t > 0 && t % 300 === 0) {
        const enemyCastle = g.players[1 - p].castleId;
        cmds[p].push({ t: "attack", ids: ids(g, p, "warrior").concat(ids(g, p, "archer")).slice(0, 60), target: enemyCastle });
      }
    }
    step(g, cmds);
    log.push(hashGame(g));
  }
  return { g, log };
}

test("same seed + same commands gives identical hashes every tick", () => {
  const a = scripted(42, 1500);
  const b = scripted(42, 1500);
  assert.deepEqual(a.log, b.log);
});

test("different seed changes the game", () => {
  assert.notDeepEqual(scripted(1, 200).log.at(-1), scripted(2, 200).log.at(-1));
});

test("training costs gold and spawns a unit after trainTicks", () => {
  const g = createGame(ts, { seed: 1 });
  step(g, [[{ t: "train", kind: "warrior" }], []]);
  assert.equal(g.players[0].gold, START_GOLD - UNITS.warrior.cost + 5); // tick 0 income
  for (let i = 0; i < UNITS.warrior.trainTicks; i++) step(g, [[], []]);
  assert.equal(ids(g, 0, "warrior").length, 1);
});

test("invalid and foreign commands are ignored", () => {
  const g = createGame(ts, { seed: 1 });
  step(g, [[{ t: "train", kind: "warrior" }], [{ t: "train", kind: "dragon" }, { t: "train", kind: "__proto__" }, null, "x", 5]]);
  for (let i = 0; i < 80; i++) step(g, [[], []]);
  const mine = ids(g, 0, "warrior")[0];
  const before = g.entities.find((e) => e.id === mine);
  const x0 = before.x;
  // player 1 tries to move player 0's unit, and send garbage coordinates
  step(g, [[], [{ t: "move", ids: [mine], x: 10, y: 10 }, { t: "move", ids: [mine], x: "a", y: NaN }]]);
  step(g, [[], [{ t: "attack", ids: [mine], target: g.players[1].castleId }]]);
  assert.equal(before.order, null);
  assert.ok(before.x === x0 || before.target === 0);
  assert.equal(ids(g, 1).length, 1, "player 1 only has a castle");
});

test("cannot overspend or overfill the queue", () => {
  const g = createGame(ts, { seed: 1 });
  step(g, [Array(10).fill({ t: "train", kind: "warrior" }), []]);
  assert.equal(g.players[0].queue.length, 4); // 200 gold / 50
  assert.ok(g.players[0].gold >= 0);
});

test("a full attack eventually destroys a castle and ends the game", () => {
  const { g } = scripted(7, 60 * TICK_RATE * 4);
  assert.notEqual(g.winner, null, "someone should win within 4 minutes");
  const gold = g.players.map((p) => p.gold);
  const count = g.entities.length;
  const h = hashGame(g);
  step(g, [[{ t: "train", kind: "warrior" }], [{ t: "train", kind: "warrior" }]]);
  assert.deepEqual(g.players.map((p) => p.gold), gold, "no income or spending after game over");
  assert.equal(g.entities.length, count);
  assert.notEqual(hashGame(g), h, "tick still advances after the game ends");
});

test("units move toward a move order and stop on arrival", () => {
  const g = createGame(ts, { seed: 3 });
  step(g, [[{ t: "train", kind: "archer" }], []]);
  for (let i = 0; i < UNITS.archer.trainTicks; i++) step(g, [[], []]);
  const id = ids(g, 0, "archer")[0];
  step(g, [[{ t: "move", ids: [id], x: 400, y: 300 }], []]);
  for (let i = 0; i < 400; i++) step(g, [[], []]);
  const u = g.entities.find((e) => e.id === id);
  assert.equal(u.order, null);
  assert.ok(Math.abs(ts.fxToNumber(u.x) - 400) < 2 && Math.abs(ts.fxToNumber(u.y) - 300) < 2);
});
