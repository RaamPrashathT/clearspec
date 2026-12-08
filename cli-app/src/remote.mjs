// The service (`daemon --child`, started by the supervisor in supervisor.mjs): keeps this signed-in computer connected to
// the hosted web app (web-app/), waits for runs, and runs them with the agent CLIs already logged in here. It starts the
// local engine (server.mjs) headlessly and relays its events to the run's Durable Object.
import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import WebSocket from "ws";
import { startServer, resolveSkillDir } from "./server.mjs";
import { homeDir, readDevice, deleteDevice, loadKey, getAccess, reauthAnswer, REVOKED_MESSAGE } from "./device.mjs";

const VERSION = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
const MAX_FILE = 900 * 1024; // Workers WebSocket messages are capped at 1 MiB
const wsBase = (server) => server.replace(/^http/, "ws").replace(/\/$/, "");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toLocaleTimeString(), ...a);
// Which of the folders the web app sent exist here as directories (the answer to "ready" and "folders?").
const folderReport = (paths) => (Array.isArray(paths) ? paths : []).map(String).map((p) => {
  let exists = false;
  try { exists = fs.existsSync(p) && fs.statSync(p).isDirectory(); } catch { exists = false; }
  return { path: p, exists };
});
// Full jitter: a random wait up to the exponential cap, so many helpers don't retry in lockstep.
const backoff = (attempt) => Math.random() * Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
// Cloud run id → engine session id, for requests about one run (the git panel). Sessions stay in the engine until it exits.
const runSessions = new Map();

// Runs this service is relaying right now, by run id. Written to runs.json and sent to the supervisor.
const openRuns = new Map();
// Runs left open by the service process before this one (runs.json at start). Each is told it was interrupted, then dropped.
let pendingRuns = [];
// This service's connection to the web app, as the supervisor reports it.
let connection = { connected: false, since: null };
const runsFile = () => path.join(homeDir(), "runs.json");

/** runs.json: the runs still open, including any left from an earlier service process that haven't been reported yet. */
function persistRuns() {
  const list = [...pendingRuns, ...openRuns.values()];
  try {
    fs.mkdirSync(homeDir(), { recursive: true });
    fs.writeFileSync(runsFile(), JSON.stringify(list, null, 2));
  } catch (err) { log(`Couldn't write runs.json: ${err.message}`); }
}
function readRunsFile() {
  try {
    const list = JSON.parse(fs.readFileSync(runsFile(), "utf8"));
    return Array.isArray(list) ? list.filter((r) => typeof r?.runId === "string") : [];
  } catch { return []; }
}

/** Tells the supervisor (when this runs under one) about the connection and the open runs. */
function reportState() {
  if (typeof process.send === "function" && process.connected) {
    try { process.send({ t: "state", connection, runs: [...openRuns.values()] }); } catch {}
  }
}
function setConnection(next) {
  connection = next;
  reportState();
}

// A long run outlives one connection: Wi-Fi changes, NAT idle timeouts and a sleeping laptop all kill it, usually without
// any close event. Ping every PING_MS (the server answers protocol pings on its own); a connection that answered nothing
// for a whole interval is dead, so cut it and let the caller reconnect.
const PING_MS = Number(process.env.CLEARSPEC_PING_MS) || 20_000;
export function keepAlive(ws, what, pingMs = PING_MS) {
  let awaiting = false;
  let tick = Date.now();
  const mark = () => { awaiting = false; };
  ws.on("pong", mark);
  ws.on("message", mark);
  const timer = setInterval(() => {
    if (ws.readyState !== WebSocket.OPEN) return;
    const late = Date.now() - tick > pingMs * 1.5; // this process was stalled (busy, or the computer slept): a reply may be waiting unread
    tick = Date.now();
    if (awaiting && !late) { log(`${what}: no answer from the server, reconnecting…`); ws.terminate(); return; }
    awaiting = true;
    ws.ping();
  }, pingMs);
  ws.on("close", () => clearInterval(timer));
}

