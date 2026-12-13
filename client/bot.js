// client/bot.js
// A simple computer opponent. It plays through its own Session like a
// human would: it only *reads* its copy of the game and *sends commands*.
// Those commands go through lockstep like any player's input, so the bot
// may use Math.random freely without risking a desync.

const DIFFICULTY = {
  easy: { thinkEvery: 20, maxQueue: 1, firstWave: 6, waveGrowth: 1, maxWave: 10, defendRadius: 250 },
  normal: { thinkEvery: 10, maxQueue: 2, firstWave: 7, waveGrowth: 2, maxWave: 18, defendRadius: 330 },
  hard: { thinkEvery: 5, maxQueue: 3, firstWave: 8, waveGrowth: 3, maxWave: 30, defendRadius: 420 },
};

export class Bot {
  /**
   * @param session the bot's own Session
   * @param o.core  game core (constants)
   * @param o.ts    tickstep-wasm (fxToNumber for reading positions)
   * @param o.difficulty "easy" | "normal" | "hard"
   */
  constructor(session, { core, ts, difficulty = "normal" }) {
    this.session = session;
    this.core = core;
    this.ts = ts;
    this.cfg = DIFFICULTY[difficulty] ?? DIFFICULTY.normal;
    this.frame = 0;
    this.wave = this.cfg.firstWave;
    this.attacking = false;
  }

  /** Call once per network frame, before session.frame(). */
  think() {
    const s = this.session;
    if (s.state !== "playing" || !s.game) return;
    if (this.frame++ % this.cfg.thinkEvery !== 0) return;

    const { game, me } = s;
    const { core } = this;
    const num = (fx) => this.ts.fxToNumber(fx);
    const pl = game.players[me];
    const myCastle = game.entities.find((e) => e.id === pl.castleId);
    const enemyCastleId = game.players[1 - me].castleId;
    if (!myCastle) return;

    const mine = game.entities.filter((e) => e.owner === me && e.kind !== "castle");
    const enemies = game.entities.filter((e) => e.owner !== me && e.kind !== "castle");
    const cx = num(myCastle.x);
    const cy = num(myCastle.y);
    const dist = (e, x, y) => Math.hypot(num(e.x) - x, num(e.y) - y);
    const ids = (list) => list.slice(0, core.MAX_IDS_PER_COMMAND).map((e) => e.id);

    // 1. keep the barracks busy: roughly 3 warriors : 2 archers
    const archers = mine.filter((e) => e.kind === "archer").length;
    const kind = archers < (mine.length - archers) * 0.67 ? "archer" : "warrior";
    if (pl.queue.length < this.cfg.maxQueue && pl.gold >= core.UNITS[kind].cost) {
      s.command({ t: "train", kind });
    }

    // 2. defend: enemies near the castle get everyone's attention
    const threats = enemies
      .filter((e) => dist(e, cx, cy) < this.cfg.defendRadius)
      .sort((a, b) => dist(a, cx, cy) - dist(b, cx, cy));
    if (threats.length && mine.length) {
      s.command({ t: "attack", ids: ids(mine), target: threats[0].id });
      this.attacking = false;
      return;
    }

    // 3. attack in waves that grow each time; regroup when the wave is spent
    if (!this.attacking && mine.length >= this.wave) {
      this.attacking = true;
      this.wave = Math.min(this.cfg.maxWave, this.wave + this.cfg.waveGrowth);
      s.command({ t: "attack", ids: ids(mine), target: enemyCastleId });
      return;
    }
    if (this.attacking) {
      if (mine.length < 3) {
        this.attacking = false;
      } else {
        // reinforcements and units that lost their target join the push
        const idle = mine.filter((e) => !e.order && !e.target);
        if (idle.length) s.command({ t: "attack", ids: ids(idle), target: enemyCastleId });
      }
      return;
    }

    // 4. otherwise gather in front of the castle
    const dir = me === 0 ? 1 : -1;
    const rx = Math.round(cx + dir * 170);
    const loose = mine.filter((e) => !e.order && !e.target && dist(e, rx, cy) > 60);
    if (loose.length) s.command({ t: "move", ids: ids(loose), x: rx, y: Math.round(cy) });
  }
}
