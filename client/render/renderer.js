// client/render/renderer.js
// Draws the game with Tiny Swords sprites. It only READS game state:
// nothing here may change `game`, or the clients would desync. Everything
// purely visual (animation time, facing, arrows, explosions, map decor)
// lives in this file.
import { BUSHES, CASTLE_SPRITE, FX, ROCKS, TEAM, TILE, TOWER_SPRITE, TREES, UNIT_SPRITES } from "./sprites.js";

const SHAPE_COLORS = ["#4f8cff", "#ff6b4a"];

/** Small seeded PRNG for cosmetic layout. Not the game Rng, which must never be touched here. */
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Renderer {
  /**
   * @param ctx    2D context of the game canvas (sized MAP_W x MAP_H)
   * @param assets result of loadAssets()
   * @param o.core game core module (constants)
   * @param o.ts   tickstep-wasm (for fxToNumber)
   * @param o.seed match seed, used for cosmetic decor placement
   */
  constructor(ctx, assets, { core, ts, seed }) {
    Object.assign(this, { ctx, assets, core, ts });
    this.W = core.MAP_W;
    this.H = core.MAP_H;
    this.sprites = assets.ok;
    this.vis = new Map(); // id -> visual state
    this.effects = [];
    this.arrows = [];
    this.decor = this.makeDecor(seed);
    this.background = this.sprites ? this.drawBackground() : null;
  }

  num(fx) {
    return this.ts.fxToNumber(fx);
  }

  // ---------- static map ----------

  makeDecor(seed) {
    const rnd = mulberry32(seed ^ 0x5eed);
    const castles = this.core.CASTLE_POSITIONS;
    const clear = (x, y, r) => castles.every(([cx, cy]) => Math.hypot(cx - x, cy - y) > r);
    const trees = [];
    const bushes = [];
    const rocks = [];
    // tree lines along the top and bottom edges
    for (let x = 30; x < this.W; x += 70 + rnd() * 60) {
      trees.push({ x: x + rnd() * 20, y: 40 + rnd() * 70, t: Math.floor(rnd() * TREES.length), phase: rnd() });
      trees.push({ x: x + rnd() * 20, y: this.H - 10 - rnd() * 50, t: Math.floor(rnd() * TREES.length), phase: rnd() });
    }
    for (let i = 0; i < 26; i++) {
      const x = 40 + rnd() * (this.W - 80);
      const y = 150 + rnd() * (this.H - 280);
      if (!clear(x, y, 170)) continue;
      (rnd() < 0.55 ? bushes : rocks).push({ x, y, k: Math.floor(rnd() * 4), phase: rnd() });
    }
    // a guard tower on each side of each castle
    const towers = castles.flatMap(([cx, cy], p) => [
      { x: cx + (p === 0 ? 30 : -30), y: cy - 115, team: p },
      { x: cx + (p === 0 ? 30 : -30), y: cy + 150, team: p },
    ]);
    trees.sort((a, b) => a.y - b.y);
    return { trees, bushes, rocks, towers };
  }

  /** Grass with a border, rocks and bushes, drawn once to an offscreen canvas. */
  drawBackground() {
    const c = document.createElement("canvas");
    c.width = this.W;
    c.height = this.H;
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    const tiles = this.assets.get("terrain/tilemap");
    const cols = Math.ceil(this.W / TILE);
    const rows = Math.ceil(this.H / TILE);
    // middle tiles first, then edges and corners on top (last row/col may overlap)
    const draws = [];
    for (let ty = 0; ty < rows; ty++) {
      for (let tx = 0; tx < cols; tx++) {
        const sx = tx === 0 ? 0 : tx === cols - 1 ? 2 : 1;
        const sy = ty === 0 ? 0 : ty === rows - 1 ? 2 : 1;
        const x = Math.min(tx * TILE, this.W - TILE);
        const y = Math.min(ty * TILE, this.H - TILE);
        draws.push({ sx, sy, x, y, edge: sx !== 1 || sy !== 1 });
      }
    }
    draws.sort((a, b) => a.edge - b.edge);
    for (const d of draws) g.drawImage(tiles, d.sx * TILE, d.sy * TILE, TILE, TILE, d.x, d.y, TILE, TILE);

    for (const r of this.decor.rocks) {
      g.drawImage(this.assets.get(`terrain/${ROCKS[r.k]}`), r.x - 24, r.y - 36, 48, 48);
    }
    return c;
  }

  // ---------- per-frame ----------

  /**
   * @param session the client Session
   * @param alpha   0..1 progress between the last tick and the next
   * @param now     performance.now()
   * @param selected Set of selected entity ids
   */
  render(session, alpha, now, selected) {
    const { ctx: g } = this;
    const game = session.game;
    g.imageSmoothingEnabled = false;

    if (this.background) g.drawImage(this.background, 0, 0);
    else {
      g.fillStyle = "#2f4a2a";
      g.fillRect(0, 0, this.W, this.H);
    }

    this.track(session, now);

    const drawables = [];
    for (const b of this.decor.bushes) drawables.push({ y: b.y, draw: () => this.drawBush(b, now) });
    for (const t of this.decor.trees) drawables.push({ y: t.y, draw: () => this.drawTree(t, now) });
    if (this.sprites) for (const t of this.decor.towers) drawables.push({ y: t.y, draw: () => this.drawTower(t) });

    for (const e of game.entities) {
      const [x, y] = this.lerpPos(session, e, alpha);
      drawables.push({
        y,
        draw: () =>
          e.kind === "castle" ? this.drawCastle(e, x, y, now) : this.drawUnit(e, x, y, now, selected?.has(e.id)),
      });
    }
    for (const fx of this.effects) drawables.push({ y: fx.y + (fx.layer ?? 0), draw: () => this.drawEffect(fx, now) });

    drawables.sort((a, b) => a.y - b.y);
    for (const d of drawables) d.draw();

    this.drawArrows(now);
    this.effects = this.effects.filter((fx) => !fx.done);
  }

  lerpPos(session, e, alpha) {
    const prev = session.prev.get(e.id);
    const x = this.num(e.x);
    const y = this.num(e.y);
    if (!prev) return [x, y];
    const px = this.num(prev[0]);
    const py = this.num(prev[1]);
    return [px + (x - px) * alpha, py + (y - py) * alpha];
  }

  /** Compare with last frame: animation state, facing, hits, deaths, shots. */
  track(session, now) {
    const game = session.game;
    const seen = new Set();
    const byId = new Map(game.entities.map((e) => [e.id, e]));

    for (const e of game.entities) {
      seen.add(e.id);
      let v = this.vis.get(e.id);
      if (!v) {
        v = { hp: e.hp, facing: e.owner === 0 ? 1 : -1, attackAt: -1e9, attacks: 0, cooldown: e.cooldown, born: now, moving: false };
        v.x = this.num(e.x);
        v.y = this.num(e.y);
        this.vis.set(e.id, v);
      }
      const x = this.num(e.x);
      const y = this.num(e.y);

      if (e.hp < v.hp) v.flashUntil = now + 110;

      if (e.kind !== "castle") {
        const dx = x - v.x;
        const prev = session.prev.get(e.id);
        const moved = prev ? Math.abs(this.num(prev[0]) - x) + Math.abs(this.num(prev[1]) - y) > 0.05 : false;
        v.moving = moved;
        if (Math.abs(dx) > 0.2) v.facing = dx > 0 ? 1 : -1;

        // a fresh cooldown means this unit attacked on the last tick
        const full = this.core.UNITS[e.kind].cooldown;
        if (e.cooldown === full && v.cooldown !== full) {
          v.attackAt = now;
          v.attacks++;
          const target = byId.get(e.target);
          if (target) {
            const tx = this.num(target.x);
            v.facing = tx >= x ? 1 : -1;
            if (e.kind === "archer") this.shootArrow(e, v, target, now);
          }
        }
        v.cooldown = e.cooldown;
      }
      v.x = x;
      v.y = y;
      v.hp = e.hp;
    }

    // gone since last frame = died
    for (const [id, v] of this.vis) {
      if (seen.has(id)) continue;
      this.vis.delete(id);
      if (v.kind === "castle" || v.castle) {
        this.addEffect("explosion", v.x, v.y - 10, now, 1.6);
        for (let i = 0; i < 4; i++) this.addEffect("fire", v.x - 50 + i * 33, v.y - 10, now + i * 90, 1.2, 4);
      } else {
        this.addEffect("dust", v.x, v.y, now, 1.3);
      }
    }
    for (const e of game.entities) if (e.kind === "castle") this.vis.get(e.id).castle = true;
  }

  shootArrow(e, v, target, now) {
    const def = UNIT_SPRITES.archer;
    const delay = (def.releaseFrame / def.anims.attack.fps) * 1000;
    const sx = v.x + v.facing * 14;
    const sy = v.y - 30;
    const tx = this.num(target.x);
    const ty = this.num(target.y) - (target.kind === "castle" ? 40 : 18);
    const dist = Math.hypot(tx - sx, ty - sy);
    this.arrows.push({ sx, sy, tx, ty, start: now + delay, dur: Math.max(120, dist * 1.6) });
  }

  addEffect(name, x, y, start, scale = 1, loops = 1) {
    this.effects.push({ name, x, y, start, scale, loops });
  }

  // ---------- draw helpers ----------

  frameIndex(anim, since) {
    return Math.floor((Math.max(0, since) / 1000) * anim.fps) % anim.frames;
  }

  drawShadow(x, y, w) {
    const g = this.ctx;
    g.fillStyle = "rgba(0,0,0,0.22)";
    g.beginPath();
    g.ellipse(x, y + 2, w, w * 0.35, 0, 0, Math.PI * 2);
    g.fill();
  }

  drawUnit(e, x, y, now, isSelected) {
    const g = this.ctx;
    const v = this.vis.get(e.id);

    if (isSelected) {
      g.strokeStyle = "rgba(255,255,255,0.9)";
      g.lineWidth = 2;
      g.beginPath();
      g.ellipse(x, y + 5, 20, 8, 0, 0, Math.PI * 2);
      g.stroke();
    }

    if (!this.sprites) {
      g.fillStyle = SHAPE_COLORS[e.owner];
      g.beginPath();
      if (e.kind === "warrior") g.arc(x, y, this.core.UNIT_RADIUS, 0, Math.PI * 2);
      else {
        g.moveTo(x, y - 13);
        g.lineTo(x + 12, y + 10);
        g.lineTo(x - 12, y + 10);
        g.closePath();
      }
      g.fill();
    } else {
      const def = UNIT_SPRITES[e.kind];
      const sinceAttack = now - v.attackAt;
      let anim = def.anims.idle;
      let t = now - v.born;
      const atk = e.kind === "warrior" && v.attacks % 2 === 0 ? def.anims.attack2 : def.anims.attack;
      if (sinceAttack < (atk.frames / atk.fps) * 1000) {
        anim = atk;
        t = sinceAttack;
      } else if (v.moving) {
        anim = def.anims.run;
      }
      const img = this.assets.get(`units/${TEAM[e.owner]}/${anim.file}`);
      const f = this.frameIndex(anim, t);
      const s = def.scale;
      this.drawShadow(x, y + 3, 15);
      g.save();
      g.translate(x, y);
      if (v.facing < 0) g.scale(-1, 1);
      if (v.flashUntil > now) g.filter = "brightness(2.2)";
      g.drawImage(img, f * def.frame, 0, def.frame, def.frame, -def.anchor[0] * s, -def.anchor[1] * s, def.frame * s, def.frame * s);
      g.restore();
    }

    const max = this.core.UNITS[e.kind].hp;
    if (e.hp < max) this.hpBar(x, y - 40, 28, e.hp / max);
  }

  drawCastle(e, x, y, now) {
    const g = this.ctx;
    const v = this.vis.get(e.id);
    if (!this.sprites) {
      g.fillStyle = SHAPE_COLORS[e.owner];
      g.fillRect(x - 40, y - 40, 80, 80);
    } else {
      const c = CASTLE_SPRITE;
      g.save();
      if (v?.flashUntil > now) g.filter = "brightness(1.6)";
      g.drawImage(this.assets.get(`buildings/${TEAM[e.owner]}/castle`), x - c.anchor[0] * c.scale, y - c.anchor[1] * c.scale, c.w * c.scale, c.h * c.scale);
      g.restore();
      // burning once badly damaged
      const frac = e.hp / this.core.CASTLE.hp;
      if (frac < 0.5) this.drawFire(x - 30, y - 35, now, 0);
      if (frac < 0.25) this.drawFire(x + 28, y - 20, now, 300);
    }
    this.hpBar(x, y - 82, 110, e.hp / this.core.CASTLE.hp, 6);
  }

  drawFire(x, y, now, offset) {
    const fx = FX.fire;
    const f = this.frameIndex(fx, now + offset);
    this.ctx.drawImage(this.assets.get(`fx/${fx.file}`), f * fx.frame, 0, fx.frame, fx.frame, x - 48, y - 72, 96, 96);
  }

  drawTower(t) {
    const s = TOWER_SPRITE;
    this.ctx.drawImage(this.assets.get(`buildings/${TEAM[t.team]}/tower`), t.x - s.anchor[0] * s.scale, t.y - s.anchor[1] * s.scale, s.w * s.scale, s.h * s.scale);
  }

  drawTree(t, now) {
    if (!this.sprites) return;
    const def = TREES[t.t];
    const f = Math.floor(now / 1000 * 8 + t.phase * 8) % def.frames;
    const s = 0.55;
    const [fw, fh] = def.frame;
    this.ctx.drawImage(this.assets.get(`terrain/${def.file}`), f * fw, 0, fw, fh, t.x - def.anchor[0] * s, t.y - def.anchor[1] * s, fw * s, fh * s);
  }

  drawBush(b, now) {
    if (!this.sprites) return;
    const f = Math.floor(now / 1000 * 6 + b.phase * 8) % 8;
    const s = 0.6;
    this.ctx.drawImage(this.assets.get(`terrain/${BUSHES[b.k]}`), f * 128, 0, 128, 128, b.x - 64 * s, b.y - 80 * s, 128 * s, 128 * s);
  }

  drawEffect(fx, now) {
    const def = FX[fx.name];
    const t = now - fx.start;
    if (t < 0) return;
    const total = (def.frames / def.fps) * 1000 * fx.loops;
    if (t >= total) {
      fx.done = true;
      return;
    }
    if (!this.sprites) return;
    const f = Math.floor((t / 1000) * def.fps) % def.frames;
    const size = def.frame * fx.scale * (def.frame > 100 ? 0.6 : 1);
    this.ctx.drawImage(this.assets.get(`fx/${def.file}`), f * def.frame, 0, def.frame, def.frame, fx.x - size / 2, fx.y - size * 0.75, size, size);
  }

  drawArrows(now) {
    const g = this.ctx;
    const img = this.sprites ? this.assets.get("units/arrow") : null;
    for (const a of this.arrows) {
      const t = (now - a.start) / a.dur;
      if (t < 0) continue;
      if (t >= 1) {
        a.done = true;
        continue;
      }
      // straight line plus a little arc
      const x = a.sx + (a.tx - a.sx) * t;
      const y = a.sy + (a.ty - a.sy) * t - Math.sin(Math.PI * t) * 18;
      const dx = a.tx - a.sx;
      const dy = a.ty - a.sy - Math.cos(Math.PI * t) * 18 * Math.PI;
      g.save();
      g.translate(x, y);
      g.rotate(Math.atan2(dy, dx));
      if (img) g.drawImage(img, -20, -20, 40, 40);
      else {
        g.strokeStyle = "#ddd";
        g.beginPath();
        g.moveTo(-8, 0);
        g.lineTo(8, 0);
        g.stroke();
      }
      g.restore();
    }
    this.arrows = this.arrows.filter((a) => !a.done);
  }

  hpBar(x, y, w, frac, h = 4) {
    const g = this.ctx;
    g.fillStyle = "rgba(0,0,0,0.6)";
    g.fillRect(x - w / 2 - 1, y - 1, w + 2, h + 2);
    g.fillStyle = frac > 0.5 ? "#4ade80" : frac > 0.25 ? "#facc15" : "#f87171";
    g.fillRect(x - w / 2, y, w * Math.max(0, frac), h);
  }

  /** Drag-selection rectangle. */
  drawSelection(drag) {
    if (!drag) return;
    const g = this.ctx;
    g.strokeStyle = "#fff";
    g.lineWidth = 2;
    g.setLineDash([6, 4]);
    g.strokeRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
    g.setLineDash([]);
    g.fillStyle = "rgba(255,255,255,0.08)";
    g.fillRect(drag.x0, drag.y0, drag.x1 - drag.x0, drag.y1 - drag.y0);
  }
}
