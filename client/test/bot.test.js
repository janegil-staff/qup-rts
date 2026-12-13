// client/test/bot.test.js
// Whole matches against the bot, in Node, through the in-page network:
// the same code path as "Play vs bot" in the browser.
import { test } from "node:test";
import assert from "node:assert/strict";
import ts from "../../core/test/load-tickstep.js";
import * as core from "../../core/src/index.js";
import { Session } from "../session.js";
import { LocalNetwork } from "../local-net.js";
import { Bot } from "../bot.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Run a local match; `players` are "idle" or a bot difficulty. */
async function match(players, { maxFrames = 12_000, latencyMs = 5, jitterMs = 5 } = {}) {
  const net = new LocalNetwork({ latencyMs, jitterMs });
  const events = [[], []];
  const sessions = net.endpoints().map(
    (ws, i) =>
      new Session({ ts, core, ws, room: "LOCAL", name: `P${i}`, onEvent: (t, d) => events[i].push([t, d]) }),
  );
  const bots = sessions.map((s, i) =>
    players[i] === "idle" ? null : new Bot(s, { core, ts, difficulty: players[i] }),
  );
  try {
    for (let i = 0; i < 50 && !sessions.every((s) => s.state === "playing"); i++) await sleep(5);
    assert.ok(sessions.every((s) => s.state === "playing"), "match started");
    let frame = 0;
    for (; frame < maxFrames && sessions.some((s) => s.state === "playing"); frame++) {
      bots.forEach((b) => b?.think());
      sessions.forEach((s) => s.frame());
      if (frame % 20 === 0) await sleep(latencyMs + jitterMs + 2);
      else await sleep(0);
    }
    for (let i = 0; i < 100 && sessions.some((s) => s.state === "playing"); i++) {
      sessions.forEach((s) => s.frame());
      await sleep(5);
    }
    return { sessions, events, frames: frame };
  } finally {
    net.destroy();
  }
}

test("bot beats a player who does nothing, and both clients agree", { timeout: 180_000 }, async () => {
  const { sessions, events } = await match(["idle", "normal"]);
  const [a, b] = sessions;
  assert.equal(a.state, "ended", `a is ${a.state}`);
  assert.equal(b.state, "ended");
  assert.equal(a.game.winner, 1, "the bot (player 1) wins");
  assert.equal(core.hashGame(a.game), core.hashGame(b.game));
  assert.ok(!events.flat().some(([t]) => t === "desync"));
  console.log(`  normal bot won at tick ${a.game.tick} (${(a.game.tick / 20 / 60).toFixed(1)} min)`);
});

test("hard bot vs easy bot: full game stays in sync", { timeout: 180_000 }, async () => {
  const { sessions, events } = await match(["easy", "hard"]);
  const [a, b] = sessions;
  assert.equal(a.state, "ended", `a is ${a.state}`);
  assert.equal(a.game.winner, b.game.winner);
  assert.equal(core.hashGame(a.game), core.hashGame(b.game));
  assert.ok(!events.flat().some(([t]) => t === "desync"));
  console.log(`  winner: ${a.game.winner === 1 ? "hard" : "easy"} bot at tick ${a.game.tick} (${(a.game.tick / 20 / 60).toFixed(1)} min)`);
});

test("local network: closing one side tells the other", async () => {
  const net = new LocalNetwork({ latencyMs: 1, jitterMs: 0 });
  const got = [];
  const [s0, s1] = net.endpoints();
  s1.addEventListener("message", (e) => got.push(JSON.parse(e.data)));
  s0.send(JSON.stringify({ type: "join", name: "A" }));
  s1.send(JSON.stringify({ type: "join", name: "B" }));
  await sleep(5);
  assert.ok(got.some((m) => m.type === "start"));
  s1.send(JSON.stringify({ type: "input", player: 0, tick: 4, cmds: [] })); // spoofed id is replaced
  s0.close();
  await sleep(10);
  assert.ok(got.some((m) => m.type === "left" && m.player === 0));
  net.destroy();
});
