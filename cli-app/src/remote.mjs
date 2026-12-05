// `clearspec connect`: pairs this computer with the hosted web app (web-app/), waits for runs, and runs them
// with the agent CLIs already logged in here. It starts the local engine (server.mjs) headlessly and relays
// its events to the run's Durable Object.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { startServer, resolveSkillDir } from "./server.mjs";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const MAX_FILE = 900 * 1024; // Workers WebSocket messages are capped at 1 MiB
const wsBase = (server) => server.replace(/^http/, "ws").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);
// Full jitter: a random wait up to the exponential cap, so many helpers don't retry in lockstep.
const backoff = (attempt) => Math.random() * Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
// Runs this process is bridging right now; sent in `hello` so the cloud can mark the others as interrupted.
const liveRuns = new Set();

// A long run outlives one connection: Wi-Fi changes, NAT idle timeouts and a sleeping laptop all kill it, usually without
// any close event. Ping every PING_MS (the server answers protocol pings on its own); a connection that answered nothing
// for a whole interval is dead, so cut it and let the caller reconnect.
const PING_MS = Number(process.env.CLEARSPEC_PING_MS) || 20_000;
function keepAlive(ws, what) {
  let awaiting = false;
  let tick = Date.now();
  const mark = () => { awaiting = false; };
  ws.on("pong", mark);
  ws.on("message", mark);
  const timer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const late = Date.now() - tick > PING_MS * 1.5; // this process was stalled (busy, or the computer slept): a reply may be waiting unread
    tick = Date.now();
    if (awaiting && !late) { log(`${what}: no answer from the server, reconnecting…`); ws.terminate(); return; }
    awaiting = true;
    ws.ping();
  }, PING_MS);
  ws.on("close", () => clearInterval(timer));
}

