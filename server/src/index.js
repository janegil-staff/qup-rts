// server/src/index.js
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { createApp } from "./app.js";
import { handleConnection } from "./controllers/matchController.js";
import { sweepRooms } from "./lib/rooms.js";
import { prepareAssets } from "./lib/assets.js";

const HEARTBEAT_MS = 25_000;

/**
 * Start the HTTP + WebSocket server.
 * Env: PORT, HOST, ALLOWED_ORIGINS (comma-separated, e.g. "https://rts.qup.no").
 * When ALLOWED_ORIGINS is set, WebSocket connections from other sites are refused.
 */
export function start(port = Number(process.env.PORT) || 3000, host = process.env.HOST || "0.0.0.0") {
  const allowed = (process.env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  const server = createServer(createApp());
  const wss = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: 16 * 1024,
    verifyClient: allowed.length ? ({ origin }) => allowed.includes(origin) : undefined,
  });

  wss.on("connection", (ws) => {
    ws.isAlive = true;
    ws.on("pong", () => (ws.isAlive = true));
    handleConnection(ws);
  });

  // Ping every client; drop the ones that didn't answer the last ping.
  // Also keeps idle lobby connections alive through proxies.
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_MS);

  const sweeper = setInterval(sweepRooms, 60_000);
  server.on("close", () => {
    clearInterval(sweeper);
    clearInterval(heartbeat);
    wss.close();
  });
  server.wss = wss;
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}

if (import.meta.url === `file://${process.argv[1]}`) {
  if (process.env.ASSETS_TARBALL_URL) {
    const dir = process.env.ASSETS_DIR || "/tmp/qup-rts-assets";
    try {
      await prepareAssets({ url: process.env.ASSETS_TARBALL_URL, token: process.env.ASSETS_TOKEN, dir });
      process.env.ASSETS_DIR = dir;
      console.log(`sprites ready in ${dir}`);
    } catch (err) {
      console.warn(`sprites not loaded (${err.message}); the game will use plain shapes`);
    }
  }
  const server = await start();
  const { port } = server.address();
  console.log(`qup-rts listening on :${port}`);

  const shutdown = (signal) => {
    console.log(`${signal}: closing connections`);
    for (const ws of server.wss.clients) ws.close(1001, "server restarting");
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