/** The local engine: server.mjs on a random port, reachable only with our token. */
export async function startLocalEngine({ skillDir, defaultProject, trustFile = null }) {
  const token = randomBytes(18).toString("base64url");
  const srv = await startServer({ port: 0, skillDir, defaultProject, token, trustFile });
  const base = `http://127.0.0.1:${srv.port}`;
  const headers = { "x-clearspec-token": token, "content-type": "application/json" };
  async function call(p, body) {
    const res = await fetch(base + p, body === undefined ? { headers } : { method: "POST", headers, body: JSON.stringify(body) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { code: data.code });
    return data;
  }
  function watch(sessionId, onEvent) {
    const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?session=${sessionId}`, { headers: { origin: base, "x-clearspec-token": token } });
    ws.on("message", (m) => onEvent(JSON.parse(m.toString())));
    return ws;
  }
  return { call, watch, close: srv.close };
}

/** The run's WebSocket URL. No secrets here: the device access token goes in the Authorization header. */
export const runnerUrl = (server, runId) => `${wsBase(server)}/ws/runner/${runId}`;
/** One uploaded attachment's URL. No secrets here either: the access token goes in the Authorization header. */
export const attachmentUrl = (server, runId, name) => `${server.replace(/\/$/, "")}/runner/${runId}/attachment/${encodeURIComponent(name)}`;

/**
 * Relay one run between the local engine and the cloud.
 * Upstream protocol (JSON over WebSocket to /ws/runner/:runId, with `Authorization: Bearer <access>`):
 *   runner → cloud: {t:"started", session} {t:"event", n, e} {t:"file", path, data, mtime} {t:"done"}
 *   cloud → runner: {t:"resume", received} {t:"cmd", cmd, body}
 * `access()` returns a fresh device access token (the caller caches it).
 */
export async function bridgeRun(args) {
  openRuns.set(args.runId, { runId: args.runId, startedAt: new Date().toISOString(), projectDir: args.body?.projectDir || null });
  persistRuns();
  reportState();
  try { return await relayRun(args); }
  finally {
    openRuns.delete(args.runId);
    persistRuns();
    reportState();
  }
}

/**
 * Tells the cloud that a run left open by an earlier service process was interrupted (the agent died with that process):
 * the run gets a "stopped" status with the detail "Stopped: the computer restarted", the same shape relayRun uses.
 * Resolves "done" when the run is marked or the server refuses it (403, 404, or 4404: the run is gone), and "retry" when
 * the server couldn't be reached, so the run stays in runs.json for the next start.
 */
export async function markInterrupted({ server, runId, access }) {
  let token;
  try { token = await access(); } catch { return "retry"; }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (outcome) => { if (!settled) { settled = true; clearTimeout(limit); resolve(outcome); } };
    const ws = new WebSocket(runnerUrl(server, runId), { headers: { Authorization: `Bearer ${token}` } });
    const limit = setTimeout(() => { ws.terminate(); finish("retry"); }, 15_000);
    ws.on("open", () => {
      ws.send(JSON.stringify({ t: "event", e: { type: "status", state: "stopped", detail: "Stopped: the computer restarted" } }));
      ws.send(JSON.stringify({ t: "done" }));
      finish("done");
      ws.close();
    });
    ws.on("unexpected-response", (_req, res) => {
      res.resume();
      finish(res.statusCode === 403 || res.statusCode === 404 ? "done" : "retry");
      ws.terminate();
    });
    ws.on("close", (code) => finish(code === 4404 ? "done" : "retry"));
    ws.on("error", () => finish("retry"));
  });
}

async function relayRun({ engine, server, runId, access, body }) {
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
  const connect = async () => {
    opened = false;
    // A fresh access token for every connect and reconnect; if it can't be had, this attempt ends and the loop backs off.
    let token;
    try { token = await access(); }
    catch (err) { log(`Run ${runId}: couldn't get a sign-in token: ${err.message}`); return; }
    await new Promise((resolve) => openSocket(token, resolve));
  };
  const openSocket = (token, resolve) => {
    const ws = new WebSocket(runnerUrl(server, runId), { headers: { Authorization: `Bearer ${token}` } });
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
    // The run was deleted (4404), or the server refuses this computer for it (403/404): reconnecting can't help.
    const giveUp = (why) => { if (!finished) log(`Run ${runId}: ${why}; no longer relaying it.`); finished = true; };
    ws.on("unexpected-response", (_req, res) => {
      if (res.statusCode === 403 || res.statusCode === 404) giveUp(`the server refused it (HTTP ${res.statusCode})`);
      ws.terminate();
    });
    ws.on("close", (code) => {
      if (code === 4404) giveUp("it was deleted in the web app");
      if (up === ws) up = null;
      resolve();
    });
    ws.on("error", () => {});
  };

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
      const res = await fetch(attachmentUrl(server, runId, name), { headers: { Authorization: `Bearer ${await access()}` } });
      if (!res.ok) throw new Error(`${name}: download failed (HTTP ${res.status})`);
      files.push({ name, base64: Buffer.from(await res.arrayBuffer()).toString("base64") });
    }
    await engine.call(`/api/sessions/${session.id}/attach`, { files });
  }

  /** Upload the run's outputs and docs/agents/*, paths relative to projectDir (contract §4). Only changed files are sent. */
  function syncFiles(o) {
    if (!session) return;
    const rels = [o.spec?.path, o.glossary?.path, ...(o.adrs ?? []).map((a) => a.path), ...(o.attachments ?? []), ...(o.mockups?.pages ?? []).map((m) => m.path), ...(o.cells ?? []).map((c) => c.path)].filter(Boolean);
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
  runSessions.set(runId, session.id);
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
// The service (`daemon --child`). The single-copy check and the restarts are the supervisor's (supervisor.mjs).

export async function daemon({ project } = {}) {
  const device = readDevice();
  if (!device) throw new Error("This computer isn't signed in. Run: clearspec login --server <url>");
  const key = await loadKey(device); // throws a clear message when the key is missing

  const skillDir = resolveSkillDir();
  if (!skillDir) throw new Error("clearspec skill not found next to the package.");
  const defaultProject = path.resolve(project ?? process.cwd());
  const engine = await startLocalEngine({ skillDir, defaultProject, trustFile: path.join(homeDir(), "folders.json") });
  console.log(`
  clearspec ${VERSION} connected to ${device.server} as ${device.login}
  Runs started in the web app run here, with your own agent logins.
  Default project: ${defaultProject}
  Stop it with: clearspec stop
`);

  // The device access token for the runs: reused until 60 s before it expires, then fetched again.
  let cachedAccess = null;
  const runAccess = async () => {
    if (!cachedAccess || Date.now() >= cachedAccess.exp - 60_000) cachedAccess = await getAccess(device, key);
    return cachedAccess.access;
  };

  // Runs an earlier service process left open: the agent died with that process, so each is marked interrupted in the
  // cloud and dropped from runs.json. A run the server refuses (403, 404, 4404) is dropped too; a network failure keeps it
  // for the next start.
  pendingRuns = readRunsFile().filter((r) => !openRuns.has(r.runId));
  persistRuns();
  (async () => {
    for (const run of [...pendingRuns]) {
      const outcome = await markInterrupted({ server: device.server, runId: run.runId, access: runAccess });
      if (outcome !== "done") continue;
      pendingRuns = pendingRuns.filter((r) => r.runId !== run.runId);
      persistRuns();
      log(`Run ${run.runId}: marked as stopped (the computer restarted).`);
    }
  })();

  // The computer was removed in the web app or by `clearspec logout` elsewhere: its key and device file go, the local
  // engine stops, and the error carries exit code 3, which the supervisor reads as "don't restart".
  const removed = async () => {
    await deleteDevice(); // removes the key from the OS store too
    Promise.resolve().then(() => engine.close()).catch(() => {});
    return Object.assign(new Error(REVOKED_MESSAGE), { exitCode: 3 });
  };

  for (let attempt = 0; ; attempt++) {
    // A fresh short-lived token before every connect. The server says "revoked" only when this device is gone.
    let access;
    try {
      ({ access } = await getAccess(device, key));
    } catch (err) {
      if (err.revoked) throw await removed();
      log(`Couldn't get a sign-in token: ${err.message}`);
      await sleep(backoff(attempt));
      continue;
    }
    const ok = await new Promise((resolve) => {
      let alive = null;
      let readyTimer = null;
      let ready = false;
      let refused = false;
      // The token travels in a header only: never in the URL, where proxies and logs would keep it.
      const ws = new WebSocket(`${wsBase(device.server)}/ws/device`, { headers: { Authorization: `Bearer ${access}` } });
      ws.on("open", () => {
        attempt = 0;
        log("Connecting…");
        ws.send(JSON.stringify({ t: "hello", name: device.name, platform: `${process.platform}-${process.arch}`, version: VERSION, cwd: path.resolve(project ?? process.cwd()), runs: [...openRuns.keys()] }));
        // Older Workers never send "ready", so fall back to "Online." after 10 s.
        readyTimer = setTimeout(() => { if (!ready) { ready = true; setConnection({ connected: true, since: new Date().toISOString() }); log("Online."); } }, 10_000);
        alive = setInterval(() => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify({ t: "ping" })), 25_000);
      });
      keepAlive(ws, "connection to the web app");
      // A refused upgrade (HTTP 401) is the same as close 4401: reconnect with a fresh token.
      ws.on("unexpected-response", (_req, res) => {
        refused = true;
        res.resume();
        resolve(res.statusCode === 401 ? "rejected" : "lost");
        ws.terminate();
      });
      ws.on("message", async (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.t === "ready") {
          if (!ready) { ready = true; clearTimeout(readyTimer); setConnection({ connected: true, since: new Date().toISOString() }); log("Online."); }
          // The folders this computer's environments use: which of them are missing here.
          ws.send(JSON.stringify({ t: "folders", folders: folderReport(m.folders) }));
        } else if (m.t === "folders?") {
          // The web app changed an environment's folder: check the new list.
          ws.send(JSON.stringify({ t: "folders", folders: folderReport(m.folders) }));
        } else if (m.t === "start") {
          bridgeRun({ engine, server: device.server, runId: m.runId, access: runAccess, body: m.body }).catch((err) => log("Run failed:", err.message));
        } else if (m.t === "rpc") {
          const routes = {
            config: ["/api/config", m.body ?? {}], "agent-info": ["/api/agent-info", m.body], "pick-folder": ["/api/pick-folder", m.body],
            "skills-list": ["/api/skills/list", m.body ?? {}], "skills-search": ["/api/skills/search", m.body ?? {}],
            "skills-preview": ["/api/skills/preview", m.body ?? {}], "skills-install": ["/api/skills/install", m.body ?? {}],
          };
          // The git panel of one run: the run must be open in this process (body: { runId, op, args }).
          const sid = m.method === "git" ? runSessions.get(String(m.body?.runId ?? "")) : null;
          if (sid) routes.git = [`/api/sessions/${sid}/git`, { op: m.body?.op, args: m.body?.args }];
          // The git panel before a run: an environment's folder (body: { projectDir, op, args }); the engine checks the folder.
          routes.gitEnv = ["/api/env-git", { projectDir: m.body?.projectDir, op: m.body?.op, args: m.body?.args }];
          const [p, b] = routes[m.method] ?? [];
          try {
            if (m.method === "git" && !sid) {
              throw Object.assign(new Error("This run isn't open on that computer any more (clearspec restarted on it). Start a new run in this folder to use git here."), { code: "not-live" });
            }
            if (!p) throw new Error(`Unknown request ${m.method}`);
            ws.send(JSON.stringify({ t: "rpc-result", id: m.id, ok: true, data: await engine.call(p, b) }));
          } catch (err) {
            ws.send(JSON.stringify({ t: "rpc-result", id: m.id, ok: false, error: err.message, code: err.code }));
          }
        } else if (m.t === "reauth") {
          // The server's re-check: prove this computer still holds its key. Within 30 s, or the server closes 4401.
          ws.send(JSON.stringify(reauthAnswer(key, device.server, device.deviceId, m.nonce)));
        } else if (m.t === "revoked") {
          resolve("revoked");
          ws.close();
        }
      });
      ws.on("close", (codeNum) => {
        clearInterval(alive); clearTimeout(readyTimer);
        setConnection({ connected: false, since: null });
        resolve(codeNum === 4401 ? "rejected" : codeNum === 4000 ? "replaced" : "lost");
      });
      ws.on("error", (err) => { if (!refused) log("Connection problem:", err.message); });
    });
    // A newer `clearspec daemon` for this computer took over. Reconnecting would just push it off again, every second.
    // The supervisor would restart the service, and that would push the other connection off again. So this one stays up
    // without a connection: the runs it has keep going, and `clearspec stop` ends it.
    if (ok === "replaced") {
      log("Another clearspec service took over this computer, so this one stopped taking new runs. Runs it already started keep going here; clearspec stop ends it when they're done.");
      await new Promise(() => {});
    }
    if (ok === "revoked") throw await removed();
    // "rejected": the next pass fetches a new token, and that fetch says "revoked" if the device is gone.
    const wait = backoff(attempt);
    log(`Disconnected. Reconnecting in ${Math.round(wait / 1000)} s…`);
    await sleep(wait);
  }
}
