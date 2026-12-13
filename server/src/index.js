// server/src/index.js
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { createApp } from "./app.js";
import { handleConnection } from "./controllers/matchController.js";
import { sweepRooms } from "./lib/rooms.js";

export function start(port = Number(process.env.PORT) || 3000) {
  const server = createServer(createApp());
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 16 * 1024 });
  wss.on("connection", handleConnection);
  const sweeper = setInterval(sweepRooms, 60_000);
  server.on("close", () => {
    clearInterval(sweeper);
    wss.close();
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const server = await start();
  console.log(`qup-rts on http://localhost:${server.address().port}`);
}
