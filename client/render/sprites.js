// client/render/sprites.js
// Sprite-sheet layout for the Tiny Swords (Free Pack) files that
// scripts/copy-assets.sh puts in client/assets/. Every sheet is a single
// row of equal frames. `anchor` is the pixel in one frame that sits on the
// entity's world position (roughly the feet / building footprint centre).

export const TEAM = ["blue", "red"];

export const UNIT_SPRITES = {
  warrior: {
    frame: 192,
    scale: 0.6,
    anchor: [96, 118],
    anims: {
      idle: { file: "warrior_idle", frames: 8, fps: 10 },
      run: { file: "warrior_run", frames: 6, fps: 12 },
      attack: { file: "warrior_attack1", frames: 4, fps: 12 },
      attack2: { file: "warrior_attack2", frames: 4, fps: 12 },
    },
  },
  archer: {
    frame: 192,
    scale: 0.6,
    anchor: [92, 118],
    anims: {
      idle: { file: "archer_idle", frames: 6, fps: 10 },
      run: { file: "archer_run", frames: 4, fps: 10 },
      attack: { file: "archer_shoot", frames: 8, fps: 16 },
    },
    releaseFrame: 5, // arrow leaves the bow on this shoot frame
  },
};

export const CASTLE_SPRITE = { w: 320, h: 256, scale: 0.5, anchor: [160, 178] };
export const TOWER_SPRITE = { w: 128, h: 256, scale: 0.45, anchor: [64, 215] };

export const TREES = [
  { file: "tree1", frame: [192, 256], frames: 8, anchor: [96, 236] },
  { file: "tree2", frame: [192, 256], frames: 8, anchor: [96, 236] },
  { file: "tree3", frame: [192, 192], frames: 8, anchor: [96, 166] },
  { file: "tree4", frame: [192, 192], frames: 8, anchor: [96, 166] },
];
export const BUSHES = ["bush1", "bush2", "bush3", "bush4"]; // 128x128 frames, 8 frames
export const ROCKS = ["rock1", "rock2", "rock3", "rock4"]; // single 64x64

export const FX = {
  dust: { file: "dust", frame: 64, frames: 8, fps: 16 },
  explosion: { file: "explosion", frame: 192, frames: 10, fps: 14 },
  fire: { file: "fire", frame: 64, frames: 8, fps: 12 },
};

export const TILE = 64;

/** Every file the renderer needs, relative to the assets folder. */
export function manifest() {
  const files = ["units/arrow", "terrain/tilemap", "terrain/shadow"];
  for (const team of TEAM) {
    for (const def of Object.values(UNIT_SPRITES)) {
      for (const a of Object.values(def.anims)) files.push(`units/${team}/${a.file}`);
    }
    files.push(`buildings/${team}/castle`, `buildings/${team}/tower`);
  }
  for (const t of TREES) files.push(`terrain/${t.file}`);
  for (const b of BUSHES) files.push(`terrain/${b}`);
  for (const r of ROCKS) files.push(`terrain/${r}`);
  for (const f of Object.values(FX)) files.push(`fx/${f.file}`);
  return [...new Set(files)];
}
