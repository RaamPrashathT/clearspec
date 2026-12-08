// `clearspec login` and `clearspec logout`: sign this computer in to the clearspec web app. Two paths run at once and
// whichever finishes first wins: the localhost return (the browser's Allow sends the browser back to this process) and
// the link and code (the user types the code on /link). Protocol: .scratch/device-connection/protocol.md and spec.md.
import fs from "node:fs";
import os from "node:os";
import http from "node:http";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { newKey, saveKey, loadKey, writeDevice, readDevice, deleteDevice, keyFilePath, fingerprint, origin, postJson, getAccess, revokeOnServer } from "./device.mjs";
import { OS_STORE_NAME } from "./keystore.mjs";
import { sendControl } from "./control.mjs";
import { currentService, serviceEntry, BROKEN_NOTE } from "./os-service.mjs";
import { stopService, startService } from "./supervisor.mjs";
import { logFile } from "./log.mjs";

const VERSION = JSON.parse(fs.readFileSync(fileURLToPath(new URL("../package.json", import.meta.url)), "utf8")).version;
const LOOPBACK_MS = 10 * 60_000;
const CONNECT_WAIT_MS = 20_000;

/** Resolves true after `ms`, or false at once when `signal` aborts first (no timer is left behind). */
function sleep(ms, signal) {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(false);
    const onAbort = () => { clearTimeout(timer); resolve(false); };
    const timer = setTimeout(() => { signal.removeEventListener("abort", onAbort); resolve(true); }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** A PKCE pair (RFC 7636): a random verifier and its S256 challenge, both base64url. */
export function pkcePair() {
  const verifier = crypto.randomBytes(32).toString("base64url");
  const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
}

/** The Allow page address for this sign-in. Every value is a query parameter, so nothing else is sent. */
export function authorizeUrl({ server, port, state, challenge, pub, name, platform, fp, version }) {
  const query = new URLSearchParams({ port: String(port), state, challenge, pub, name, platform, fp, version });
  return `${origin(server)}/device/authorize?${query}`;
}

/** False when a browser can't show the Allow page here: over SSH, or on Linux with no display. */
export function shouldOpenBrowser(env = process.env, platform = process.platform) {
  if (env.SSH_CONNECTION || env.SSH_TTY) return false;
  if (platform === "linux" && !env.DISPLAY && !env.WAYLAND_DISPLAY) return false;
  return true;
}

/**
 * Opens a URL in the default browser. Resolves true once the opener process has started, false when it couldn't start.
 * Windows uses rundll32 (no cmd.exe, so the URL's & characters are never parsed as shell syntax).
 */
export function openBrowser(url, platform = process.platform) {
  const [cmd, args] = platform === "win32" ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
    : platform === "darwin" ? ["open", [url]]
    : ["xdg-open", [url]];
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(cmd, args, { windowsHide: true, detached: true, stdio: "ignore" });
    } catch {
      return resolve(false);
    }
    child.once("error", () => resolve(false));
    child.once("spawn", () => { child.unref(); resolve(true); });
  });
}

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function reply(res, status, message) {
  return new Promise((resolve) => {
    res.once("close", resolve);
    res.writeHead(status, {
      "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close",
      "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'",
    });
    res.end(`<!doctype html><meta charset="utf-8"><title>clearspec</title><body style="font-family:system-ui,sans-serif;padding:3rem 1rem"><p>${escapeHtml(message)}</p></body>`, resolve);
  });
}

/**
 * Listens on 127.0.0.1 (a random port) for the browser's return to GET /callback. A wrong state is answered 400 and the
 * listener keeps waiting. A code is exchanged with `exchange(code)` (injected so tests can stub it); a successful
 * exchange, a denial, or the timeout ends the listener. Resolves { port, done, cancel } once it is listening; `done`
 * resolves with { kind: "connected", uid, deviceId, login } | { kind: "denied" } | { kind: "timeout" } | { kind: "cancelled" }.
 */
