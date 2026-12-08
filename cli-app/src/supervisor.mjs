// `clearspec daemon` without --child: the supervisor. Keeps one copy of the service per OS user: it starts the service as
// a child (`daemon --child`), restarts it when it exits (backoff 1 s, 2 s, 4 s ... 60 s; the backoff starts over after the
// child has been up for 10 minutes), and answers the control channel (control.mjs). Exit code 3 from the service means
// the computer was removed: the supervisor stops there. Also the helpers behind `status`, `logs`, `start`, `stop`, `restart`.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { homeDir, readDevice, loadKey, REVOKED_MESSAGE } from "./device.mjs";
import { takeControl, sendControl, isWin } from "./control.mjs";
import { createLog, logFile, followLog } from "./log.mjs";
import { currentService } from "./os-service.mjs";

const BIN = fileURLToPath(new URL("../bin/clearspec.mjs", import.meta.url));
const VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")).version;
const BACKOFF_BASE_MS = Number(process.env.CLEARSPEC_BACKOFF_MS) || 1000; // tests make it small
const BACKOFF_MAX_MS = 60_000;
const RESET_AFTER_MS = 10 * 60_000;
const STOP_GRACE_MS = 5000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);

/** Test only: CLEARSPEC_CHILD_CMD is a JSON array [command, ...args] that replaces the service as the child. */
function childOverride() {
  const text = process.env.CLEARSPEC_CHILD_CMD;
  if (!text) return null;
  const [cmd, ...args] = JSON.parse(text);
  return { cmd, args };
}

/** Sends each complete line of a child's output stream to `fn`. */
function pipeLines(stream, fn) {
  let buf = "";
  stream.setEncoding("utf8");
  stream.on("data", (d) => {
    const parts = (buf + d).split("\n");
    buf = parts.pop();
    for (const p of parts) fn(p.replace(/\r$/, ""));
  });
  stream.on("end", () => { if (buf) fn(buf); buf = ""; });
  stream.on("error", () => {});
}

/** Ends a child and everything it started. Windows: taskkill /T /F. Elsewhere: the child's process group (it is detached). */
function endTree(proc) {
  return new Promise((resolve) => {
    proc.__stopping = true;
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    let grace = null, limit = null;
    const done = () => { clearTimeout(grace); clearTimeout(limit); resolve(); };
    proc.once("exit", done);
    if (isWin) {
      spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
    } else {
      try { process.kill(-proc.pid, "SIGTERM"); } catch {}
      grace = setTimeout(() => { try { process.kill(-proc.pid, "SIGKILL"); } catch {} }, STOP_GRACE_MS);
    }
    limit = setTimeout(done, STOP_GRACE_MS + 3000);
  });
}

/**
 * `clearspec daemon` (the supervisor). Resolves with the exit code once the control channel is set up; the service
 * keeps the process alive after that. Returns 0 at once, with no output, when another copy for this user is running.
 */
