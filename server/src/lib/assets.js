// server/src/lib/assets.js
// Optional: download the sprites at startup (for hosts like Railway that
// build from the public repo, where client/assets doesn't exist).
//
//   ASSETS_TARBALL_URL  a .tar.gz containing the assets folder, e.g. the
//                       private repo tarball:
//                       https://api.github.com/repos/<you>/qup-rts-assets/tarball/main
//   ASSETS_TOKEN        token sent as "Authorization: Bearer ..." (read-only)
//   ASSETS_DIR          where to put them (default /tmp/qup-rts-assets)
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

/** Find the folder (at most 3 levels down) that contains `units/` and `terrain/`. */
async function findAssetsRoot(dir, depth = 0) {
  if (existsSync(join(dir, "units")) && existsSync(join(dir, "terrain"))) return dir;
  if (depth >= 3) return null;
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) {
      const found = await findAssetsRoot(p, depth + 1);
      if (found) return found;
    }
  }
  return null;
}

/**
 * Download and unpack the sprites into `dir` unless they are already there.
 * Returns `dir` on success, or null when no URL is configured.
 */
export async function prepareAssets({ url, token, dir, timeoutMs = 20_000 }) {
  if (!url) return null;
  if (existsSync(join(dir, "units"))) return dir;

  const headers = { "User-Agent": "qup-rts", Accept: "application/vnd.github+json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(url, { headers, redirect: "follow", signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`asset download failed: HTTP ${res.status}`);

  const work = await mkdtemp(join(tmpdir(), "qup-assets-"));
  try {
    const archive = join(work, "assets.tar.gz");
    await writeFile(archive, Buffer.from(await res.arrayBuffer()));
    const out = join(work, "x");
    await run("mkdir", ["-p", out]);
    await run("tar", ["-xzf", archive, "-C", out]);
    const root = await findAssetsRoot(out);
    if (!root) throw new Error("asset archive has no units/ and terrain/ folders");
    await rm(dir, { recursive: true, force: true });
    await run("mkdir", ["-p", join(dir, "..")]);
    await rename(root, dir).catch(async () => run("cp", ["-R", root, dir])); // rename fails across devices
    return dir;
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