export function startCallbackListener({ state, exchange, timeoutMs = LOOPBACK_MS }) {
  let finished = false;
  let busy = false;
  let timer = null;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });

  const finish = (outcome) => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    server.close();
    server.closeAllConnections?.();
    resolveDone(outcome);
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (finished || req.method !== "GET" || url.pathname !== "/callback") {
      res.writeHead(404, { "content-type": "text/plain", connection: "close" });
      return res.end("Not found");
    }
    if (!sameSecret(url.searchParams.get("state") ?? "", state)) {
      return reply(res, 400, "This sign-in link is out of date. Run clearspec login again.");
    }
    if (busy) return reply(res, 409, "clearspec is already finishing the sign-in.");
    if (url.searchParams.get("error") === "access_denied") {
      busy = true;
      await reply(res, 200, "Denied. You can close this tab.");
      return finish({ kind: "denied" });
    }
    const code = url.searchParams.get("code");
    if (!code) return reply(res, 400, "Sign-in didn't finish. Run clearspec login again.");
    busy = true;
    try {
      const who = await exchange(code);
      await reply(res, 200, "clearspec is connected. You can close this tab.");
      finish({ kind: "connected", uid: who.uid, deviceId: who.deviceId, login: who.login });
    } catch (err) {
      busy = false; // the other path may still finish the sign-in
      await reply(res, 400, `Sign-in didn't work: ${err.message}. Run clearspec login again.`);
    }
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      timer = setTimeout(() => finish({ kind: "timeout" }), timeoutMs);
      resolve({ port: server.address().port, done, cancel: () => finish({ kind: "cancelled" }) });
    });
  });
}

/** Polls the link and code path until it is approved, denied, expired, or `signal` aborts. */
async function pollForApproval({ base, device_code, interval, expiresAt, signal }) {
  let every = interval;
  while (Date.now() < expiresAt) {
    if (!(await sleep(every * 1000, signal))) return { kind: "stopped" };
    let r;
    try {
      r = await postJson(`${base}/api/device/token`, { grant: "device_code", device_code }, signal);
    } catch {
      if (signal.aborted) return { kind: "stopped" };
      continue; // a network blip: try again until the code expires
    }
    if (r.ok) return { kind: "connected", uid: r.data.uid, deviceId: r.data.deviceId, login: r.data.login };
    switch (r.data.error) {
      case "authorization_pending": break;
      case "slow_down": every += 5; break;
      case "access_denied": return { kind: "denied" };
      case "expired_token": return { kind: "expired" };
      default: throw new Error(`Sign-in failed (${r.data.error ?? `HTTP ${r.status}`}).`);
    }
  }
  return { kind: "expired" };
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Polls the control channel until the service reports its Worker connection, or `ms` passes. */
async function waitForConnection(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await sendControl("status"))?.connection?.connected) return true;
    await pause(500);
  }
  return false;
}

/**
 * The service step of login (ticket 14), for the service object `svc`. A running service keeps the Node and entry it was
 * started with, so when the recorded Node or entry differs from `node` and `entry`, or the service is broken, it is
 * stopped, reinstalled, and started again: stop, then install, then start. Otherwise a service that already runs the
 * right entry is left alone. `alreadyStopped` says the caller stopped it before swapping in a new copy. `stop` and
 * `start` are injectable so tests can record the order. Throws with `installFailed` or `startFailed` set on the error.
 * @returns {Promise<"running" | "started" | "timeout" | "failed">} startService's answer
 */
export async function serviceStep(svc, { node, entry, linger, alreadyStopped = false, stop = stopService, start = startService }) {
  const recorded = svc.recorded?.() ?? null;
  const repair = svc.state() === "broken" || recorded?.node !== node || recorded?.entry !== entry;
  if (repair && !alreadyStopped) await stop();
  if (repair || !svc.isInstalled()) {
    try { await svc.install({ node, entry, linger }); } catch (err) { err.installFailed = true; throw err; }
  }
  try { return await start(); } catch (err) { err.startFailed = true; throw err; }
}

/**
 * Installs or repairs the background service (node = this process's node, entry = serviceEntry(), which copies the
 * package first when run from npx), starts it and waits for "Connected". Without a service manager it says how to stay
 * connected by hand instead. `linger` ("yes" | "no" | undefined) is passed to the Linux service (--yes and --no-linger).
 */
async function connectService(linger) {
  const svc = await currentService();
  if (svc.loginNotice?.length) console.log(`\n  ${svc.loginNotice.join("\n  ")}`);
  let stopped = false;
  let entry;
  try {
    // A copy is swapped in only after the service has stopped (Windows locks a running service's files).
    entry = await serviceEntry({ beforeSwap: async () => { await stopService(); stopped = true; } });
  } catch (err) {
    console.log(`\n  Couldn't set up the background service (${err.message}).`);
    console.log("  Run `clearspec login` again, or `clearspec daemon` in a terminal to stay connected.\n");
    return;
  }
  let started;
  try {
    started = await serviceStep(svc, { node: process.execPath, entry, linger, alreadyStopped: stopped });
  } catch (err) {
    if (err.foreground) {
      console.log(`\n  ${err.message}\n`);
      return;
    }
    if (err.startFailed) {
      console.log(`\n  Couldn't start the service: ${err.message}`);
      started = "failed";
    } else {
      console.log(`\n  No background service on this computer (${err.message}).`);
      console.log("  Run `clearspec daemon` in a terminal to stay connected.\n");
      return;
    }
  }
  if (started !== "failed" && started !== "timeout" && await waitForConnection(CONNECT_WAIT_MS)) {
    console.log("\n  Connected. clearspec keeps this computer online in the background.\n");
    return;
  }
  console.log(`\n  Not connected yet. The log is at ${logFile()}`);
  console.log("  Check with: clearspec status\n");
}

