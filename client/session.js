// client/session.js
// One player's lockstep session: WebSocket messages in, game ticks out.
// No DOM here, so the same file runs in the browser and in Node tests.

const HASH_EVERY = 10; // ticks between desync checks
const MAX_CMDS_PER_TICK = 32;
const enc = new TextEncoder();
const dec = new TextDecoder();

export class Session {
  /**
   * @param {object} o
   * @param o.ts    initialised tickstep-wasm module
   * @param o.core  the game core (createGame, step, hashGame)
   * @param o.ws    an open-or-opening WebSocket (browser or `ws` package)
   * @param o.room  room code to join
   * @param o.name  display name
   * @param o.onEvent (type, data) => void for UI updates
   */
  constructor({ ts, core, ws, room, name, onEvent = () => {} }) {
    Object.assign(this, { ts, core, ws, onEvent });
    this.state = "connecting"; // lobby | playing | ended | desync | disconnected | error
    this.me = -1;
    this.players = [];
    this.pending = [];
    this.frames = 0;
    this.stalled = 0;
    this.prev = new Map(); // id -> [x, y] before the last tick, for smooth rendering
    this.game = null;
    this.ls = null;

    const onOpen = () => this.send({ type: "join", room, name });
    if (ws.readyState === 1) onOpen();
    else ws.addEventListener("open", onOpen, { once: true });
    ws.addEventListener("message", (e) => this.onMessage(e.data));
    ws.addEventListener("close", () => {
      if (this.state === "playing" || this.state === "lobby" || this.state === "connecting") {
        this.setState("disconnected");
      }
    });
  }

  send(msg) {
    if (this.ws.readyState === 1) this.ws.send(JSON.stringify(msg));
  }

  setState(state, data) {
    this.state = state;
    this.onEvent(state, data);
  }

  onMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : raw.toString());
    } catch {
      return;
    }
    switch (msg.type) {
      case "joined":
        this.me = msg.player;
        this.state = "lobby";
        this.onEvent("joined", msg);
        break;
      case "lobby":
        this.players = msg.players;
        this.onEvent("lobby", msg);
        break;
      case "start":
        this.start(msg);
        break;
      case "input":
        if (!this.ls) return;
        try {
          this.ls.submit(msg.player, msg.tick, enc.encode(JSON.stringify(msg.cmds)));
        } catch (err) {
          this.onEvent("warning", String(err?.message ?? err));
        }
        break;
      case "hash":
        if (this.ls) this.checkHash(msg.player, msg.tick, BigInt(`0x${msg.hash}`));
        break;
      case "left":
        if (this.state === "playing") this.setState("disconnected", { reason: "opponent left" });
        break;
      case "error":
        this.setState("error", msg.error);
        break;
    }
  }

  start(msg) {
    const { ts, core } = this;
    this.players = msg.players;
    this.seed = msg.seed;
    this.tickRate = msg.tickRate;
    this.inputDelay = msg.inputDelay;
    this.ls = new ts.Lockstep(msg.playerCount, msg.inputDelay);
    this.game = core.createGame(ts, { seed: msg.seed, playerCount: msg.playerCount });
    this.frames = 0;
    this.setState("playing", msg);
  }

  /** Queue a command for the next input slot. */
  command(cmd) {
    if (this.state === "playing" && this.pending.length < MAX_CMDS_PER_TICK) this.pending.push(cmd);
  }

  /**
   * Run one network frame. Call it `tickRate` times per second.
   * Returns how many game ticks were simulated.
   */
  frame() {
    if (this.state !== "playing") return 0;
    const { ls, game, core } = this;

    if (ls.needsInput(this.me)) {
      const tick = ls.nextInputTick(this.me);
      const cmds = this.pending.splice(0, MAX_CMDS_PER_TICK);
      ls.submit(this.me, tick, enc.encode(JSON.stringify(cmds)));
      this.send({ type: "input", tick, cmds });
    }

    // one tick per frame; catch up faster when behind
    const behind = this.frames - ls.currentTick;
    const budget = behind > 8 ? 4 : behind > 0 ? 2 : 1;
    this.frames++;
    if (!ls.canAdvance()) {
      this.stalled++;
      this.onEvent("waiting", [...ls.missingPlayers()]);
      return 0;
    }

    let ran = 0;
    let t;
    while (ran < budget && (t = ls.advance())) {
      const commands = [];
      for (let p = 0; p < t.playerCount; p++) {
        let cmds = [];
        try {
          cmds = JSON.parse(dec.decode(t.commands(p)) || "[]");
        } catch {
          // a broken message counts as "no commands" on every client alike
        }
        commands.push(Array.isArray(cmds) ? cmds : []);
      }
      const tick = t.tick;
      t.free?.();

      this.prev = new Map(game.entities.map((e) => [e.id, [e.x, e.y]]));
      core.step(game, commands);
      ran++;

      if (tick % HASH_EVERY === 0) {
        const hash = core.hashGame(game);
        this.send({ type: "hash", tick, hash: hash.toString(16) });
        this.checkHash(this.me, tick, hash);
      }
      if (game.winner !== null) {
        this.setState("ended", { winner: game.winner, me: this.me });
        break;
      }
    }
    return ran;
  }

  checkHash(player, tick, hash) {
    let result;
    try {
      result = this.ls.recordHash(player, tick, hash);
    } catch {
      return;
    }
    if (result === "desync" && this.state === "playing") {
      this.setState("desync", { tick });
    }
  }

  close() {
    this.ws.close();
  }
}
