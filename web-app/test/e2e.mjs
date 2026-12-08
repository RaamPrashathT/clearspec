// End to end: Worker + Durable Objects + the helper + the mock ACP agent. No GitHub, no real agent, no tokens.
// Needs `npm run dev` running (MODE=dev in .dev.vars) and `npm install` done in ../cli-app.
//   node test/e2e.mjs [http://127.0.0.1:8787]
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { getAccess, loadKey } from "../../cli-app/src/device.mjs";
import { sendControl } from "../../cli-app/src/control.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const server = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const cliBin = path.join(here, "..", "..", "cli-app", "bin", "clearspec.mjs");
const mockAgent = path.join(here, "..", "..", "cli-app", "test", "mock-acp-agent.mjs");

// End a daemon and the agents it started (on Windows kill() would leave them running).
const killTree = (p) => { if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }); else p.kill(); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, what, ms = 30_000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { const v = await fn(); if (v) return v; await sleep(300); }
  throw new Error(`timed out waiting for ${what}`);
}

// 1. Sign in with the dev login (localhost only).
const login = await fetch(`${server}/auth/dev-login`, { redirect: "manual" });
const sid = /sid=([^;]+)/.exec(login.headers.get("set-cookie") ?? "")?.[1];
assert.ok(sid, "dev login failed; is MODE=dev set in .dev.vars?");
const cookie = `sid=${sid}`;
const api = async (p, body) => {
  const res = await fetch(server + p, { method: body === undefined ? "GET" : "POST", headers: { cookie, origin: server, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p}: ${data.error ?? res.status}`);
  return data;
};
assert.equal((await api("/api/me")).login, "dev");
// Earlier runs may have left a sign-in lock or challenge counts on the dev user: start clean.
await api("/api/dev/reset-limits", {});

// 2. Sign a computer in with the real helper: `clearspec login` prints a link and code, the browser approves it.
const home = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-proj-"));
// CLEARSPEC_LOG_STDOUT: the supervisor echoes the service log to stdout (the helper's stdout is a pipe here, not a terminal).
const helperEnv = { ...process.env, CLEARSPEC_KEYSTORE: "file", CLEARSPEC_HOME: home, USERPROFILE: home, HOME: home, CLEARSPEC_LOG_STDOUT: "1" };
// The HTML of the last Allow page shown by signInComputer() (POST /link with the code).
let lastAllowPage = "";
// Signs one CLI home in through /link (the browser approves the code). Returns its device.json.
// `testFp` sets CLEARSPEC_TEST_FP (test only, see cli-app/src/device.mjs): every e2e computer on this machine would
// otherwise share one fingerprint and so one device id, so each computer that must be different gets its own value.
async function signInComputer(homeDir, first, testFp) {
  // File key store: temp homes are deleted afterwards, and keys in the real keychain would be left behind.
  const env = { ...process.env, CLEARSPEC_KEYSTORE: "file", CLEARSPEC_HOME: homeDir, USERPROFILE: homeDir, HOME: homeDir, ...(testFp ? { CLEARSPEC_TEST_FP: testFp } : {}) };
  const signIn = spawn(process.execPath, [cliBin, "login", "--no-browser", "--no-service", "--server", server], { env, stdio: ["ignore", "pipe", "pipe"] });
  let signInLog = "";
  signIn.stdout.on("data", (d) => (signInLog += d));
  signIn.stderr.on("data", (d) => (signInLog += d));
  const userCode = await until(() => /[A-Z0-9]{4}-[A-Z0-9]{4}/.exec(signInLog)?.[0], "the sign-in code");
  const linkPage = await (await fetch(`${server}/link?code=${userCode}`, { headers: { cookie } })).text();
  const csrf = /name="csrf" value="([^"]+)"/.exec(linkPage)?.[1];
  assert.ok(csrf, "the /link page has no csrf field");
  if (first) assert.equal((await fetch(`${server}/link/decide`, { method: "POST", headers: { cookie }, body: new URLSearchParams({ code: userCode, decision: "allow", csrf }) })).status, 403, "approve without Origin must be refused");
  // Entering the code shows the Allow page ("Allow this computer?" or "Reconnect <name>?").
  lastAllowPage = await (await fetch(`${server}/link`, { method: "POST", headers: { cookie, origin: server }, body: new URLSearchParams({ code: userCode, csrf }) })).text();
  assert.ok((await fetch(`${server}/link/decide`, { method: "POST", headers: { cookie, origin: server }, body: new URLSearchParams({ code: userCode, decision: "allow", csrf }) })).ok);
  const exit = await new Promise((r) => signIn.on("exit", r));
  assert.equal(exit, 0, `clearspec login failed:\n${signInLog}`);
  return JSON.parse(fs.readFileSync(path.join(homeDir, "device.json"), "utf8"));
}
// 2. Sign a computer in with the real helper: `clearspec login` prints a link and code, the browser approves it.
const device = await signInComputer(home, true, "e2e-main");
assert.equal(device.login, "dev");

// 2b. The device socket takes only a bearer token.
const refused = await new Promise((resolve) => {
  const w = new WebSocket(`${server.replace(/^http/, "ws")}/ws/device`);
  w.on("unexpected-response", (_req, res) => resolve(res.statusCode));
  w.on("open", () => { w.close(); resolve("open"); });
  w.on("error", () => resolve("error"));
});
assert.equal(refused, 401, "the device socket opened without a token");

// 2c. Rate limits (spec: "Rate limits (Worker)"). The dev server doesn't IP-limit plain CLI sign-ins from 127.0.0.1, so the
// IP check sends its own test address; the lock check uses the browser's /link form.
const codeBody = JSON.stringify({ pub: Buffer.alloc(32, 7).toString("base64url"), name: "e2e-rate", platform: "linux-x64", fp: Buffer.alloc(32, 9).toString("base64url"), version: "0" });
const codeRequest = async (testIp) => {
  const res = await fetch(`${server}/api/device/code`, {
    method: "POST", headers: { "content-type": "application/json", ...(testIp ? { "x-clearspec-test-ip": testIp } : {}) }, body: codeBody,
  });
  const text = await res.text();
  return { status: res.status, headers: res.headers, data: text ? JSON.parse(text) : {} };
};
const ipTest = `e2e-${crypto.randomUUID()}`;
for (let i = 1; i <= 10; i++) assert.equal((await codeRequest(ipTest)).status, 200, `code request ${i} of 10 from one address`);
const codeLimited = await codeRequest(ipTest);
assert.equal(codeLimited.status, 429, "the 11th code request from one address was not limited");
assert.equal(codeLimited.data.error, "slow_down");
assert.ok(Number(codeLimited.headers.get("retry-after")) > 0, "the code limit has no retry-after");
assert.equal((await codeRequest(null)).status, 200, "a plain CLI sign-in on localhost was IP-limited");

// Five wrong codes lock code entry for 15 minutes; the sixth attempt is refused even with a correct, fresh code.
const linkCsrf = /name="csrf" value="([^"]+)"/.exec(await (await fetch(`${server}/link`, { headers: { cookie } })).text())?.[1];
assert.ok(linkCsrf, "the /link page has no csrf field");
const typeCode = (code) => fetch(`${server}/link`, { method: "POST", headers: { cookie, origin: server }, body: new URLSearchParams({ code, csrf: linkCsrf }) });
for (let i = 1; i <= 5; i++) {
  const wrong = await typeCode("2222-2222");
  await wrong.text();
  assert.equal(wrong.status, 400, `wrong code ${i} was not refused`);
}
const freshCode = (await codeRequest(null)).data.user_code;
const locked = await typeCode(freshCode);
const lockedHtml = await locked.text();
assert.equal(locked.status, 429, "a correct code got in after five wrong ones");
assert.match(lockedHtml, /Too many wrong codes\. Try again in \d+ minutes?\./, "no lockout message");
assert.ok(Number(locked.headers.get("retry-after")) > 0, "the lockout has no retry-after");
// The dev reset clears the lock, and the same code now works. This keeps the dev account usable for later steps.
await api("/api/dev/reset-limits", {});
const unlocked = await typeCode(freshCode);
assert.equal(unlocked.status, 200, "the lock was not cleared by the dev reset");
assert.match(await unlocked.text(), /Allow this computer\?|Reconnect/);

const helper = spawn(process.execPath, [cliBin, "daemon", "--project", project], { env: helperEnv, stdio: ["ignore", "pipe", "pipe"] });
let helperLog = "";
helper.stdout.on("data", (d) => (helperLog += d));
helper.stderr.on("data", (d) => (helperLog += d));

let device2 = null; // a second computer of the same user, for the cross-device check; removed at the end
let home2 = null;
let device3 = null; // computers removed in step 8 (the web app's Remove, and clearspec logout); removed again at the end if still here
let home3 = null, project3 = null, daemon3 = null;
let device4 = null, home4 = null;
let device5 = null, home5 = null, env5Id = null; // step 8c: a removed computer signed in again; deleted for good at the end
let deviceH = null, homeH = null; // step 7b: the computer for the challenge limit; removed at the end

// A run's state and event log, read the way the browser reads it: the run's socket sends a hello first.
const readRun = (id) => new Promise((resolve, reject) => {
  const w = new WebSocket(`${server.replace(/^http/, "ws")}/ws?session=${id}`, { headers: { cookie } });
  const t = setTimeout(() => { w.terminate(); reject(new Error("no hello from the run")); }, 10_000);
  w.on("message", (raw) => {
    const m = JSON.parse(raw.toString());
    if (m.type === "hello") { clearTimeout(t); w.close(); resolve({ session: m.session, events: m.events }); }
  });
  w.on("error", (err) => { clearTimeout(t); reject(err); });
});
try {
  const computer = await until(async () => (await api("/api/connectors")).find((c) => c.online), "the helper to come online");

  // 3. The helper reports the agents installed on that computer; the four we ship must all be listed.
  const cfg = await api(`/api/connectors/${computer.id}/config`, {});
  const ids = cfg.agents.map((a) => a.id);
  for (const id of ["claude", "codex", "copilot", "cursor"]) assert.ok(ids.includes(id), `helper does not list ${id}`);
  console.log("installed here:", cfg.agents.filter((a) => a.installed).map((a) => a.id).join(", ") || "(none)");

  // 3b. The web app's view of the main helper: connected, so its state is online and no folder is missing.
  const listed = (await api("/api/connectors")).find((c) => c.id === computer.id);
  assert.equal(listed?.state, "online", `the main computer's state is ${listed?.state}`);
  assert.deepEqual(listed?.missingFolders, [], "a computer with its folders reports missing ones");

  // 3c. An environment whose folder doesn't exist on that computer: the computer reports it missing, shortly after.
  // The environment is deleted again straight after, and the folder stops being reported.
  const missingDir = path.join(project, "folder-that-does-not-exist");
  const envMissing = await api("/api/environments", { name: "E2E missing folder", agentId: "custom", targets: { [computer.id]: missingDir } });
  const reports = (id) => async () => ((await api("/api/connectors")).find((c) => c.id === computer.id)?.missingFolders ?? []).includes(id);
  try {
    await until(reports(missingDir), "the computer to report the missing folder", 10_000);
  } finally {
    await api(`/api/environments/${envMissing.id}/delete`, {});
  }
  assert.equal(await reports(missingDir)(), false, "a deleted environment's folder is still reported missing");

  // 4. Start a run on the mock ACP agent through the hosted path.
  const run = await api("/api/sessions", {
    connectorId: computer.id, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`,
    idea: "a tiny reminder app", projectDir: project,
  });
  assert.ok(run.id);

  // 4a. Runner connections (the CLI's relay): the device access token in the Authorization header only, and only from
  // the run's own device. A second computer of the same user (signed in below) is refused.
  const runnerConnect = (urlPath, headers) => new Promise((resolve) => {
    const w = new WebSocket(`${server.replace(/^http/, "ws")}${urlPath}`, { headers });
    w.on("unexpected-response", (_req, res) => { res.resume(); w.terminate(); resolve(res.statusCode); });
    w.on("open", () => { w.close(); resolve("open"); });
    w.on("error", () => resolve("error"));
  });
  // The computer's private key, as its device.json names the store (loadKey takes the device; the key may be in the OS keychain).
  const keyOf = async (dir) => {
    const saved = process.env.CLEARSPEC_HOME;
    process.env.CLEARSPEC_HOME = dir;
    try { return await loadKey(JSON.parse(fs.readFileSync(path.join(dir, "device.json"), "utf8"))); }
    finally { if (saved === undefined) delete process.env.CLEARSPEC_HOME; else process.env.CLEARSPEC_HOME = saved; }
  };
  const runSocket = `/ws/runner/${run.id}`;
  const attachment = `/runner/${run.id}/attachment/spec.md`;
  const ownAccess = (await getAccess(device, await keyOf(home))).access;
  assert.equal(await runnerConnect(runSocket, {}), 401, "the runner socket opened without a token");
  assert.equal(await runnerConnect(`${runSocket}?token=${encodeURIComponent(ownAccess)}`, {}), 401, "a token in the URL opened the runner socket");
  assert.equal((await fetch(server + attachment)).status, 401, "the attachment route answered without a token");
  home2 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home2-"));
  device2 = await signInComputer(home2, false, "e2e-second"); // a different fingerprint, so a different computer
  const otherAccess = (await getAccess(device2, await keyOf(home2))).access;
  assert.equal(await runnerConnect(runSocket, { Authorization: `Bearer ${otherAccess}` }), 403, "another computer of the same user was let into the run");
  assert.equal((await fetch(server + attachment, { headers: { Authorization: `Bearer ${otherAccess}` } })).status, 403, "another computer fetched an attachment");

  // 4b. Keepalive: the run answers a browser's text "ping" with "pong" (the UI treats silence as a dead connection).
  await new Promise((resolve, reject) => {
    const w = new WebSocket(`${server.replace(/^http/, "ws")}/ws?session=${run.id}`, { headers: { cookie } });
    const timer = setTimeout(() => reject(new Error("the run never answered a ping")), 5000);
    w.on("open", () => w.send("ping"));
    w.on("message", (raw) => { if (raw.toString() === "pong") { clearTimeout(timer); w.close(); resolve(); } });
    w.on("error", reject);
  });

  // 5. Watch it like the browser does; answer the question, confirm, wait for the spec.
  const events = [];
  let answered = false, confirmed = false;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("run timed out; events: " + events.map((e) => e.type).join(","))), 60_000);
    const ws = new WebSocket(`${server.replace(/^http/, "ws")}/ws?session=${run.id}`, { headers: { cookie } });
    ws.on("message", async (raw) => {
      const m = JSON.parse(raw.toString());
      for (const e of m.type === "hello" ? m.events : [m]) {
        events.push(e);
        if (e.type === "approval") await api(`/api/sessions/${run.id}/answer`, { id: e.id, value: e.options?.[0]?.id ?? e.options?.[0]?.optionId });
        if (e.type === "question" && !answered) {
          answered = true;
          await api(`/api/sessions/${run.id}/answer`, { id: e.id, value: Object.fromEntries(e.questions.map((q) => [q.question, q.options?.[0]?.label ?? "Keep it simple"])) });
        }
        if (e.type === "status" && e.state === "idle" && answered && !confirmed) { confirmed = true; await api(`/api/sessions/${run.id}/message`, { text: "yes" }); }
        else if (e.type === "status" && e.state === "idle" && confirmed) setTimeout(() => { clearTimeout(timer); ws.close(); resolve(); }, 2500);
        if (e.type === "status" && e.state === "error") { clearTimeout(timer); reject(new Error("run errored: " + e.detail)); }
      }
    });
    ws.on("error", reject);
  });

  assert.ok(events.some((e) => e.type === "question"), "no question reached the browser");
  const out = events.filter((e) => e.type === "outputs").pop();
  assert.ok(out?.spec?.path, "no spec reported");

  // 6. The spec files were uploaded to the run's Durable Object and are served back.
  const spec = await fetch(`${server}/files/${run.id}/${out.spec.path}`, { headers: { cookie } });
  assert.equal(spec.status, 200);
  assert.ok((await spec.text()).length > 0, "spec file is empty");
  const list = await api("/api/sessions");
  assert.ok(list.some((r) => r.id === run.id), "run is missing from the runs list");

  // 6b. Attachments: a text file is accepted, a .exe is refused, and uploads are not served through /files.
  const upload = (name, text) => {
    const form = new FormData();
    form.append("files", new Blob([text]), name);
    return fetch(`${server}/api/sessions/${run.id}/attach`, { method: "POST", headers: { cookie, origin: server }, body: form });
  };
  const ok = await upload("notes v2.txt", "attached notes");
  const okText = await ok.text();
  assert.equal(ok.status, 200, okText);
  assert.deepEqual(JSON.parse(okText).files, [{ name: "notes-v2.txt", size: 14 }]);
  assert.equal((await upload("evil.exe", "x")).status, 400);
  assert.equal((await fetch(`${server}/files/${run.id}/.attachments-in/notes-v2.txt`, { headers: { cookie } })).status, 404);

  // 6c. Workspace: environments, the chat index, capability cache and an agent switch in the same chat.
  const env = await api("/api/environments", { name: "E2E", agentId: "custom", targets: { [computer.id]: project } });
  assert.ok(env.id, "environment not created");
  assert.ok((await api("/api/environments")).some((e) => e.id === env.id), "environment missing from list");
  const chats = await api("/api/chats?q=tiny");
  const chat = chats.items.find((c) => c.runIds.includes(run.id));
  assert.ok(chat, "run is missing from the chat index");
  // A finished chat is unread until it is opened.
  assert.equal(chat.unread, true, `a finished chat (${chat.status}) should be unread`);
  await api(`/api/chats/${chat.id}`);
  assert.equal((await api("/api/chats?q=tiny")).items.find((c) => c.id === chat.id).unread, false, "opening a chat did not mark it read");
  assert.equal((await api(`/api/chats/${chat.id}`, { envId: env.id, title: "Tiny reminder" })).title, "Tiny reminder");
  // Pins and icons: stored on the chat and the environment, filterable, and archiving unpins.
  const pinned = await api(`/api/chats/${chat.id}`, { pinned: true, icon: "rocket" });
  assert.deepEqual([pinned.pinned, pinned.icon], [true, "rocket"]);
  assert.ok((await api("/api/chats?pinned=1&limit=200")).items.some((c) => c.id === chat.id), "pinned chat missing from pinned list");
  assert.ok(!(await api("/api/chats?pinned=0&limit=200")).items.some((c) => c.id === chat.id), "pinned chat also in the unpinned list");
  assert.equal((await api(`/api/chats/${chat.id}`, { icon: "<script>" })).icon, "", "a bad icon name was stored");
  assert.equal((await api(`/api/chats/${chat.id}`, { archived: true })).pinned, false, "archiving did not unpin");
  assert.equal((await api(`/api/chats/${chat.id}`, { archived: false })).archived, false);
  assert.equal((await api(`/api/environments/${env.id}`, { icon: "flask" })).icon, "flask");
  const caps = await api(`/api/devices/${computer.id}/capabilities`);
  assert.ok(Array.isArray(caps.agents), "capabilities missing");
  const next = await api("/api/sessions", { connectorId: computer.id, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`, idea: "", projectDir: project, chatId: chat.id, seedFromRunId: run.id });
  const detail = await api(`/api/chats/${chat.id}`);
  assert.deepEqual(detail.chat.runIds, [run.id, next.id], "switched run did not join the chat");
  const firstEvents = await new Promise((resolve, reject) => {
    const w = new WebSocket(`${server.replace(/^http/, "ws")}/ws?session=${next.id}`, { headers: { cookie } });
    const t = setTimeout(() => reject(new Error("no hello from the switched run")), 10_000);
    w.on("message", (raw) => { const m = JSON.parse(raw.toString()); if (m.type === "hello") { clearTimeout(t); w.close(); resolve(m.events); } });
    w.on("error", reject);
  });
  assert.ok(firstEvents.some((e) => e.type === "divider"), "no divider in the switched run");
  await api(`/api/sessions/${next.id}/stop`, {});
  assert.ok(!(await api("/api/chats?limit=200")).items.some((c) => c.id === next.id), "the switched run also got a chat of its own");
  // Leave the dev account as it was.
  await api(`/api/chats/${chat.id}/delete`, {});
  await api(`/api/environments/${env.id}/delete`, {});
  assert.ok(!(await api("/api/chats?q=tiny")).items.some((c) => c.id === chat.id), "deleted chat still listed");

  // 7. Other users' data stays private: no cookie, no access.
  // Dev mode signs everyone in as the dev user, so this only holds where sign-in is enforced (MODE=prod).
  if ((await fetch(`${server}/api/me`)).status === 401) {
    for (const path of ["/api/connectors", "/api/chats", "/api/environments", `/files/${run.id}/${out.spec.path}`]) assert.equal((await fetch(server + path)).status, 401, path);
  }

  const challengeStatus = async (deviceId) => (await fetch(`${server}/api/device/challenge`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ uid: device.uid, deviceId }),
  })).status;

  // 7b. Challenges: 60 per computer per IP per hour. A computer of its own, with no daemon, so only these calls count.
  homeH = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-homeH-"));
  deviceH = await signInComputer(homeH, false, "e2e-challenges");
  await api("/api/dev/reset-limits", {}); // sign-in itself proved the key with one challenge; count from zero here
  const challenge = (deviceId) => fetch(`${server}/api/device/challenge`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ uid: device.uid, deviceId }),
  });
  for (let i = 1; i <= 60; i++) assert.equal((await challenge(deviceH.deviceId)).status, 200, `challenge ${i} of 60 was refused`);
  const challengeOver = await challenge(deviceH.deviceId);
  assert.equal(challengeOver.status, 429, "the 61st challenge for one computer was not limited");
  assert.equal((await challengeOver.json()).error, "slow_down");
  await api("/api/dev/reset-limits", {});
  assert.equal(await challengeStatus(deviceH.deviceId), 200, "the dev reset did not clear the challenge limit");

  // 8. Removing a computer. A live run on it, and its connection, end at once; the daemon exits with code 3.
  home3 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home3-"));
  project3 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-proj3-"));
  device3 = await signInComputer(home3, false, "e2e-removed");
  const env3 = { ...process.env, CLEARSPEC_HOME: home3, USERPROFILE: home3, HOME: home3, CLEARSPEC_LOG_STDOUT: "1" };
  daemon3 = spawn(process.execPath, [cliBin, "daemon", "--project", project3], { env: env3, stdio: ["ignore", "pipe", "pipe"] });
  let daemon3Log = "";
  daemon3.stdout.on("data", (d) => (daemon3Log += d));
  daemon3.stderr.on("data", (d) => (daemon3Log += d));
  const daemon3Exit = new Promise((r) => daemon3.on("exit", (code) => r(code)));
  await until(async () => (await api("/api/connectors")).some((c) => c.id === device3.deviceId && c.online), "the third computer to come online");
  const run3 = await api("/api/sessions", {
    connectorId: device3.deviceId, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`,
    idea: "a run to remove", projectDir: project3,
  });
  await until(async () => ["starting", "running", "waiting"].includes((await readRun(run3.id)).session?.state), "the third run to be live");
  const oldAccess = (await getAccess(device3, await keyOf(home3))).access; // a token issued before the removal
  await api(`/api/devices/${device3.deviceId}/remove`, {});

  const exit3 = await Promise.race([daemon3Exit, sleep(20_000).then(() => "timeout")]);
  // The supervisor stops with 0 when the service exits with 3 (removed): it is not restarted, and says so last.
  assert.equal(exit3, 0, `the removed computer's supervisor should exit with code 0, got ${exit3}:\n${daemon3Log}`);
  assert.match(daemon3Log.trimEnd().split("\n").at(-1), /no longer valid\. Run clearspec login again\./, "the removed message is not the last line");
  assert.equal(fs.existsSync(path.join(home3, "device.json")), false, "device.json survived the removal");
  assert.equal(fs.existsSync(path.join(home3, "device.key")), false, "device.key survived the removal");
  const after = await readRun(run3.id);
  assert.equal(after.session.state, "stopped", `the run should be stopped, is ${after.session.state}`);
  assert.ok(after.events.some((e) => e.type === "status" && e.state === "stopped" && e.detail === "Computer removed"), "no 'Computer removed' status in the run");
  await api(`/api/chats/${run3.id}/delete`, {}); // the chat's id is its first run's id; leave the dev account as it was
  assert.equal(await runnerConnect("/ws/device", { Authorization: `Bearer ${oldAccess}` }), 401, "an access token from before the removal was accepted");
  assert.equal(await challengeStatus(device3.deviceId), 404, "a new challenge for a removed computer was answered");
  assert.ok(!(await api("/api/connectors")).some((c) => c.id === device3.deviceId), "removed computer still listed");

  // 8b. `clearspec logout` on a signed-in computer removes it on the server too.
  home4 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home4-"));
  device4 = await signInComputer(home4, false, "e2e-logout");
  const logoutRun = await new Promise((resolve) => {
    const env4 = { ...process.env, CLEARSPEC_HOME: home4, USERPROFILE: home4, HOME: home4 };
    const child = spawn(process.execPath, [cliBin, "logout"], { env: env4, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("exit", (code) => resolve({ code, out }));
  });
  assert.equal(logoutRun.code, 0, logoutRun.out);
  assert.match(logoutRun.out, /Signed out on this computer\./);
  assert.doesNotMatch(logoutRun.out, /couldn't reach the server/, "logout could not reach the server");
  assert.equal(fs.existsSync(path.join(home4, "device.json")), false, "device.json survived logout");
  assert.ok(!(await api("/api/connectors")).some((c) => c.id === device4.deviceId), "logged-out computer still listed");
  assert.equal(await challengeStatus(device4.deviceId), 404, "a challenge for a logged-out computer was answered");

  // 8c. Re-adding a known computer: the computer is removed, its local state is deleted, and it signs in again from the same
  // home (same machine and OS user, so the same fingerprint). It gets its old device id back, its environment's folder for
  // that id is still there, it is listed again, and its Allow page said "Reconnect". Then it is removed and deleted for good.
  home5 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home5-"));
  const folder5 = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-folder5-"));
  device5 = await signInComputer(home5, false, "e2e-reenter");
  const env5 = await api("/api/environments", { name: "E2E re-add", agentId: "custom", targets: { [device5.deviceId]: folder5 } });
  env5Id = env5.id;
  await api(`/api/devices/${device5.deviceId}/remove`, {});
  assert.ok((await api("/api/devices/removed")).some((d) => d.id === device5.deviceId), "the removed computer is not in the removed list");
  fs.rmSync(path.join(home5, "device.json"), { force: true });
  fs.rmSync(path.join(home5, "device.key"), { force: true });
  const again = await signInComputer(home5, false, "e2e-reenter");
  assert.equal(again.deviceId, device5.deviceId, "signing in again made a new device instead of reusing the old id");
  assert.match(lastAllowPage, /Reconnect/, "the Allow page for a known computer does not say Reconnect");
  assert.match(lastAllowPage, /Removed \d+ (minute|hour|day)s? ago/, "the Allow page for a removed computer does not say when it was removed");
  const envAfter = (await api("/api/environments")).find((e) => e.id === env5Id);
  assert.equal(envAfter?.targets?.[device5.deviceId], folder5, "the environment lost its folder for the re-added computer");
  assert.ok((await api("/api/connectors")).some((c) => c.id === device5.deviceId), "the re-added computer is not listed");
  assert.ok(!(await api("/api/devices/removed")).some((d) => d.id === device5.deviceId), "the re-added computer is still in the removed list");

  // Delete permanently: only for a removed computer. An active one answers 409.
  await api(`/api/devices/${device5.deviceId}/remove`, {});
  const deleteStatus = async (id) => (await fetch(`${server}/api/devices/${id}/delete`, { method: "POST", headers: { cookie, origin: server } })).status;
  assert.equal(await deleteStatus(device.deviceId), 409, "an active computer was deleted");
  assert.equal(await deleteStatus(device5.deviceId), 200, "a removed computer was not deleted");
  assert.ok(!(await api("/api/devices/removed")).some((d) => d.id === device5.deviceId), "a deleted computer is still in the removed list");
  await api(`/api/environments/${env5Id}/delete`, {});
  env5Id = null;

  // 9. A run that was live when the service restarted is reported as stopped ("Stopped: the computer restarted"), and
  // Continue starts a seeded run in the same chat. The test kills the service's child mid-run; the supervisor restarts it.
  const waitForQuestion = (id) => new Promise((resolve, reject) => {
    const t = setTimeout(() => { ws.close(); reject(new Error("the run never asked a question")); }, 60_000);
    const ws = new WebSocket(`${server.replace(/^http/, "ws")}/ws?session=${id}`, { headers: { cookie } });
    ws.on("message", async (raw) => {
      const m = JSON.parse(raw.toString());
      for (const e of m.type === "hello" ? m.events : [m]) {
        if (e.type === "approval") await api(`/api/sessions/${id}/answer`, { id: e.id, value: e.options?.[0]?.id ?? e.options?.[0]?.optionId });
        if (e.type === "question") { clearTimeout(t); ws.close(); resolve(); return; }
      }
    });
    ws.on("error", (err) => { clearTimeout(t); reject(err); });
  });
  const killChild = (pid) => {
    if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
    else process.kill(-pid, "SIGKILL"); // the child is detached: its own process group
  };
  const status9 = () => sendControl("status", { home });

  const run9 = await api("/api/sessions", {
    connectorId: device.deviceId, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`,
    idea: "a run that the restart interrupts", projectDir: project,
  });
  await waitForQuestion(run9.id);
  await until(async () => (await readRun(run9.id)).session?.state === "waiting", "the restart run to wait for an answer");

  const before9 = await status9();
  assert.ok(before9?.ok && before9.child?.pid, "the supervisor reports no running service");
  killChild(before9.child.pid);
  await until(async () => { const s = await status9(); return s?.child?.pid && s.child.pid !== before9.child.pid; }, "the supervisor to restart the service", 15_000);

  const stopped9 = await until(async () => {
    const r = await readRun(run9.id);
    return r.session?.state === "stopped" && r.events.some((e) => e.type === "status" && e.state === "stopped" && e.detail === "Stopped: the computer restarted") ? r : null;
  }, "the interrupted run to be marked stopped", 30_000);
  assert.equal(stopped9.session.state, "stopped");

  const chat9 = (await api("/api/chats?limit=200")).items.find((c) => c.runIds.includes(run9.id));
  assert.ok(chat9, "the interrupted run is missing from the chat index");
  const detail9 = await api(`/api/chats/${chat9.id}`);
  assert.equal(detail9.runs.at(-1).state, "stopped", "the chat's latest run is not stopped");

  // Continue, as the UI does: a new run seeded from the stopped run, in the same chat.
  const next9 = await api("/api/sessions", {
    chatId: chat9.id, seedFromRunId: run9.id, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`,
    connectorId: device.deviceId, projectDir: project, idea: "",
  });
  assert.deepEqual((await api(`/api/chats/${chat9.id}`)).chat.runIds, [run9.id, next9.id], "Continue did not join the chat");
  const first9 = await readRun(next9.id);
  assert.ok(first9.events.some((e) => e.type === "divider" && /^Continued with/.test(e.label)), "the continued run has no seed divider");
  await until(async () => ["waiting", "running"].includes((await readRun(next9.id)).session?.state), "the continued run to go live", 30_000);
  await api(`/api/sessions/${next9.id}/stop`, {});
  await until(async () => (await readRun(next9.id)).session?.state === "stopped", "the continued run to stop", 30_000);

  // Leave the dev account as it was.
  await api(`/api/chats/${chat9.id}/delete`, {});
  assert.ok(!(await api("/api/chats?limit=200")).items.some((c) => c.id === chat9.id), "deleted chat still listed");

  console.log("e2e: ok (sign-in, device login, helper, agent list, ACP run, questions, files, auth, workspace, removal, logout and restart)");
} catch (err) {
  console.error("e2e failed:", err.message, "\n--- helper log ---\n" + helperLog);
  process.exitCode = 1;
} finally {
  killTree(helper);
  if (daemon3 && daemon3.exitCode === null) killTree(daemon3);
  // Remove every test computer, then delete it for good so no test device is left in the removed list
  // (removing one that is already gone is harmless).
  for (const d of [device, device2, device3, device4, device5, deviceH]) {
    if (d) { try { await api(`/api/devices/${d.deviceId}/remove`, {}); await api(`/api/devices/${d.deviceId}/delete`, {}); } catch { /* already gone */ } }
  }
  if (env5Id) { try { await api(`/api/environments/${env5Id}/delete`, {}); } catch { /* already gone */ } }
  // Leave the dev account without a lock or challenge counts, whatever step failed.
  try { await api("/api/dev/reset-limits", {}); } catch { /* the server is gone */ }
  await sleep(500);
  for (const d of [home, project, home2, home3, project3, home4, home5, homeH]) { if (d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* still in use on Windows */ } } }
  process.exit(process.exitCode ?? 0);
}