/**
 * @returns {Promise<number>} exit code
 * `noBrowser` forces the link and code only. Otherwise the browser is opened when it can be (see shouldOpenBrowser).
 * `noService` signs in without installing or starting the background service (tests and e2e).
 * `linger` ("yes" | "no" | undefined) answers the Linux linger question (--yes, --no-linger); undefined asks, or uses the default.
 * CLEARSPEC_NO_OPEN=1 keeps the localhost path but skips the browser and prints the Allow page address (for tests).
 */
export async function login({ server, noBrowser, noService, linger } = {}) {
  server = server || process.env.CLEARSPEC_SERVER;
  if (!server) throw new Error("Pass --server <url of the clearspec web app>.");
  let base;
  try { base = origin(server); } catch { throw new Error(`Not a web address: ${server}`); }

  const existing = readDevice();
  if (existing) {
    if (existing.server === base) {
      console.log("\n  Already signed in.");
      if (!noService) await connectService(linger);
      return status();
    }
    console.log(`\n  This computer is signed in to ${existing.server}. Run clearspec logout first.\n`);
    return 1;
  }

  // Both paths use this key pair, and the same name, platform, fingerprint and version.
  const { privateKey, pub } = newKey();
  const name = os.hostname();
  const platform = `${process.platform}-${process.arch}`;
  const fp = fingerprint();
  const pkce = pkcePair();
  const state = crypto.randomBytes(32).toString("base64url");
  const linkAbort = new AbortController();
  let local = null;

  try {
    if (!noBrowser && shouldOpenBrowser()) {
      const exchange = async (code) => {
        const r = await postJson(`${base}/api/device/token`, { grant: "authorization_code", code, verifier: pkce.verifier });
        if (!r.ok) throw new Error(r.data.error ?? `HTTP ${r.status}`);
        return r.data;
      };
      local = await startCallbackListener({ state, exchange });
    }

    const start = await postJson(`${base}/api/device/code`, { pub, name, platform, fp, version: VERSION });
    if (start.status === 429) {
      const mins = Math.max(1, Math.ceil(Number(start.headers?.get("retry-after") ?? 3600) / 60));
      throw new Error(`Too many sign-in attempts from this network. Try again in about ${mins} minute${mins === 1 ? "" : "s"}.`);
    }
    if (!start.ok) throw new Error(start.data.error ?? `Sign-in couldn't start (HTTP ${start.status}).`);
    const { device_code, user_code, verification_uri, verification_uri_complete } = start.data;
    const interval = start.data.interval ?? 5;
    const expiresAt = Date.now() + (start.data.expires_in ?? 600) * 1000;

    if (local) {
      console.log(`\n  If the browser didn't open: open ${verification_uri} and enter ${user_code}.`);
      console.log(`  Or open this link: ${verification_uri_complete}`);
      console.log("  Click Allow in the browser where you are signed in to clearspec. Waiting…\n");
      const allowUrl = authorizeUrl({ server: base, port: local.port, state, challenge: pkce.challenge, pub, name, platform, fp, version: VERSION });
      if (process.env.CLEARSPEC_NO_OPEN) {
        console.log(`  Allow page: ${allowUrl}\n`);
      } else if (!(await openBrowser(allowUrl))) {
        local.cancel(); // no browser: the link and code are all there is
        local = null;
        console.log("  Couldn't open the browser. Use the code above.\n");
      }
    } else {
      console.log(`\n  Open ${verification_uri} and enter the code ${user_code}.`);
      console.log(`  Or open this link: ${verification_uri_complete}`);
      console.log("  Approve it in the browser where you are signed in to clearspec. Waiting…\n");
    }

    const linkDone = pollForApproval({ base, device_code, interval, expiresAt, signal: linkAbort.signal })
      .then((outcome) => ({ path: "link", outcome }), (error) => ({ path: "link", error }));
    const localDone = local ? local.done.then((outcome) => ({ path: "local", outcome })) : null;
    const winner = await Promise.race([linkDone, ...(localDone ? [localDone] : [])]);
    linkAbort.abort(); // the other path stops: polling ends, and the listener closes below
    local?.cancel();
    if (winner.error) throw winner.error;

    const { outcome } = winner;
    if (outcome.kind === "denied") { console.log("  Denied in the browser.\n"); return 1; }
    if (outcome.kind === "timeout") { console.log("  Timed out waiting for the browser. Run clearspec login again.\n"); return 1; }
    if (outcome.kind === "expired") { console.log("  The code expired. Run clearspec login again.\n"); return 1; }
    if (outcome.kind !== "connected") return 1; // "stopped" only happens after a win, so this is defensive

    // The key goes first: a device.json without its key would be a broken sign-in.
    const keyStoreKind = await saveKey({ server: base, deviceId: outcome.deviceId }, privateKey);
    const device = { server: base, uid: outcome.uid, deviceId: outcome.deviceId, login: outcome.login, name, alg: "ed25519", keyStore: keyStoreKind };
    writeDevice(device);
    try {
      await getAccess(device, privateKey); // proves the key works before we say so
    } catch (err) {
      await deleteDevice();
      throw new Error(`Sign-in didn't work: ${err.message}. Run clearspec login again.`);
    }
    console.log(`\n  Signed in as ${outcome.login}.`);
    if (noService) console.log("  Start clearspec with: clearspec daemon\n");
    else await connectService(linger);
    return 0;
  } finally {
    linkAbort.abort();
    local?.cancel();
  }
}

