// server/test/e2e.test.js
// Two headless clients play a full match through the real relay server.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import ts from "../../core/test/load-tickstep.js";
import * as core from "../../core/src/index.js";
import { Session } from "../../client/session.js";
import { start } from "../src/index.js";

let server;
let port;
before(async () => {
  server = await start(0);
  port = server.address().port;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Simple bot: trains constantly, attacks the enemy castle in waves. */
function bot(session, frame) {
  const g = session.game;
  if (!g) return;
  const me = session.me;
  if (frame % 30 === me * 11) session.command({ t: "train", kind: frame % 60 < 30 ? "warrior" : "archer" });
  if (frame % 250 === 200) {
    const ids = g.entities.filter((e) => e.owner === me && e.kind !== "castle").map((e) => e.id);
    if (ids.length) session.command({ t: "attack", ids: ids.slice(0, 60), target: g.players[1 - me].castleId });
  }
  if (frame % 97 === 50) session.command({ t: "move", ids: [999999, "x"], x: 1e9, y: -5 }); // junk
}

test("full match over WebSockets stays in sync and ends with the same winner", { timeout: 120_000 }, async () => {
  const { code } = await (await fetch(`http://127.0.0.1:${port}/api/rooms`, { method: "POST" })).json();
  const events = [[], []];
  const sessions = [0, 1].map(
    (i) =>
      new Session({
        ts,
        core,
        ws: new WebSocket(`ws://127.0.0.1:${port}/ws`),
        room: code,
        name: `Bot ${i}`,
        onEvent: (type, data) => events[i].push([type, data]),
      }),
  );

  try {
    await play(sessions, events);
  } finally {
    sessions.forEach((s) => s.close());
  }
});

async function play(sessions, events) {
  for (let i = 0; i < 200 && !sessions.every((s) => s.state === "playing"); i++) await sleep(10);
  assert.ok(sessions.every((s) => s.state === "playing"), "both sessions started");
  assert.deepEqual(sessions.map((s) => s.me).sort(), [0, 1]);

  // run frames as fast as the network allows (not real time)
  for (let frame = 0; frame < 12_000 && sessions.some((s) => s.state === "playing"); frame++) {
    for (const s of sessions) {
      bot(s, frame);
      s.frame();
    }
    await sleep(0);
    if (frame % 50 === 0) await sleep(2); // let sockets flush
  }

  for (let i = 0; i < 200 && sessions.some((s) => s.state === "playing"); i++) {
    sessions.forEach((s) => s.frame());
    await sleep(5);
  }

  const [a, b] = sessions;
  assert.equal(a.state, "ended", `a is ${a.state}`);
  assert.equal(b.state, "ended", `b is ${b.state}`);
  assert.equal(a.game.winner, b.game.winner);
  assert.equal(a.game.tick, b.game.tick);
  assert.equal(core.hashGame(a.game), core.hashGame(b.game));
  assert.ok(!events.flat().some(([t]) => t === "desync"));
  console.log(`  winner: player ${a.game.winner} at tick ${a.game.tick} (${(a.game.tick / 20 / 60).toFixed(1)} min game time)`);
}
