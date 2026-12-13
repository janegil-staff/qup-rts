// server/src/lib/rooms.js
// In-memory room store. One process = one store; fine for a portfolio
// game, swap for Redis if you ever run several instances.
import { randomInt } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O/1/I
const rooms = new Map();

export const ROOM_SIZE = 2;

function newCode() {
  for (;;) {
    let code = "";
    for (let i = 0; i < 5; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
}

export function createRoom({ isPublic = true } = {}) {
  const room = {
    code: newCode(),
    isPublic,
    createdAt: Date.now(),
    players: [], // { ws, name }
    started: false,
    seed: 0,
  };
  rooms.set(room.code, room);
  return room;
}

export const getRoom = (code) => rooms.get(String(code ?? "").toUpperCase());

export function deleteRoom(code) {
  rooms.delete(code);
}

export function openRooms() {
  return [...rooms.values()]
    .filter((r) => r.isPublic && !r.started && r.players.length < ROOM_SIZE)
    .map((r) => ({ code: r.code, players: r.players.map((p) => p.name), createdAt: r.createdAt }));
}

/** Drop empty rooms that nobody joined within `maxAgeMs`. */
export function sweepRooms(maxAgeMs = 10 * 60_000) {
  const now = Date.now();
  for (const r of rooms.values()) {
    if (r.players.length === 0 && now - r.createdAt > maxAgeMs) rooms.delete(r.code);
  }
}

export function _resetRooms() {
  rooms.clear();
}
