// The supervisor's local control channel: one per OS user and state folder. Windows uses a named pipe; elsewhere a Unix
// socket in the state folder, mode 0600. One JSON line per request, one JSON line per reply. Commands are answered by
// supervisor.mjs: ping, status, restart, stop, logs-path.
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { homeDir } from "./device.mjs";

export const isWin = process.platform === "win32";
const MAX_REQUEST = 64 * 1024;

function osUsername() {
  try { return os.userInfo().username; } catch { return process.env.USERNAME || process.env.USER || ""; }
}

/** The channel's address: a named pipe per OS user and state folder on Windows, a socket file elsewhere. */
export function controlPath(home = homeDir()) {
  if (isWin) {
    const tag = crypto.createHash("sha256").update(`${osUsername()}\0${home}`, "utf8").digest("hex").slice(0, 12);
    return `\\\\.\\pipe\\clearspec-${tag}`;
  }
  return path.join(home, "control.sock");
}

/** Sends one command and resolves with the reply, or null when nothing answers (no server, refused, or timed out). */
export function sendControl(cmd, { home = homeDir(), timeoutMs = 2000 } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let buf = "";
    const sock = net.createConnection(controlPath(home));
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      sock.destroy();
      resolve(value);
    };
    timer = setTimeout(() => finish(null), timeoutMs);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(`${JSON.stringify({ cmd })}\n`));
    sock.on("data", (d) => {
      buf += d;
      const i = buf.indexOf("\n");
      if (i < 0) return;
      try { finish(JSON.parse(buf.slice(0, i))); } catch { finish(null); }
    });
    sock.on("error", () => finish(null));
    sock.on("close", () => finish(null));
  });
}

/** The server side: calls handler(request) for each request line and writes its result back as one line. */
function makeServer(handler) {
  return net.createServer((sock) => {
    sock.setEncoding("utf8");
    let buf = "";
    let answered = false;
    sock.on("error", () => {});
    sock.on("data", async (d) => {
      if (answered) return;
      buf += d;
      if (buf.length > MAX_REQUEST) { answered = true; sock.destroy(); return; }
      const i = buf.indexOf("\n");
      if (i < 0) return;
      answered = true;
      let req = {};
      try { req = JSON.parse(buf.slice(0, i)); } catch {}
      let res;
      try { res = await handler(req); } catch (err) { res = { ok: false, error: err.message }; }
      sock.end(`${JSON.stringify(res)}\n`);
    });
  });
}

const listenOn = (server, p) => new Promise((resolve, reject) => {
  const onError = (err) => reject(err);
  server.once("error", onError);
  server.listen(p, () => { server.off("error", onError); resolve(); });
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Takes the control channel for this process.
 *   { server, path }                    this process is now the one live supervisor
 *   { live: true, answered: true }      another supervisor for this user answers: this one should exit quietly
 *   { live: true, answered: false }     Windows: the pipe is in use but nothing answers (only possible on Windows)
 * POSIX: a socket file that nothing answers is stale (a crashed supervisor), so it is removed and bound again.
 */
export async function takeControl(handler, home = homeDir()) {
  const p = controlPath(home);
  if (!isWin) fs.mkdirSync(home, { recursive: true });
  let server = makeServer(handler);
  try {
    await listenOn(server, p);
  } catch (err) {
    if (err.code !== "EADDRINUSE") throw err;
    if ((await sendControl("ping", { home }))?.ok) return { live: true, answered: true };
    if (isWin) {
      // A pipe in use is a live owner. Give it a moment to answer (it may still be starting), then report it.
      for (let i = 0; i < 3; i++) {
        await sleep(500);
        if ((await sendControl("ping", { home }))?.ok) return { live: true, answered: true };
      }
      return { live: true, answered: false };
    }
    fs.rmSync(p, { force: true }); // stale: nothing answers, so the old socket file goes
    server = makeServer(handler);
    await listenOn(server, p);
  }
  if (!isWin) fs.chmodSync(p, 0o600);
  return { server, path: p };
}
