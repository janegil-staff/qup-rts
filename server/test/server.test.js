// server/test/server.test.js
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { start } from "../src/index.js";
import { _resetRooms } from "../src/lib/rooms.js";

let server;
let base;
let wsUrl;

before(async () => {
  server = await start(0);
  const { port } = server.address();
  base = `http://127.0.0.1:${port}`;
  wsUrl = `ws://127.0.0.1:${port}/ws`;
});
after(() => {
  server.closeAllConnections?.();
  server.close();
  _resetRooms();
});

const post = (path, body = {}) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Connect and collect messages; next(type) resolves with the next message of that type. */
function client() {
  const ws = new WebSocket(wsUrl);
  const inbox = [];
  const waiters = [];
  ws.on("message", (d) => {
    const msg = JSON.parse(d.toString());
    const i = waiters.findIndex((w) => w.type === msg.type);
    if (i >= 0) waiters.splice(i, 1)[0].resolve(msg);
    else inbox.push(msg);
  });
  const opened = new Promise((r) => ws.once("open", r));
  const closed = new Promise((r) => ws.once("close", r));
  return {
    ws,
    opened,
    closed,
    send: (m) => ws.send(JSON.stringify(m)),
    next(type, ms = 2000) {
      const i = inbox.findIndex((m) => m.type === type);
      if (i >= 0) return Promise.resolve(inbox.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { type, resolve };
        waiters.push(w);
        setTimeout(() => reject(new Error(`timeout waiting for ${type}`)), ms);
      });
    },
    inbox,
  };
}

test("health and static files", async () => {
  assert.equal((await fetch(`${base}/health`)).status, 200);
  for (const path of ["/", "/main.js", "/session.js", "/core/index.js", "/vendor/tickstep/tickstep.js"]) {
    assert.equal((await fetch(base + path)).status, 200, path);
  }
});

test("rooms REST: create, list, show, 404", async () => {
  const res = await post("/api/rooms");
  assert.equal(res.status, 201);
  const { code } = await res.json();
  assert.match(code, /^[A-Z2-9]{5}$/);
  const { rooms } = await (await fetch(`${base}/api/rooms`)).json();
  assert.ok(rooms.some((r) => r.code === code));
  const show = await (await fetch(`${base}/api/rooms/${code.toLowerCase()}`)).json();
  assert.equal(show.full, false);
  assert.equal((await fetch(`${base}/api/rooms/NOPE1`)).status, 404);
  const priv = await (await post("/api/rooms", { public: false })).json();
  const again = await (await fetch(`${base}/api/rooms`)).json();
  assert.ok(!again.rooms.some((r) => r.code === priv.code), "private rooms are not listed");
});

test("match: start, relay with socket-assigned player ids, validation, leave", async () => {
  const { code } = await (await post("/api/rooms")).json();
  const a = client();
  const b = client();
  await Promise.all([a.opened, b.opened]);

  const bad = client();
  await bad.opened;
  bad.send({ type: "join", room: "ZZZZZ" });
  assert.equal((await bad.next("error")).error, "room not found");

  a.send({ type: "join", room: code, name: "Alice" });
  assert.equal((await a.next("joined")).player, 0);
  b.send({ type: "join", room: code, name: "Bob" });
  assert.equal((await b.next("joined")).player, 1);

  const [sa, sb] = await Promise.all([a.next("start"), b.next("start")]);
  assert.equal(sa.seed, sb.seed);
  assert.deepEqual(sa.players, ["Alice", "Bob"]);
  assert.equal(sa.inputDelay, 4);

  bad.send({ type: "join", room: code });
  assert.equal((await bad.next("error")).error, "room is full");

  // b pretends to be player 0; the server stamps the real id
  b.send({ type: "input", player: 0, tick: 4, cmds: [{ t: "train", kind: "warrior" }] });
  const relayed = await a.next("input");
  assert.equal(relayed.player, 1);
  assert.equal(relayed.tick, 4);

  // invalid hash / tick are dropped; a valid one goes through
  a.send({ type: "hash", tick: 10, hash: "not-hex" });
  a.send({ type: "input", tick: -1, cmds: [] });
  a.send({ type: "hash", tick: 10, hash: "abc123" });
  const h = await b.next("hash");
  assert.deepEqual([h.player, h.tick, h.hash], [0, 10, "abc123"]);
  assert.equal(b.inbox.filter((m) => m.type === "input").length, 0);

  a.ws.close();
  assert.equal((await b.next("left")).player, 0);
  await b.closed;
  bad.ws.close();
});