/** The local engine: server.mjs on a random port, reachable only with our token. */
export async function startLocalEngine({ skillDir, defaultProject }) {
  const token = randomBytes(18).toString("base64url");
  const srv = await startServer({ port: 0, skillDir, defaultProject, token });
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { "x-clearspec-token": token, "content-type": "application/json" };
  async function call(p, body) {
    const res = await fetch(base + p, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data;
  }
  function watch(sessionId, onEvent) {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?session=${sessionId}`, { headers: { origin: base, "x-clearspec-token": token } });
    ws.on("message", (m) => onEvent(JSON.parse(m.toString())));
    return ws;
  }
  return { call, watch, close: srv.close };
}

/**
 * Relay one run between the local engine and the cloud.
 * Upstream protocol (JSON over WebSocket to /ws/runner/:runId?token=…):
 *   runner → cloud: {t:"started", session} {t:"event", n, e} {t:"file", path, data, mtime} {t:"done"}
 *   cloud → runner: {t:"resume", received} {t:"cmd", cmd, body}
 */
export async function bridgeRun(args) {
  liveRuns.add(args.runId);
  try { return await relayRun(args); }
  finally { liveRuns.delete(args.runId); }
}

async function relayRun({ engine, server, runId, runToken, body }) {
  const sent = []; // every upstream message, so a reconnect can resend what the cloud missed
  let up = null;
  let finished = false;
  let session = null;
  const fileTimes = new Map();

  const push = (msg) => {
    sent.push(msg);
    if (up?.readyState === WebSocket.OPEN) up.send(JSON.stringify(msg));
  };

  let opened = false;
  const connect = () => new Promise((resolve) => {
    opened = false;
    const ws = new WebSocket(`${wsBase(server)}/ws/runner/${runId}?token=${encodeURIComponent(runToken)}`);
    ws.on("open", () => { opened = true; });
    keepAlive(ws, "run connection");
    ws.on("message", async (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.t === "resume") {
        // The cloud always opens with `resume`. Go live only now, in the same tick as the resend, so nothing is sent twice.
        for (const msg of sent.slice(m.received ?? 0)) ws.send(JSON.stringify(msg));
        up = ws;
      } else if (m.t === "cmd" && session) {
        try {
          if (m.cmd === "attach") await attach(m.body);
          else await engine.call(`/api/sessions/${session.id}/${m.cmd}`, m.body ?? {});
        }
        catch (err) { push({ t: "event", e: { type: "notice", severity: "warning", title: `Couldn't ${m.cmd}`, description: err.message } }); }
      }
    });
    ws.on("close", () => { if (up === ws) up = null; resolve(); });
    ws.on("error", () => {});
  });

  // Keep the upstream connection alive until the run ends; reconnect with backoff.
  (async () => {
    let attempt = 0;
    while (!finished) {
      await connect(); // settles when this connection closes
      if (finished) break;
      if (opened) attempt = 0; // it had connected, so start the backoff over
      await sleep(backoff(attempt++));
    }
  })();
  for (let i = 0; i < 50 && !up; i++) await sleep(200);

  /** Download the attachments the cloud holds, then hand them to the engine (contract §5.3). */
  async function attach(body) {
    const files = [];
    for (const { name } of body?.files ?? []) {
      const res = await fetch(`${server.replace(/\/$/, "")}/runner/${runId}/attachment/${encodeURIComponent(name)}?token=${encodeURIComponent(runToken)}`);
      if (!res.ok) throw new Error(`${name}: download failed (HTTP ${res.status})`);
      files.push({ name, base64: Buffer.from(await res.arrayBuffer()).toString("base64") });
    }
    await engine.call(`/api/sessions/${session.id}/attach`, { files });
  }

  /** Upload the run's outputs and docs/agents/*, paths relative to projectDir (contract §4). Only changed files are sent. */
  function syncFiles(o) {
    if (!session) return;
    const rels = [o.spec?.path, o.glossary?.path, ...(o.adrs ?? []).map((a) => a.path), ...(o.attachments ?? []), ...(o.mockups?.pages ?? []).map((m) => m.path)].filter(Boolean);
    try {
      for (const f of fs.readdirSync(path.join(session.projectDir, "docs", "agents"))) rels.push(`docs/agents/${f}`);
    } catch {}
    for (const rel of rels) {
      const full = path.join(session.projectDir, rel);
      let st; try { st = fs.statSync(full); } catch { continue; }
      if (!st.isFile() || fileTimes.get(rel) === st.mtimeMs) continue;
      fileTimes.set(rel, st.mtimeMs);
      if (st.size > MAX_FILE) { push({ t: "event", e: { type: "notice", severity: "warning", title: "File too large to preview", description: rel } }); continue; }
      push({ t: "file", path: rel, data: fs.readFileSync(full).toString("base64"), mtime: st.mtimeMs });
    }
  }

  try {
    session = await engine.call("/api/sessions", body);
  } catch (err) {
    push({ t: "event", e: { type: "error", kind: /not found|installed/i.test(err.message) ? "not-installed" : "other", message: err.message } });
    push({ t: "event", e: { type: "status", state: "error", detail: err.message } });
    push({ t: "done" });
    finished = true;
    await sleep(1500);
    up?.close();
    return;
  }
  push({ t: "started", session });
  log(`Run ${runId}: ${session.agentName} in ${session.projectDir}`);

  await new Promise((resolve) => {
    const ws = engine.watch(session.id, (e) => {
      const events = e.type === "hello" ? e.events : [e];
      for (const ev of events) {
        push({ t: "event", e: ev });
        if (ev.type === "outputs") syncFiles(ev);
        if (ev.type === "setup" && ev.state === "done") syncFiles({}); // docs/agents/* written by setup
        if (ev.type === "status" && ["done", "stopped", "error"].includes(ev.state)) setTimeout(resolve, 500);
      }
    });
    ws.on("close", resolve);
  });
  push({ t: "done" });
  finished = true;
  log(`Run ${runId}: finished`);
  await sleep(1500);
  up?.close();
}

// ---------------------------------------------------------------------------------------------
// clearspec connect

// CLEARSPEC_HOME moves the pairing file, so tests and a second server never overwrite your real pairing.
const CONFIG = path.join(process.env.CLEARSPEC_HOME || path.join(os.homedir(), ".clearspec"), "connector.json");
const readConfig = () => { try { return JSON.parse(fs.readFileSync(CONFIG, "utf8")); } catch { return null; } };
function writeConfig(c) {
  fs.mkdirSync(path.dirname(CONFIG), { recursive: true });
  fs.writeFileSync(CONFIG, JSON.stringify(c, null, 2), { mode: 0o600 });
}

// The lock holds the pid of the window that is connected. A lock whose pid is gone is stale and gets replaced.
const LOCK = path.join(path.dirname(CONFIG), "connect.lock");
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; } };
/** Returns the pid of another live connect window, or null after taking the lock for this process. */
function takeConnectLock() {
  let held = NaN;
  try { held = Number(fs.readFileSync(LOCK, "utf8")); } catch {}
  if (held && held !== process.pid && pidAlive(held)) return held;
  fs.mkdirSync(path.dirname(LOCK), { recursive: true });
  fs.writeFileSync(LOCK, String(process.pid));
  process.once("exit", () => {
    try { if (Number(fs.readFileSync(LOCK, "utf8")) === process.pid) fs.rmSync(LOCK, { force: true }); } catch {}
  });
  return null;
}

