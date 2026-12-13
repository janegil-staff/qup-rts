// client/local-net.js
// An in-page stand-in for the relay server, so a match can run with no
// server at all (vs bot, static hosting). It speaks the same JSON protocol
// as server/src/controllers/matchController.js and hands each Session a
// fake socket, so the Session, Lockstep, input delay and hash checks work
// exactly as in an online match. Messages get a little simulated latency.

const ROOM = "LOCAL";

class FakeSocket {
  constructor(net, index) {
    this.net = net;
    this.index = index;
    this.readyState = 1; // OPEN
    this.listeners = { message: [], open: [], close: [] };
  }

  addEventListener(type, fn, opts) {
    const list = this.listeners[type];
    if (!list) return;
    const wrapped = opts?.once
      ? (ev) => {
          list.splice(list.indexOf(wrapped), 1);
          fn(ev);
        }
      : fn;
    list.push(wrapped);
  }

  emit(type, ev) {
    for (const fn of [...this.listeners[type]]) fn(ev);
  }

  send(data) {
    if (this.readyState === 1) this.net.receive(this.index, data);
  }

  close() {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.net.closed(this.index);
    this.emit("close", {});
  }
}

export class LocalNetwork {
  /**
   * @param o.latencyMs base one-way latency
   * @param o.jitterMs  extra random latency (0..jitterMs)
   * @param o.inputDelay lockstep input delay in ticks
   */
  constructor({ latencyMs = 30, jitterMs = 20, inputDelay = 4, tickRate = 20 } = {}) {
    Object.assign(this, { latencyMs, jitterMs, inputDelay, tickRate });
    this.sockets = [new FakeSocket(this, 0), new FakeSocket(this, 1)];
    this.players = []; // { socket, name }
    this.lastAt = [0, 0]; // per receiving socket, keeps message order like TCP
    this.timers = new Set();
  }

  /** The two ends: give one to each Session. */
  endpoints() {
    return this.sockets;
  }

  deliver(socketIndex, msg, delayed = true) {
    let at = performance.now();
    if (delayed) at += this.latencyMs + Math.random() * this.jitterMs;
    at = Math.max(at, this.lastAt[socketIndex]);
    this.lastAt[socketIndex] = at;
    const t = setTimeout(() => {
      this.timers.delete(t);
      const s = this.sockets[socketIndex];
      if (s.readyState === 1) s.emit("message", { data: JSON.stringify(msg) });
    }, Math.max(0, at - performance.now()));
    this.timers.add(t);
  }

  playerOf(socketIndex) {
    return this.players.findIndex((p) => p.socket === socketIndex);
  }

  receive(from, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "join") {
      if (this.playerOf(from) >= 0 || this.players.length >= 2) return;
      const name = String(msg.name ?? "").trim().slice(0, 24) || `Player ${this.players.length + 1}`;
      this.players.push({ socket: from, name });
      this.deliver(from, { type: "joined", room: ROOM, player: this.players.length - 1 }, false);
      const names = this.players.map((p) => p.name);
      for (const p of this.players) this.deliver(p.socket, { type: "lobby", players: names }, false);
      if (this.players.length === 2) {
        const start = {
          type: "start",
          seed: 1 + Math.floor(Math.random() * (2 ** 31 - 2)),
          playerCount: 2,
          inputDelay: this.inputDelay,
          tickRate: this.tickRate,
          players: names,
        };
        for (const p of this.players) this.deliver(p.socket, start, false);
      }
      return;
    }
    const player = this.playerOf(from);
    if (player < 0) return;
    if (msg.type === "input" || msg.type === "hash") {
      const other = this.players[1 - player];
      if (other) this.deliver(other.socket, { ...msg, player });
    }
  }

  closed(from) {
    const player = this.playerOf(from);
    const other = this.players[1 - player];
    if (player >= 0 && other) this.deliver(other.socket, { type: "left", player }, false);
  }

  /** Stop all pending deliveries. */
  destroy() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const s of this.sockets) s.readyState = 3;
  }
}
