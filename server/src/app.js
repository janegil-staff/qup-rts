// server/src/app.js
import express from "express";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import roomsRouter from "./routes/rooms.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const tickstepDir = dirname(fileURLToPath(import.meta.resolve("tickstep-wasm")));

export function createApp() {
  const app = express();
  app.use(express.json({ limit: "4kb" }));

  app.get("/health", (_req, res) => res.json({ ok: true }));
  app.use("/api/rooms", roomsRouter);

  // static client + the modules it imports (see the import map in client/index.html)
  app.use("/vendor/tickstep", express.static(tickstepDir));
  app.use("/core", express.static(join(root, "core", "src")));
  app.use("/", express.static(join(root, "client")));

  return app;
}
