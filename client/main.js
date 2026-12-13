// client/main.js
import init, * as ts from "tickstep-wasm";
import * as core from "@rts/core";
import { Session } from "./session.js";
import { loadAssets } from "./render/assets.js";
import { Renderer } from "./render/renderer.js";
import { LocalNetwork } from "./local-net.js";
import { Bot } from "./bot.js";

const [, assets] = await Promise.all([init(), loadAssets("./assets")]);
let renderer = null;

const $ = (id) => document.getElementById(id);
const COLORS = ["#4f8cff", "#ff6b4a"];
const nameInput = $("name");
nameInput.value = localStorageGet("rts:name") ?? "";

function localStorageGet(k) {
  try { return localStorage.getItem(k); } catch { return null; }
}
function localStorageSet(k, v) {
  try { localStorage.setItem(k, v); } catch {}
}

// ---------- lobby ----------
/** Is the game server here? On static hosting (e.g. Vercel) it isn't. */
async function hasServer() {
  if (document.querySelector('meta[name="qup-mode"]')?.content === "static") return false;
  try {
    const res = await fetch("/api/rooms", { cache: "no-store" });
    return res.ok && (res.headers.get("content-type") ?? "").includes("json");
  } catch {
    return false;
  }
}

async function refreshRooms() {
  try {
    const { rooms } = await (await fetch("/api/rooms")).json();
    const ul = $("rooms");
    ul.replaceChildren();
    if (!rooms.length) ul.innerHTML = `<li class="muted">No open games. Create one!</li>`;
    for (const r of rooms) {
      const li = document.createElement("li");
      li.innerHTML = `<code>${r.code}</code><span class="muted"></span>`;
      li.querySelector("span").textContent = r.players.join(", ") || "empty";
      const b = document.createElement("button");
      b.textContent = "Join";
      b.onclick = () => connect(r.code);
      li.append(b);
      ul.append(li);
    }
  } catch {
    $("rooms").innerHTML = `<li class="muted">Server unreachable</li>`;
  }
}

let roomTimer = null;
if (await hasServer()) {
  $("online").classList.remove("hidden");
  refreshRooms();
  roomTimer = setInterval(refreshRooms, 3000);
} else {
  $("offlineNote").classList.remove("hidden");
}

