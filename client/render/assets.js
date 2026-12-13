// client/render/assets.js
import { manifest } from "./sprites.js";

/**
 * Load every sprite in the manifest. Resolves to { ok, get(name) }.
 * `ok` is false if any file is missing; the renderer then falls back to
 * simple shapes, so the game still works without the art.
 */
export async function loadAssets(base = "./assets") {
  const images = new Map();
  const results = await Promise.all(
    manifest().map(
      (name) =>
        new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            images.set(name, img);
            resolve(true);
          };
          img.onerror = () => resolve(false);
          img.src = `${base}/${name}.png`;
        }),
    ),
  );
  const missing = manifest().filter((_, i) => !results[i]);
  if (missing.length) {
    console.warn(`[assets] ${missing.length} sprites missing, using shapes. Run scripts/copy-assets.sh`, missing.slice(0, 5));
  }
  return { ok: missing.length === 0, get: (name) => images.get(name) };
}
