// server/src/app.js
import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import roomsRouter from "./routes/rooms.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tickstepDir = dirname(fileURLToPath(import.meta.resolve("tickstep-wasm")));

export function createApp({ assetsDir = process.env.ASSETS_DIR } = {}) {
  const app = express();
  app.set("trust proxy", "loopback, uniquelocal"); // nginx on the host, via the Docker bridge
  app.disable("x-powered-by");
  app.use(express.json({ limit: "4kb" }));

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/rooms", roomsRouter);

  // static client + the modules it imports (see the import map in client/index.html)
  app.use("/vendor/tickstep", express.static(tickstepDir));
  app.use("/core", express.static(join(root, "core", "src")));
  // sprites: downloaded at startup (ASSETS_DIR) or the local client/assets folder
  if (assetsDir) app.use("/assets", express.static(assetsDir, { maxAge: "7d" }));
  app.use("/", express.static(join(root, "client")));

  return app;
}