$("create").onclick = async () => {
  const res = await fetch("/api/rooms", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const { code } = await res.json();
  connect(code);
};
$("join").onclick = () => connect($("code").value.trim().toUpperCase());
$("playBot").onclick = () => playBot($("difficulty").value);

// ---------- session ----------
let session = null;
let botPlayer = null; // { session, bot } when playing vs the bot
let opponentLabel = "";

function connect(code) {
  if (!code || session) return;
  localStorageSet("rts:name", nameInput.value);
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const ws = new WebSocket(`${proto}://${location.host}/ws`);
  session = new Session({ ts, core, ws, room: code, name: nameInput.value, onEvent });
  $("lobbyStatus").textContent = `Connecting to ${code}…`;
}

/** Start a match against the bot, with no server: both sessions talk over an in-page network. */
function playBot(difficulty) {
  if (session) return;
  localStorageSet("rts:name", nameInput.value);
  const net = new LocalNetwork({ latencyMs: 30, jitterMs: 20 });
  const [mine, theirs] = net.endpoints();
  opponentLabel = `Bot (${difficulty})`;
  session = new Session({ ts, core, ws: mine, room: "LOCAL", name: nameInput.value || "You", onEvent });
  const botSession = new Session({ ts, core, ws: theirs, room: "LOCAL", name: opponentLabel, onEvent: botEvent });
  botPlayer = { session: botSession, bot: new Bot(botSession, { core, ts, difficulty }) };
}

function botEvent(type, data) {
  if (type === "desync") onEvent("desync", data);
}

function onEvent(type, data) {
  switch (type) {
    case "joined":
      $("lobbyStatus").textContent = `Joined room ${data.room}. Waiting for an opponent, share the code: ${data.room}`;
      break;
    case "lobby":
      $("lobbyStatus").textContent = `${data.players.length}/2 players: ${data.players.join(", ")}`;
      break;
    case "playing":
      clearInterval(roomTimer);
      $("lobby").classList.add("hidden");
      $("play").classList.remove("hidden");
      $("status").textContent = `${data.players[0]} vs ${data.players[1]}`;
      renderer = new Renderer(g2d, assets, { core, ts, seed: session.seed });
      requestAnimationFrame(loop);
      break;
    case "waiting":
      $("status").textContent = "waiting for opponent…";
      break;
    case "ended":
      banner(data.winner === -1 ? "Draw" : data.winner === data.me ? "Victory!" : "Defeat");
      break;
    case "desync":
      banner(`Desync at tick ${data.tick}`);
      break;
    case "disconnected":
      banner(data?.reason === "opponent left" ? "Opponent left" : "Disconnected");
      break;
    case "error":
      $("lobbyStatus").textContent = `Error: ${data}`;
      session = null;
      break;
  }
}

function banner(text) {
  $("banner").textContent = text;
  $("banner").classList.remove("hidden");
}

// ---------- input ----------
const canvas = $("canvas");
const g2d = canvas.getContext("2d");
const selected = new Set();
let drag = null;

function worldPos(e) {
  const r = canvas.getBoundingClientRect();
  return {
    x: Math.round(((e.clientX - r.left) / r.width) * core.MAP_W),
    y: Math.round(((e.clientY - r.top) / r.height) * core.MAP_H),
  };
}

const num = (fx) => ts.fxToNumber(fx);
const myUnits = () => session.game.entities.filter((e) => e.owner === session.me && e.kind !== "castle");

function entityAt(p) {
  let best = null;
  let bestD = Infinity;
  for (const e of session.game.entities) {
    // sprites stand above their world position, so hit-test a bit higher
    const r = e.kind === "castle" ? core.CASTLE.radius + 10 : core.UNIT_RADIUS + 8;
    const d = Math.hypot(num(e.x) - p.x, num(e.y) - (e.kind === "castle" ? 15 : 14) - p.y);
    if (d <= r && d < bestD) {
      best = e;
      bestD = d;
    }
  }
  return best;
}

canvas.addEventListener("contextmenu", (e) => e.preventDefault());
canvas.addEventListener("pointerdown", (e) => {
  if (!session?.game) return;
  const p = worldPos(e);
  if (e.button === 0) {
    drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  } else if (e.button === 2 && selected.size) {
    const ids = [...selected];
    const target = entityAt(p);
    if (target && target.owner !== session.me) session.command({ t: "attack", ids, target: target.id });
    else session.command({ t: "move", ids, x: p.x, y: p.y });
  }
});
canvas.addEventListener("pointermove", (e) => {
  if (!drag) return;
  const p = worldPos(e);
  drag.x1 = p.x;
  drag.y1 = p.y;
});
window.addEventListener("pointerup", (e) => {
  if (!drag || !session?.game) return;
  const [x0, x1] = [Math.min(drag.x0, drag.x1), Math.max(drag.x0, drag.x1)];
  const [y0, y1] = [Math.min(drag.y0, drag.y1), Math.max(drag.y0, drag.y1)];
  if (!e.shiftKey) selected.clear();
  if (x1 - x0 < 4 && y1 - y0 < 4) {
    const hit = entityAt({ x: x0, y: y0 });
    if (hit && hit.owner === session.me && hit.kind !== "castle") selected.add(hit.id);
  } else {
    for (const u of myUnits()) {
      const x = num(u.x);
      const y = num(u.y);
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) selected.add(u.id);
    }
  }
  drag = null;
});

const train = (kind) => session?.command({ t: "train", kind });
$("trainWarrior").onclick = () => train("warrior");
$("trainArcher").onclick = () => train("archer");
window.addEventListener("keydown", (e) => {
  if (!session?.game || e.target instanceof HTMLInputElement) return;
  const k = e.key.toLowerCase();
  if (k === "q") train("warrior");
  if (k === "w") train("archer");
  if (k === "s" && selected.size) session.command({ t: "stop", ids: [...selected] });
  if (k === "a") myUnits().forEach((u) => selected.add(u.id));
});

// ---------- loop + render ----------
let acc = 0;
let last = performance.now();

function loop(now) {
  const frameMs = 1000 / session.tickRate;
  acc += Math.min(now - last, 1000);
  last = now;
  while (acc >= frameMs) {
    if (botPlayer) {
      botPlayer.bot.think();
      botPlayer.session.frame();
    }
    if (session.frame() > 0 && session.state === "playing") $("status").textContent = "";
    acc -= frameMs;
  }
  render(Math.min(acc / frameMs, 1));
  if (session.state === "playing" || session.state === "ended") requestAnimationFrame(loop);
}

function render(alpha) {
  const { game, me } = session;
  for (const id of selected) if (!game.entities.some((e) => e.id === id)) selected.delete(id);

  renderer.render(session, alpha, performance.now(), selected);
  renderer.drawSelection(drag);

  const pl = game.players[me];
  $("gold").textContent = pl.gold;
  $("units").textContent = myUnits().length;
  $("queue").textContent = pl.queue.map((j) => j.kind[0].toUpperCase()).join(" ") || "–";
  $("tick").textContent = game.tick;
}