export async function supervise({ project } = {}) {
  const home = homeDir();
  const override = childOverride();
  fs.mkdirSync(home, { recursive: true });
  fs.rmSync(path.join(home, "connect.lock"), { force: true }); // the process-id lock of older versions, if it is left

  if (!override) {
    const device = readDevice();
    if (!device) { console.error("\n  This computer isn't signed in. Run: clearspec login --server <url>\n"); return 1; }
    try { await loadKey(device); } catch (err) { console.error(`\n  ${err.message}\n`); return 1; }
  }

  const log = createLog({ file: logFile(home), echo: Boolean(process.stdout.isTTY) || process.env.CLEARSPEC_LOG_STDOUT === "1" });
  const st = {
    child: null, state: "starting", since: Date.now(), restarts: 0, spawned: false,
    startedAt: Date.now(), upSince: 0, step: 0, timer: null, shuttingDown: false,
    connection: { connected: false, since: null }, runs: [],
  };
  let taken = null;

  /** Ends the child tree, closes the channel and exits. `quiet`: no closing log line (the revoked message is the last line). */
  async function shutdown(code, quiet = false) {
    if (st.shuttingDown) return;
    st.shuttingDown = true;
    clearTimeout(st.timer);
    if (st.child) await endTree(st.child);
    if (!quiet) log.info("Service stopped");
    try { taken?.server?.close(); } catch {}
    if (taken?.path && !isWin) fs.rmSync(taken.path, { force: true });
    process.exit(code);
  }

  function statusReply() {
    return {
      ok: true, pid: process.pid, startedAt: iso(st.startedAt),
      child: { pid: st.child?.pid ?? null, state: st.state, since: iso(st.since), restarts: st.restarts },
      connection: { connected: st.connection.connected, since: st.connection.since },
      runs: st.runs, version: VERSION,
    };
  }

  async function restartChild() {
    clearTimeout(st.timer);
    st.timer = null;
    log.info("Restarting the service on request");
    if (st.child) await endTree(st.child);
    spawnChild();
  }

  const handler = async (req) => {
    switch (req?.cmd) {
      case "ping": return { ok: true, pid: process.pid };
      case "status": return statusReply();
      case "restart": restartChild(); return { ok: true };
      case "stop":
        log.info("Stopping on request");
        setTimeout(() => shutdown(0), 200); // after this reply has been written
        return { ok: true };
      case "logs-path": return { ok: true, path: log.file };
      default: return { ok: false, error: `unknown command: ${req?.cmd ?? ""}` };
    }
  };

  taken = await takeControl(handler, home);
  if (taken.live) {
    if (taken.answered) return 0; // another copy is running: quietly
    console.error("\n  The clearspec service holds its control channel but doesn't answer. Stop it with: clearspec stop\n");
    return 1;
  }

  function onExit(proc, code, signal) {
    if (proc.__exited) return;
    proc.__exited = true;
    if (st.child === proc) {
      st.child = null;
      st.connection = { connected: false, since: null };
      st.runs = [];
    }
    if (proc.__stopping || st.shuttingDown) return; // a stop or restart asked for this; it decides what happens next
    if (code === 3) {
      log.error(REVOKED_MESSAGE); // the last line
      // Removed: take the OS service entry away too, or launchd/systemd (KeepAlive, Restart=always) would start this
      // supervisor again and again with no device. On macOS and Linux the last step of uninstall ends this process.
      (async () => {
        try { const svc = await currentService(); if (await svc.isInstalled()) await svc.uninstall(); }
        catch (err) { log.warn(`Couldn't remove the background service: ${err.message}`); }
        shutdown(0, true);
      })();
      return;
    }
    if (Date.now() - st.upSince >= RESET_AFTER_MS) st.step = 0;
    const delay = Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** st.step);
    st.step = Math.min(st.step + 1, 20);
    log.warn(`Service exited (${signal ? `signal ${signal}` : `code ${code}`}). Starting it again in ${Math.round(delay / 1000)} s.`);
    st.state = "waiting to restart";
    st.timer = setTimeout(spawnChild, delay);
  }

  function spawnChild() {
    clearTimeout(st.timer);
    st.timer = null;
    if (st.shuttingDown) return;
    const { cmd, args } = override ?? {
      cmd: process.execPath,
      args: [BIN, "daemon", "--child", ...(project ? ["--project", project] : [])],
    };
    const proc = spawn(cmd, args, { windowsHide: true, detached: !isWin, stdio: ["ignore", "pipe", "pipe", "ipc"] });
    st.child = proc;
    st.state = "running";
    st.since = Date.now();
    st.upSince = Date.now();
    if (st.spawned) st.restarts++;
    st.spawned = true;
    log.info(`Service started (pid ${proc.pid})`);
    pipeLines(proc.stdout, (line) => log.info(line));
    pipeLines(proc.stderr, (line) => log.error(line));
    proc.on("message", (m) => {
      if (m?.t !== "state") return;
      if (m.connection) st.connection = m.connection;
      if (Array.isArray(m.runs)) st.runs = m.runs;
    });
    proc.on("error", (err) => {
      log.error(`Service error: ${err.message}`);
      if (!proc.pid) onExit(proc, -1, null); // it never started, so no exit event will come
    });
    proc.on("exit", (code, signal) => onExit(proc, code, signal));
  }

  log.info(`clearspec ${VERSION} supervisor started (pid ${process.pid}, ${home})`);
  process.on("SIGINT", () => shutdown(0));
  process.on("SIGTERM", () => shutdown(0));
  spawnChild();
  return 0;
}

// ---------------------------------------------------------------------------------------------
// The commands that talk to a running supervisor (bin/clearspec.mjs).

async function waitFor(check, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return true;
    await sleep(300);
  }
  return false;
}

/** Asks the running supervisor to stop and waits for it to go. Returns true when one was running. */
export async function stopService() {
  const reply = await sendControl("stop");
  if (reply?.ok) await waitFor(async () => !(await sendControl("ping", { timeoutMs: 1000 }))?.ok, 20_000);
  await (await currentService()).stop(); // a supervisor that didn't answer the stop: end it by pid
  return Boolean(reply?.ok);
}

/** Starts the service and waits up to 10 s for it to answer. */
export async function startService() {
  if ((await sendControl("ping"))?.ok) return "running";
  await (await currentService()).start();
  return (await waitFor(async () => (await sendControl("ping"))?.ok, 10_000)) ? "started" : "timeout";
}

/** `clearspec logs [-f]`: prints the log (from the running service's control channel, or the default path). */
export async function showLogs({ follow = false } = {}) {
  const reply = await sendControl("logs-path");
  const file = reply?.ok ? reply.path : logFile();
  if (fs.existsSync(file)) process.stdout.write(fs.readFileSync(file, "utf8"));
  else console.log(`\n  No log yet: ${file}\n`);
  if (follow) followLog(file, (text) => process.stdout.write(text), { start: fs.existsSync(file) ? "end" : "beginning" });
  return 0;
}