export async function connect({ code, server, project }) {
  let cfg = readConfig();
  if (code) {
    if (!server) throw new Error("Pass --server <url of the clearspec web app>.");
    const res = await fetch(`${server.replace(/\/$/, "")}/api/connector/claim`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: code.trim().toUpperCase(), name: os.hostname(), platform: `${process.platform}-${process.arch}`, version: VERSION }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error ?? `Pairing failed (HTTP ${res.status})`);
    cfg = { server: server.replace(/\/$/, ""), token: data.token, login: data.login, name: os.hostname() };
    writeConfig(cfg);
    console.log(`\n  Paired with ${data.login}'s clearspec account.`);
  }
  if (!cfg?.token) throw new Error("This computer isn't paired yet. In the web app choose “Add a computer” and run the command it shows.");

  // Two windows for one computer would take turns pushing each other off: only the first one connects.
  const other = takeConnectLock();
  if (other) { console.log(`\n  Already connected in another window (pid ${other}).\n`); return; }

  const skillDir = resolveSkillDir();
  if (!skillDir) throw new Error("clearspec skill not found next to the package.");
  const engine = await startLocalEngine({ skillDir, defaultProject: path.resolve(project ?? process.cwd()) });
  console.log(`\n  clearspec ${VERSION} connected to ${cfg.server}\n  Runs started in the web app run here, with your own agent logins.\n  Default project: ${path.resolve(project ?? process.cwd())}\n  Keep this window open. Ctrl+C to disconnect.\n`);

  for (let attempt = 0; ; attempt++) {
    const ok = await new Promise((resolve) => {
      // The header is what newer servers read; the query keeps older ones working.
      const ws = new WebSocket(`${wsBase(cfg.server)}/ws/connector?token=${encodeURIComponent(cfg.token)}`, { headers: { Authorization: `Bearer ${cfg.token}` } });
      let alive = null;
      let readyTimer = null;
      let ready = false;
      ws.on("open", () => {
        attempt = 0;
        log("Connecting…");
        ws.send(JSON.stringify({ t: "hello", name: cfg.name, platform: `${process.platform}-${process.arch}`, version: VERSION, cwd: path.resolve(project ?? process.cwd()), runs: [...liveRuns] }));
        // Older Workers never send "ready", so fall back to "Online." after 10 s.
        readyTimer = setTimeout(() => { if (!ready) { ready = true; log("Online."); } }, 10_000);
        alive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: "ping" })), 25_000);
      });
      keepAlive(ws, "connection to the web app");
      ws.on("message", async (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.t === "ready") {
          if (!ready) { ready = true; clearTimeout(readyTimer); log("Online."); }
        } else if (m.t === "start") {
          bridgeRun({ engine, server: cfg.server, runId: m.runId, runToken: m.runToken, body: m.body }).catch((err) => log("Run failed:", err.message));
        } else if (m.t === "rpc") {
          const routes = {
            config: ["/api/config", m.body ?? {}], "agent-info": ["/api/agent-info", m.body], "pick-folder": ["/api/pick-folder", m.body],
            "skills-list": ["/api/skills/list", m.body ?? {}], "skills-search": ["/api/skills/search", m.body ?? {}],
            "skills-preview": ["/api/skills/preview", m.body ?? {}], "skills-install": ["/api/skills/install", m.body ?? {}],
          };
          const [p, b] = routes[m.method] ?? [];
          try {
            if (!p) throw new Error(`Unknown request ${m.method}`);
            ws.send(JSON.stringify({ t: "rpc-result", id: m.id, ok: true, data: await engine.call(p, b) }));
          } catch (err) {
            ws.send(JSON.stringify({ t: "rpc-result", id: m.id, ok: false, error: err.message }));
          }
        } else if (m.t === "revoked") {
          log("This computer was removed from your account. Pair it again to reconnect.");
          fs.rmSync(CONFIG, { force: true });
          process.exit(1);
        }
      });
      ws.on("close", (codeNum) => { clearInterval(alive); clearTimeout(readyTimer); resolve(codeNum === 4401 ? "rejected" : codeNum === 4000 ? "replaced" : "lost"); });
      ws.on("error", (err) => log("Connection problem:", err.message));
    });
    if (ok === "rejected") throw new Error("The server rejected this computer's token. Pair it again from the web app.");
    // A newer `clearspec connect` for this computer took over. Reconnecting would just push it off again, every second.
    if (ok === "replaced") {
      log("Another clearspec connect window took over this computer, so this one stopped taking new runs. Runs it already started keep going here; close this window when they're done.");
      return;
    }
    const wait = backoff(attempt);
    log(`Disconnected. Reconnecting in ${Math.round(wait / 1000)} s…`);
    await sleep(wait);
  }
}
