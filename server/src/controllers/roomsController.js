// server/src/controllers/roomsController.js
import { createRoom, getRoom, openRooms, ROOM_SIZE } from "../lib/rooms.js";

export function listRooms(_req, res) {
  res.json({ rooms: openRooms() });
}

export function postRoom(req, res) {
  const isPublic = req.body?.public !== false;
  const room = createRoom({ isPublic });
  res.status(201).json({ code: room.code, public: room.isPublic });
}

export function showRoom(req, res) {
  const room = getRoom(req.params.code);
  if (!room) return res.status(404).json({ error: "Room not found" });
  res.json({
    code: room.code,
    players: room.players.map((p) => p.name),
    started: room.started,
    full: room.players.length >= ROOM_SIZE,
  });
}
