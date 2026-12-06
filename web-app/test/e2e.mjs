// End to end: Worker + Durable Objects + the helper + the mock ACP agent. No GitHub, no real agent, no tokens.
// Needs `npm run dev` running (MODE=dev in .dev.vars) and `npm install` done in ../cli-app.
//   node test/e2e.mjs [http://127.0.0.1:8787]
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const here = path.dirname(fileURLToPath(import.meta.url));
const server = (process.argv[2] ?? "http://127.0.0.1:8787").replace(/\/$/, "");
const cliBin = path.join(here, "..", "..", "cli-app", "bin", "clearspec.mjs");
const mockAgent = path.join(here, "..", "..", "cli-app", "test", "mock-acp-agent.mjs");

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
  const res = await fetch(server + p, { method: body === undefined ? "GET" : "POST", headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${p}: ${data.error ?? res.status}`);
  return data;
};
assert.equal((await api("/api/me")).login, "dev");

// 2. Pair a computer with the real helper (isolated home folder so it can't touch your own pairing).
const pair = await api("/api/connectors/pair", {});
assert.match(pair.command, /(npx -y clearspec@[\d.]+|node ".+clearspec\.mjs") connect [A-Z0-9]{4}-[A-Z0-9]{4} --server /);
const home = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-home-"));
const project = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-e2e-proj-"));
const helper = spawn(process.execPath, [cliBin, "connect", pair.code, "--server", server, "--project", project], {
  env: { ...process.env, USERPROFILE: home, HOME: home }, stdio: ["ignore", "pipe", "pipe"],
});
let helperLog = "";
helper.stdout.on("data", (d) => (helperLog += d));
helper.stderr.on("data", (d) => (helperLog += d));

try {
  const computer = await until(async () => (await api("/api/connectors")).find((c) => c.online), "the helper to come online");

  // 3. The helper reports the agents installed on that computer; the four we ship must all be listed.
  const cfg = await api(`/api/connectors/${computer.id}/config`, {});
  const ids = cfg.agents.map((a) => a.id);
  for (const id of ["claude", "codex", "copilot", "cursor"]) assert.ok(ids.includes(id), `helper does not list ${id}`);
  console.log("installed here:", cfg.agents.filter((a) => a.installed).map((a) => a.id).join(", ") || "(none)");

  // 4. Start a run on the mock ACP agent through the hosted path.
  const run = await api("/api/sessions", {
    connectorId: computer.id, agentId: "custom", customCommand: `node ${JSON.stringify(mockAgent)}`,
    idea: "a tiny reminder app", projectDir: project,
  });
  assert.ok(run.id);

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
    return fetch(`${server}/api/sessions/${run.id}/attach`, { method: "POST", headers: { cookie }, body: form });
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

  console.log("e2e: ok (sign-in, pairing, helper, agent list, ACP run, questions, files, auth, workspace)");
} catch (err) {
  console.error("e2e failed:", err.message, "\n--- helper log ---\n" + helperLog);
  process.exitCode = 1;
} finally {
  helper.kill();
  await sleep(500);
  for (const d of [home, project]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* still in use on Windows */ } }
  process.exit(process.exitCode ?? 0);
}
