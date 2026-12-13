// scripts/build-static.mjs
// Builds dist/: the whole game as a static site (Play vs bot, no server).
// Layout mirrors the paths the Express server uses, so the same client
// code works in both:  /  /core/*  /vendor/tickstep/*  /assets/*
// Usage: node scripts/build-static.mjs
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const tickstep = dirname(fileURLToPath(import.meta.resolve("tickstep-wasm")));

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });

// client (without tests; assets copied separately below)
for (const name of readdirSync(join(root, "client"))) {
  if (name === "test" || name === "assets") continue;
  cpSync(join(root, "client", name), join(dist, name), { recursive: true });
}
// mark the build as static so the page doesn't probe for a server
const html = join(dist, "index.html");
writeFileSync(html, readFileSync(html, "utf8").replace('content="auto"', 'content="static"'));

cpSync(join(root, "core", "src"), join(dist, "core"), { recursive: true });
mkdirSync(join(dist, "vendor", "tickstep"), { recursive: true });
for (const f of ["tickstep.js", "tickstep_bg.wasm"]) {
  cpSync(join(tickstep, f), join(dist, "vendor", "tickstep", f));
}

const assets = join(root, "client", "assets");
const hasSprites = existsSync(join(assets, "units"));
if (hasSprites) cpSync(assets, join(dist, "assets"), { recursive: true });

writeFileSync(
  join(dist, "vercel.json"),
  JSON.stringify(
    {
      headers: [
        { source: "/assets/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=604800" }] },
        { source: "/vendor/(.*)", headers: [{ key: "Cache-Control", value: "public, max-age=86400" }] },
      ],
    },
    null,
    2,
  ) + "\n",
);

console.log(`Built dist/ ${hasSprites ? "with" : "WITHOUT"} sprites${hasSprites ? "" : " (run scripts/copy-assets.sh first)"}.`);
console.log("Deploy: npx vercel deploy dist --prod");