/**
 * `clearspec logout`: tells the server to remove this computer (a signed revoke, bounded to about 10 s), then deletes the
 * local key and device file whatever the outcome.
 * @returns {Promise<number>} exit code
 */
export async function logout() {
  // The service goes first: it would otherwise keep trying with the key this is about to delete.
  await stopService();
  try {
    await (await currentService()).uninstall();
  } catch (err) {
    console.log(`\n  Couldn't remove the background service: ${err.message}`);
  }
  const device = readDevice();
  let removed = true;
  if (device) {
    let privateKey = null;
    try { privateKey = await loadKey(device); } catch {} // no key: the server can't be asked, so only the local files go
    const outcome = privateKey
      ? await revokeOnServer(device, privateKey, AbortSignal.timeout(10_000))
      : "failed";
    removed = outcome === "revoked";
  }
  await deleteDevice();
  console.log(`\n  Signed out on this computer.${removed ? "" : " (couldn't reach the server; remove it in the web app too)"}\n`);
  return 0;
}

/**
 * The lines `clearspec status` prints. Ticket 09 adds service and connection lines here, after the key line.
 * `keyFile` is device.key's path, shown when the key is in a file.
 */
export function statusLines(device, keyFile = keyFilePath()) {
  if (!device) return ["clearspec: not signed in", "  Sign in with: clearspec login --server <url>"];
  const where = device.keyStore === "os" ? OS_STORE_NAME : `file ${keyFile} (no system keychain found)`;
  return [
    "clearspec: signed in",
    `  Server:      ${device.server}`,
    `  Login:       ${device.login}`,
    `  Computer:    ${device.name}`,
    `  Device ID:   ${device.deviceId}`,
    `  Key kept in: ${where}`,
  ];
}

const when = (iso) => (iso ? new Date(iso).toLocaleString() : "");

/**
 * The service lines of `clearspec status`: from the control channel when the service answers (state, since, connection,
 * version, open runs); otherwise "not running" with the OS-service state ("not installed", "stopped" or "broken").
 */
export async function serviceLines() {
  const r = await sendControl("status");
  const svc = await currentService();
  const state = svc.state();
  if (!r?.ok) {
    if (state === "broken") return ["  Service:     broken", `               ${BROKEN_NOTE}`];
    const label = state === "installed" ? "stopped" : state;
    return [`  Service:     not running (${label})`, ...(svc.note ? [`               ${svc.note}`] : [])];
  }
  const child = r.child ?? {};
  const lines = [
    `  Service:     ${child.state ?? "running"}${child.since ? `, since ${when(child.since)}` : ""}${child.restarts ? `, restarted ${child.restarts} time${child.restarts === 1 ? "" : "s"}` : ""}`,
    r.connection?.connected
      ? `  Connection:  connected${r.connection.since ? ` since ${when(r.connection.since)}` : ""}`
      : "  Connection:  not connected",
    `  Version:     ${r.version ?? "unknown"}`,
  ];
  const runs = r.runs ?? [];
  if (!runs.length) lines.push("  Open runs:   none");
  else {
    lines.push(`  Open runs:   ${runs.length}`);
    for (const run of runs) lines.push(`    ${run.runId}  ${run.projectDir ?? ""}  since ${when(run.startedAt)}`);
  }
  // A service that still runs after its Node was removed says so too (ticket 14).
  if (state === "broken") lines.splice(1, 0, `               ${BROKEN_NOTE}`);
  return lines;
}

/** `clearspec status`: whether this computer is signed in, where its key is kept, and what the service is doing. Exits 0. */
export async function status() {
  const lines = [...statusLines(readDevice()), ...(await serviceLines())];
  console.log(`\n${lines.join("\n")}\n`);
  return 0;
}
