// server/src/controllers/matchController.js
// WebSocket relay. The server never runs the simulation: it pairs players,
// picks the seed, and forwards inputs and hashes. Player ids come from the
// socket, never from the message, so nobody can send input as someone else.
import { randomInt } from "node:crypto";
import { deleteRoom, getRoom, ROOM_SIZE } from "../lib/rooms.js";

export const INPUT_DELAY = 4; // ticks (200 ms at 20 ticks/s)
export const TICK_RATE = 20;
const MAX_MSG_BYTES = 8 * 1024;
const MAX_TICK_AHEAD = 20 * 60 * 60 * 3; // 3 hours of ticks

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, except) {
  for (const p of room.players) if (p.ws !== except) send(p.ws, msg);
}

const isTick = (t) => Number.isInteger(t) && t >= 0 && t <= MAX_TICK_AHEAD;

export function handleConnection(ws) {
  let room = null;
  let player = -1;

  ws.on("message", (data, isBinary) => {
    if (isBinary || data.length > MAX_MSG_BYTES) return ws.close(1009, "message too large");
    let msg;
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return send(ws, { type: "error", error: "bad json" });
    }

    switch (msg?.type) {
      case "join":
        return join(msg);
      case "input":
        if (!room?.started || !isTick(msg.tick) || !Array.isArray(msg.cmds)) return;
        return broadcast(room, { type: "input", player, tick: msg.tick, cmds: msg.cmds }, ws);
      case "hash":
        if (!room?.started || !isTick(msg.tick) || typeof msg.hash !== "string" || !/^[0-9a-f]{1,16}$/.test(msg.hash)) {
          return;
        }
        return broadcast(room, { type: "hash", player, tick: msg.tick, hash: msg.hash }, ws);
      case "ping":
        return send(ws, { type: "pong", t: msg.t });
      default:
        return send(ws, { type: "error", error: "unknown message type" });
    }
  });

  function join(msg) {
    if (room) return send(ws, { type: "error", error: "already in a room" });
    const r = getRoom(msg.room);
    if (!r) return send(ws, { type: "error", error: "room not found" });
    if (r.started || r.players.length >= ROOM_SIZE) return send(ws, { type: "error", error: "room is full" });

    const name = String(msg.name ?? "").trim().slice(0, 24) || `Player ${r.players.length + 1}`;
    room = r;
    player = r.players.length;
    r.players.push({ ws, name });
    send(ws, { type: "joined", room: r.code, player });
    broadcast(r, { type: "lobby", players: r.players.map((p) => p.name) });

    if (r.players.length === ROOM_SIZE) {
      r.started = true;
      r.seed = randomInt(1, 2 ** 31);
      broadcast(r, {
        type: "start",
        seed: r.seed,
        playerCount: ROOM_SIZE,
        inputDelay: INPUT_DELAY,
        tickRate: TICK_RATE,
        players: r.players.map((p) => p.name),
      });
    }
  }

  ws.on("close", () => {
    if (!room) return;
    broadcast(room, { type: "left", player }, ws);
    // a lockstep match can't continue without everyone, so end the room
    for (const p of room.players) if (p.ws !== ws) p.ws.close(1000, "opponent left");
    deleteRoom(room.code);
    room = null;
  });
}
