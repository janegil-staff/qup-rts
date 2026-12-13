// server/test/assets.test.js
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { prepareAssets } from "../src/lib/assets.js";
import { createApp } from "../src/app.js";

let srv;
let url;
let tarball;
let work;

before(async () => {
  // a tarball shaped like GitHub's: <owner-repo-sha>/units/... and /terrain/...
  work = mkdtempSync(join(tmpdir(), "qup-assets-test-"));
  const top = join(work, "src", "janegil-staff-qup-rts-assets-abc123");
  mkdirSync(join(top, "units", "blue"), { recursive: true });
  mkdirSync(join(top, "terrain"), { recursive: true });
  writeFileSync(join(top, "units", "blue", "warrior_idle.png"), "PNG");
  writeFileSync(join(top, "terrain", "tilemap.png"), "PNG");
  execFileSync("tar", ["-czf", join(work, "a.tgz"), "-C", join(work, "src"), "."]);
  tarball = readFileSync(join(work, "a.tgz"));

  srv = createServer((req, res) => {
    if (req.headers.authorization !== "Bearer secret") {
      res.writeHead(404).end();
      return;
    }
    if (req.url === "/redirect") {
      res.writeHead(302, { location: "/file" }).end();
      return;
    }
    res.writeHead(200, { "content-type": "application/gzip" }).end(tarball);
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${srv.address().port}`;
});

after(() => {
  srv.close();
  rmSync(work, { recursive: true, force: true });
});

test("no URL configured: does nothing", async () => {
  assert.equal(await prepareAssets({ url: "", dir: join(work, "none") }), null);
});

test("downloads with the token, follows redirects, unpacks GitHub-style tarball", async () => {
  const dir = join(work, "out1");
  assert.equal(await prepareAssets({ url: `${url}/redirect`, token: "secret", dir }), dir);
  assert.equal(readFileSync(join(dir, "units", "blue", "warrior_idle.png"), "utf8"), "PNG");
  assert.ok(existsSync(join(dir, "terrain", "tilemap.png")));
  // second call is a no-op (already there)
  assert.equal(await prepareAssets({ url: "http://127.0.0.1:1/never", token: "x", dir }), dir);
});

test("wrong token fails clearly", async () => {
  await assert.rejects(prepareAssets({ url: `${url}/file`, token: "nope", dir: join(work, "out2") }), /HTTP 404/);
});

test("app serves sprites from ASSETS_DIR", async () => {
  const dir = join(work, "out3");
  await prepareAssets({ url: `${url}/file`, token: "secret", dir });
  const app = createServer(createApp({ assetsDir: dir }));
  await new Promise((r) => app.listen(0, "127.0.0.1", r));
  const res = await fetch(`http://127.0.0.1:${app.address().port}/assets/terrain/tilemap.png`);
  assert.equal(res.status, 200);
  assert.equal(await res.text(), "PNG");
  app.close();
});
