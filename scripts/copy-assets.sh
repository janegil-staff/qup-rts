#!/usr/bin/env bash
# scripts/copy-assets.sh
# Copies the sprites the game uses from Pixel Frog's "Tiny Swords (Free Pack)"
# into client/assets/ with simple lowercase names.
# Usage: bash scripts/copy-assets.sh "/path/to/Tiny Swords (Free Pack)"
set -euo pipefail

SRC="${1:?Usage: bash scripts/copy-assets.sh \"/path/to/Tiny Swords (Free Pack)\"}"
[ -d "$SRC/Units" ] && [ -d "$SRC/Terrain" ] || { echo "Not a Tiny Swords (Free Pack) folder: $SRC"; exit 1; }
cd "$(dirname "$0")/.."
DST=client/assets

cp_one() { # cp_one "<source relative to pack>" "<dest relative to assets>"
  mkdir -p "$(dirname "$DST/$2")"
  cp "$SRC/$1" "$DST/$2"
}

for color in blue red; do
  C="$(tr '[:lower:]' '[:upper:]' <<< "${color:0:1}")${color:1}" # Blue / Red
  cp_one "Units/$C Units/Warrior/Warrior_Idle.png"    "units/$color/warrior_idle.png"
  cp_one "Units/$C Units/Warrior/Warrior_Run.png"     "units/$color/warrior_run.png"
  cp_one "Units/$C Units/Warrior/Warrior_Attack1.png" "units/$color/warrior_attack1.png"
  cp_one "Units/$C Units/Warrior/Warrior_Attack2.png" "units/$color/warrior_attack2.png"
  cp_one "Units/$C Units/Archer/Archer_Idle.png"      "units/$color/archer_idle.png"
  cp_one "Units/$C Units/Archer/Archer_Run.png"       "units/$color/archer_run.png"
  cp_one "Units/$C Units/Archer/Archer_Shoot.png"     "units/$color/archer_shoot.png"
  cp_one "Buildings/$C Buildings/Castle.png"          "buildings/$color/castle.png"
  cp_one "Buildings/$C Buildings/Tower.png"           "buildings/$color/tower.png"
done

cp_one "Units/Blue Units/Archer/Arrow.png"            "units/arrow.png"
cp_one "Terrain/Tileset/Tilemap_color1.png"           "terrain/tilemap.png"
cp_one "Terrain/Tileset/Shadow.png"                   "terrain/shadow.png"
for i in 1 2 3 4; do
  cp_one "Terrain/Resources/Wood/Trees/Tree$i.png"    "terrain/tree$i.png"
  cp_one "Terrain/Decorations/Bushes/Bushe$i.png"     "terrain/bush$i.png"
  cp_one "Terrain/Decorations/Rocks/Rock$i.png"       "terrain/rock$i.png"
done
cp_one "Particle FX/Dust_01.png"                      "fx/dust.png"
cp_one "Particle FX/Explosion_02.png"                 "fx/explosion.png"
cp_one "Particle FX/Fire_01.png"                      "fx/fire.png"

echo "Copied $(find "$DST" -name '*.png' | wc -l | tr -d ' ') sprites into $DST"
