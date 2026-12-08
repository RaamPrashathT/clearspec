// Smoke test: engine + ACP adapter + ask_user bridge, against the mock ACP agent (no tokens, no real CLI).
// Run: npm test
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";
import { startServer, resolveSkillDir } from "../src/server.mjs";
import { listAgents } from "../src/agents.mjs";
import { Session } from "../src/session.mjs";
import { formatAnswers, extractQuestions } from "../src/prompt.mjs";
import { installSkills } from "../src/install-skills.mjs";
import { isReadOnlyCommand } from "../src/adapters/claude-sdk.mjs";
import { isSkillScriptCommand } from "../src/script-approval.mjs";
import crypto from "node:crypto";
import { newKey, saveKey, loadKey, sign, fingerprint, readDevice, writeDevice, deleteDevice, keyFilePath, signedMessage, reauthAnswer } from "../src/device.mjs";
import { fakeStore, resetKeyStoreProbe } from "../src/keystore.mjs";
import { statusLines, serviceStep } from "../src/login.mjs";
import { pkcePair, authorizeUrl, shouldOpenBrowser, startCallbackListener } from "../src/login.mjs";
import { taskXml, launcherVbs, parseLauncher, taskName, launcherName, utf16Bom, createService as createWindowsService } from "../src/os-service/windows.mjs";
import { currentService, installKind, copyServiceApp, serviceEntry, BROKEN_NOTE } from "../src/os-service.mjs";
import { plist, parsePlistNode, agentLabel, createService as createMacService } from "../src/os-service/macos.mjs";
import { unitFile, parseUnitNode, unitName, createService as createLinuxService } from "../src/os-service/linux.mjs";

// Read-only shell commands run without a prompt; anything that writes, chains or redirects still asks.
for (const c of ["git remote -v", "ls docs", "git config --get remote.origin.url", "cat AGENTS.md", "git status --short", "git log --oneline -5"]) assert.ok(isReadOnlyCommand(c), `should allow: ${c}`);
for (const c of ["git remote add x y", "git branch -D main", "ls; rm -rf x", "cat a > b", "find . -delete", "git push", "rm x", "echo $(whoami)", "ls | xargs rm"]) assert.ok(!isReadOnlyCommand(c), `should ask: ${c}`);

const here = path.dirname(fileURLToPath(import.meta.url));
const skillDir = resolveSkillDir();
assert.ok(skillDir, "skill folder not found");

// An unquoted ": " makes the frontmatter invalid YAML, which stricter skill installers reject.
const frontmatter = fs.readFileSync(path.join(skillDir, "SKILL.md"), "utf8").split(/^---\r?$/m)[1];
for (const line of frontmatter.trim().split(/\r?\n/)) assert.ok(!/^[\w-]+:\s+[^"'\s].*:\s/.test(line), `quote this frontmatter value: ${line}`);

// Only a lone `node <skill>/scripts/x.mjs` runs without a prompt.
const script = path.join(skillDir, "scripts", "mockup", "oui.mjs");
for (const c of [`node "${script}" .scratch/x/mockups`, `node ${script.replaceAll("\\", "/")} .scratch/x/mockups --no-render`]) {
  if (c.includes('"') || !/\s/.test(script)) assert.ok(isSkillScriptCommand(c, skillDir), `should allow: ${c}`);
}
for (const c of [
  `node "${script}"; rm -rf x`, `node "${script}" && git push`, `node "${script}" | sh`, `node "${script}" > a`,
  `node "${script}" $(whoami)`, `node "${script}"\nrm x`, `node -e "1" "${script}"`, `node --require ./x.js "${script}"`,
  `node evil.mjs "${script}"`, `node "${path.join(skillDir, "scripts")}/../../evil.mjs"`, "node scripts/mockup/oui.mjs",
]) assert.ok(!isSkillScriptCommand(c, skillDir), `should ask: ${c}`);

// The registry must list the four agents the web app offers.
const ids = listAgents().map((a) => a.id);
for (const id of ["claude", "codex", "copilot", "cursor"]) assert.ok(ids.includes(id), `registry is missing ${id}`);

const project = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-smoke-"));
const token = "test-token";
const srv = await startServer({ port: 0, skillDir, defaultProject: project, token });
const base = `http://127.0.0.1:${srv.port}`;
const headers = { "x-clearspec-token": token, "content-type": "application/json" };
const post = async (p, body) => (await fetch(base + p, { method: "POST", headers, body: JSON.stringify(body) })).json();

const session = await post("/api/sessions", {
  agentId: "custom",
  customCommand: `node ${JSON.stringify(path.join(here, "mock-acp-agent.mjs"))}`,
  idea: "a tiny reminder app",
  projectDir: project,
});
assert.ok(session.id, `session not created: ${JSON.stringify(session)}`);

assert.equal(session.slug, "tiny-reminder", "slug: filler words dropped");
assert.equal(new Session({ agent: { id: "x" }, projectDir: project, idea: "  Sweet HRMS, for small shops: one two three" }).slug, "sweet-hrms-shops-one", "slug: at most 4 words");
assert.equal(new Session({ agent: { id: "x" }, projectDir: project, idea: "Meeting room booking\nOur office has 6 meeting rooms" }).slug, "meeting-room-booking", "slug: first line only");
assert.equal(new Session({ agent: { id: "x" }, projectDir: project, idea: "a tiny reminder app" }).slug, "tiny-reminder-2", "a taken slug gets a suffix");

const events = [];
let rounds = 0, attached = null;
const done = new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("timed out; events: " + events.map((e) => e.type).join(","))), 60_000);
  const ws = new WebSocket("ws://127.0.0.1:" + srv.port + "/ws?session=" + session.id, { headers: { origin: base, "x-clearspec-token": token } });
  ws.on("message", async (raw) => {
    const m = JSON.parse(raw.toString());
    for (const e of m.type === "hello" ? m.events : [m]) {
      events.push(e);
      if (e.type === "approval") await post("/api/sessions/" + session.id + "/answer", { id: e.id, value: e.options?.[0]?.id ?? e.options?.[0]?.optionId });
      if (e.type === "question") {
        rounds++;
        if (rounds === 1) {
          // Open question with a recommendation, then a closed one. Accept the first, skip the second.
          const [open, closed] = e.questions;
          assert.ok(open.recommended && !open.options, "the open question has a recommendation and no options");
          assert.ok(closed.options?.length === 2 && closed.recommended, "the closed question has options");
          attached = await post("/api/sessions/" + session.id + "/attach", { files: [{ name: "my shot!.png", base64: Buffer.from("png").toString("base64") }] });
          await post("/api/sessions/" + session.id + "/answer", { id: e.id, value: { [open.question]: open.recommended, [closed.question]: null } });
        } else {
          // The ❓/➡️ chat round, parsed into a question without options.
          assert.ok(e.questions[0].recommended && !e.questions[0].options, "fallback round parsed with its recommendation");
          await post("/api/sessions/" + session.id + "/answer", { id: e.id, value: { [e.questions[0].question]: e.questions[0].recommended } });
        }
      }
      if (e.type === "outputs" && e.spec) setTimeout(() => { clearTimeout(timer); ws.close(); resolve(); }, 1500); // let the last scan catch up
      if (e.type === "status" && e.state === "error") { clearTimeout(timer); reject(new Error("run errored: " + e.detail)); }
    }
  });
});

await done;
assert.ok(events.some((e) => e.type === "text" && e.role === "user" && e.id === "idea"), "the idea is not shown as the first chat message");
assert.ok(!events.some((e) => typeof e.text === "string" && e.text.includes("clearspec reminder")), "the background reminder leaked into the chat");
assert.equal(rounds, 2, "expected the MCP round and the chat fallback round");

// setup: needed at start, done (with files) once the agent writes docs/agents/issue-tracker.md
const setups = events.filter((e) => e.type === "setup");
assert.equal(setups[0].state, "needed");
assert.ok(setups.some((e) => e.state === "done" && e.files.includes("docs/agents/issue-tracker.md")), "no setup done event with files");

// outputs shape
const out = events.filter((e) => e.type === "outputs").at(-1);
assert.equal(out.spec.path, ".scratch/tiny-reminder/spec.md");
assert.ok(typeof out.spec.mtime === "number");
assert.equal(out.glossary.path, "GLOSSARY.md");
assert.deepEqual(out.adrs.map((a) => a.path), ["docs/adr/0001-mock.md"]);
assert.deepEqual(out.attachments, [".scratch/tiny-reminder/attachments/my-shot-.png"]);
assert.equal(out.mockups, null, "no mockups drawn, so mockups is null");
assert.ok(fs.existsSync(path.join(project, ".scratch", "tiny-reminder", "spec.md")), "spec.md not written");

// attachments: saved on disk, announced, and bad files refused
assert.deepEqual(attached.files, out.attachments);
assert.ok(events.some((e) => e.type === "attachments" && e.files[0] === out.attachments[0]), "no attachments event");
assert.equal(fs.readFileSync(path.join(project, out.attachments[0]), "utf8"), "png");
const bad = await post("/api/sessions/" + session.id + "/attach", { files: [{ name: "x.exe", base64: "AA==" }] });
assert.ok(bad.error, "an .exe attachment was accepted");

// the answers text: skipped questions are asked again; open answers are passed through
const qs = [{ question: "A?", header: "H" }, { question: "B?" }];
const text = formatAnswers(qs, { "A?": "yes", "B?": null });
assert.ok(text.includes("[H] A?\n  → yes") && text.includes("B?\n  → (not answered: ask it again next round)") && text.endsWith("Continue the clearspec skill from here."), "formatAnswers: " + text);
assert.ok(formatAnswers(qs, { "A?": "Please explain this question first, with an example." }).includes("Pause the interview"));
{
  // A free-text message with no explain: prefix must still be read as a message, and the next round must not ask.
  const qo = [{ question: "Mode?", options: [{ label: "Auto" }, { label: "Approval" }] }];
  const t = formatAnswers(qo, { "Mode?": "let's stop questions and discuss first" });
  assert.ok(t.includes("typed in their own words") && t.includes("reply in chat first"), "free text flagged: " + t);
  assert.ok(!formatAnswers(qo, { "Mode?": "Auto" }).includes("typed in their own words"), "picked option not flagged");
}
{
  const t = formatAnswers(qs, { "A?": "yes", "B?": "explain: what does B change for billing?" });
  assert.ok(t.includes('wants to discuss this before answering: "what does B change for billing?"') && t.includes("Pause the interview") && !t.endsWith("Continue the clearspec skill from here."), "explain: " + t);
}

// Restore: a message's file changes are undone, the chat is cut there, and a new agent starts with the conversation.
{
  const seen = [];
  const until = (pred, what) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => { ws.close(); reject(new Error(`timed out waiting for ${what}; last events: ${seen.slice(-8).map((e) => e.type).join(",")}`)); }, 30_000);
    const ws = new WebSocket("ws://127.0.0.1:" + srv.port + "/ws?session=" + session.id, { headers: { origin: base, "x-clearspec-token": token } });
    ws.on("message", (raw) => {
      const m = JSON.parse(raw.toString());
      const list = m.type === "hello" ? m.events : [m];
      if (m.type !== "hello") seen.push(m);
      for (const e of list) if (pred(e, m.type === "hello")) { clearTimeout(timer); ws.close(); resolve(e); return; }
    });
  });
  const specFile = path.join(project, ".scratch", "tiny-reminder", "spec.md");
  const before = fs.readFileSync(specFile, "utf8");
  const n = events.filter((e) => e.type === "status" && e.state === "idle").length;
  let idles = 0;
  const idle = until((e, replay) => e.type === "status" && e.state === "idle" && (replay ? ++idles > n : true), "idle after the message");
  await post("/api/sessions/" + session.id + "/message", { text: "add dark mode" });
  await idle;
  assert.match(fs.readFileSync(specFile, "utf8"), /add dark mode/, "the mock agent rewrote the spec");
  const msg = (await until((e) => e.type === "text" && e.role === "user" && e.text === "add dark mode", "the message")).id;

  const r = await post("/api/sessions/" + session.id + "/rewind", { id: msg });
  assert.deepEqual(r, { ok: true }, "rewind accepted");
  assert.equal(fs.readFileSync(specFile, "utf8"), before, "the spec is back to before the message");
  const rw = await until((e) => e.type === "rewind", "the rewind event");
  assert.equal(rw.to, msg);
  assert.ok(rw.files.includes(".scratch/tiny-reminder/spec.md"), "restored files listed: " + JSON.stringify(rw.files));

  const turned = until((e, replay) => !replay && e.type === "status" && e.state === "idle", "the restarted agent's turn");
  await post("/api/sessions/" + session.id + "/message", { text: "use light mode" });
  await turned;
  // Replayed history has the streamed reply merged into one text event.
  const reply = await until((e) => e.type === "text" && e.role === "agent" && /restored kickoff/.test(e.text), "the restarted agent's reply");
  assert.match(reply.text,/cut message gone, has the new message/, "the new agent gets the conversation without the cut message");
  assert.equal((await post("/api/sessions/" + session.id + "/rewind", { id: "nope" })).error, "That message isn't in this run any more.");
}

// the chat fallback
const round = extractQuestions("Intro\n\n❓ **Q1** - **Scope**: Who is it for?\n➡️ Just me\n❓ **Q2** - **Copy**: What does it say?\n➡️ Take a break\n");
assert.deepEqual(round, [{ question: "Who is it for?", header: "Scope", recommended: "Just me" }, { question: "What does it say?", header: "Copy", recommended: "Take a break" }]);
assert.equal(extractQuestions("no questions here"), null);
assert.equal(extractQuestions("```clearspec-questions\n[{\"question\":\"Q?\"}]\n```").length, 1);

srv.close();
await new Promise((r) => setTimeout(r, 500));
try { fs.rmSync(project, { recursive: true, force: true }); } catch { /* the agent may still hold the folder on Windows */ }
// skills installed into the project: fresh install, a developer's own copy kept, and a second run changes nothing
{
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-install-"));
  fs.mkdirSync(path.join(proj, ".claude/skills/grilling"), { recursive: true });
  fs.writeFileSync(path.join(proj, ".claude/skills/grilling/SKILL.md"), "mine");
  const r1 = installSkills(proj, skillDir);
  for (const n of ["clearspec", "setup-matt-pocock-skills", "grill-with-docs", "domain-modeling", "to-spec", "to-tickets"]) {
    assert.ok(r1.installed.includes(n), `${n} installed`);
    for (const d of [".claude/skills", ".agents/skills"]) assert.ok(fs.existsSync(path.join(proj, d, n, "SKILL.md")), `${d}/${n}`);
  }
  assert.deepEqual(r1.kept.map((k) => k.name), ["grilling"], "the developer's own grilling is kept");
  assert.equal(fs.readFileSync(path.join(proj, ".claude/skills/grilling/SKILL.md"), "utf8"), "mine");
  assert.ok(!fs.existsSync(path.join(proj, ".claude/skills/clearspec/vendor")), "the conductor is installed without vendor/");
  assert.equal(path.resolve(r1.runDir), path.resolve(proj, ".claude/skills/clearspec"), "runs the project's conductor");
  const lock = JSON.parse(fs.readFileSync(path.join(proj, "skills-lock.json"), "utf8"));
  assert.equal(lock.skills["to-spec"].installedBy, "clearspec");
  assert.equal(lock.skills["to-spec"].skillPath, "skills/engineering/to-spec/SKILL.md", "real upstream path");
  assert.match(lock.skills["to-spec"].computedHash, /^[0-9a-f]{64}$/, "v2 lock hash");
  assert.ok(r1.installed.includes("grill-me"), "grill-me is vendored as an interview choice");
  assert.ok(r1.installed.includes("caveman"), "caveman is installed on every run");
  assert.ok(fs.existsSync(path.join(proj, ".agents/skills/caveman/SKILL.md")));
  assert.equal(lock.skills.caveman.skillPath, "skills/caveman/SKILL.md");
  assert.equal(lock.skills.caveman.source, "JuliusBrussee/caveman");
  assert.match(fs.readFileSync(path.join(r1.runDir, "SKILL.md"), "utf8"), /## Voice\s+Read skill `caveman`/, "the conductor turns caveman on by default");
  assert.ok(!lock.skills.grilling, "no lock entry written for a kept skill");
  const r2 = installSkills(proj, skillDir);
  assert.equal(r2.installed.length + r2.refreshed.length, 0, "second run installs nothing");
  assert.ok(r2.current.includes("clearspec"));
  fs.rmSync(proj, { recursive: true, force: true });
}

// skills: the search box, the lock hash (vercel-labs/skills test vector style: path NUL length NUL content) and slots
{
  const { parseQuery, hashSkillFiles, parseFrontmatter, listInstalledSkills } = await import("../src/skills-registry.mjs");
  const { resolveSlots } = await import("../src/server.mjs");
  assert.deepEqual(parseQuery("taste"), { kind: "search", q: "taste" });
  assert.deepEqual(parseQuery("Leonxlnx/taste-skill/design-taste-frontend"), { kind: "repo", owner: "Leonxlnx", repo: "taste-skill", ref: null, path: null, skill: "design-taste-frontend" });
  assert.deepEqual(parseQuery("https://github.com/pbakaus/impeccable/tree/main/.claude/skills/impeccable/SKILL.md"), { kind: "repo", owner: "pbakaus", repo: "impeccable", ref: "main", path: ".claude/skills/impeccable", skill: null });
  assert.equal(parseQuery("grill me").kind, "search");
  assert.equal(hashSkillFiles([{ path: "b", content: "x\r\ny" }, { path: "a", content: "1" }]), hashSkillFiles([{ path: "a", content: "1" }, { path: "b", content: "x\ny" }]), "sorted, CRLF-insensitive");
  assert.deepEqual(parseFrontmatter('---\nname: x\ndescription: "a: b"\nhooks:\n  Stop: y\n---\nbody'), { name: "x", description: "a: b", hooks: true });

  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-slots-"));
  installSkills(proj, skillDir);
  fs.mkdirSync(path.join(proj, ".claude/skills/my-interview"), { recursive: true });
  fs.writeFileSync(path.join(proj, ".claude/skills/my-interview/SKILL.md"), "---\nname: my-interview\ndescription: Asks things\n---\n");
  assert.ok(listInstalledSkills(proj).some((k) => k.name === "my-interview" && k.description === "Asks things"));
  assert.deepEqual(resolveSlots(undefined, proj, skillDir), { interview: "grill-with-docs", spec: "to-spec", addons: [] }, "defaults");
  assert.deepEqual(resolveSlots({ interview: "my-interview", addons: [{ skill: "grill-me", phase: "bogus" }] }, proj, skillDir).addons, [{ skill: "grill-me", phase: "mockups" }]);
  assert.throws(() => resolveSlots({ spec: "not-installed" }, proj, skillDir), /isn't installed/);
  assert.throws(() => resolveSlots({ interview: "../etc" }, proj, skillDir), /isn't a skill name/);
  fs.rmSync(proj, { recursive: true, force: true });
}

// Codebase map (graphify): skipped without code or Python, the kickoff names the command, the Claude nudge is capped.
{
  const { hasCode, buildMap, mapNudgeHook, MAP_DIR } = await import("../src/graphify.mjs");
  const { buildKickoff } = await import("../src/prompt.mjs");
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-map-"));
  fs.mkdirSync(path.join(proj, ".scratch/x"), { recursive: true });
  fs.writeFileSync(path.join(proj, ".scratch/x/a.ts"), "x");
  fs.writeFileSync(path.join(proj, "README.md"), "# idea");
  assert.equal(hasCode(proj), false, "an idea folder has no code to map");
  assert.deepEqual(await buildMap(proj, { command: { file: "x", pre: [], shown: "x" } }), { status: "skipped", reason: "no-code" });
  fs.mkdirSync(path.join(proj, "src"));
  fs.writeFileSync(path.join(proj, "src/app.ts"), "export const a = 1;\n");
  assert.equal(hasCode(proj), true);
  assert.deepEqual(await buildMap(proj, { command: null }), { status: "skipped", reason: "no-python" });
  const failed = await buildMap(proj, { command: { file: process.execPath, pre: ["-e", "process.exit(2)", "--"], shown: "x" } });
  assert.equal(failed.status, "failed", "a failing build is reported, not thrown");
  // A fake graphify that writes the map, so the ready path runs without Python.
  const fake = { file: process.execPath, pre: ["-e", `require("fs").mkdirSync("${MAP_DIR}",{recursive:true});require("fs").writeFileSync("${MAP_DIR}/graph.json",JSON.stringify({nodes:[1,2,3]}))`, "--"], shown: "graphify" };
  const ready = await buildMap(proj, { command: fake });
  assert.equal(ready.status, "ready"); assert.equal(ready.nodes, 3); assert.equal(ready.command, "graphify");

  const k = (map) => buildKickoff({ skillDir: proj, projectDir: proj, slug: "x", setup: "done", idea: "i", channel: "claude", map });
  assert.match(k({ command: "graphify" }), /Codebase map: ready in graphify-out\/\. Run it as `graphify`/);
  assert.match(k(null), /Codebase map: none for this run\./);

  const hook = mapNudgeHook({ projectDir: proj, command: "graphify", cap: 2 });
  const pre = (tool_name, tool_input) => hook({ hook_event_name: "PreToolUse", tool_name, tool_input });
  const nudge = await pre("Read", { file_path: path.join(proj, "src/app.ts") });
  assert.match(nudge.hookSpecificOutput.additionalContext, /graphify explain/, "reading code is nudged");
  assert.equal(nudge.hookSpecificOutput.permissionDecision, undefined, "a nudge, never a block");
  assert.deepEqual(await pre("Read", { file_path: path.join(proj, "README.md") }), {}, "non-code files are not nudged");
  assert.deepEqual(await pre("Read", { file_path: path.join(proj, ".scratch/x/a.ts") }), {}, "the run's own folder is not nudged");
  assert.deepEqual(await pre("Read", { file_path: path.join(os.tmpdir(), "elsewhere.ts") }), {}, "files outside the project are not nudged");
  assert.ok((await pre("Grep", { pattern: "a" })).hookSpecificOutput, "second nudge");
  assert.deepEqual(await pre("Grep", { pattern: "a" }), {}, "capped");
  const hook2 = mapNudgeHook({ projectDir: proj, command: "graphify" });
  await hook2({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "graphify explain App" } });
  assert.deepEqual(await hook2({ hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: path.join(proj, "src/app.ts") } }), {}, "no nudge right after using the map");

  // .gitignore: added once in a repo, never outside one, and an existing rule (any spelling) is left alone.
  const { ignoreMap } = await import("../src/graphify.mjs");
  const gi = path.join(proj, ".gitignore");
  assert.equal(ignoreMap(proj, { inRepo: () => false }), false, "not a repo: no .gitignore written");
  assert.ok(!fs.existsSync(gi));
  fs.writeFileSync(gi, "node_modules/\r\n.env");
  assert.equal(ignoreMap(proj, { inRepo: () => true }), true);
  assert.equal(fs.readFileSync(gi, "utf8"), "node_modules/\r\n.env\r\n\r\n# clearspec: the codebase map (Graphify), rebuilt each run\r\ngraphify-out/\r\n", "appended, keeping CRLF");
  assert.equal(ignoreMap(proj, { inRepo: () => true }), false, "second run changes nothing");
  fs.writeFileSync(gi, "/graphify-out\n");
  assert.equal(ignoreMap(proj, { inRepo: () => true }), false, "an existing rule counts");
  fs.rmSync(gi);
  assert.equal(ignoreMap(proj, { inRepo: () => true }), true);
  assert.equal(fs.readFileSync(gi, "utf8"), "# clearspec: the codebase map (Graphify), rebuilt each run\ngraphify-out/\n", "created in a repo without one");
  fs.rmSync(proj, { recursive: true, force: true });
}

// Restore points: files changed, deleted and added after a snapshot go back; installed skills and the real index stay.
{
  const { Snapshots } = await import("../src/snapshots.mjs");
  const { execFileSync } = await import("node:child_process");
  // The project is a plain folder that a parent repo ignores (like a test-apps/ folder in a monorepo).
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-restore-test-"));
  const g = (...a) => execFileSync("git", a, { cwd: outer, encoding: "utf8" });
  g("init", "-q");
  fs.writeFileSync(path.join(outer, ".gitignore"), "proj/\n");
  fs.writeFileSync(path.join(outer, "GLOSSARY.md"), "outer\n");
  g("add", "-A");
  const repo = path.join(outer, "proj");
  fs.mkdirSync(repo);
  fs.writeFileSync(path.join(repo, ".gitignore"), ".scratch/\n");
  fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "one\n");
  fs.writeFileSync(path.join(repo, "keep.md"), "keep\n");
  fs.mkdirSync(path.join(repo, "node_modules", "x"), { recursive: true });
  fs.writeFileSync(path.join(repo, "node_modules", "x", "i.js"), "1\n");
  const scratch = path.join(repo, ".scratch", "feat");
  fs.mkdirSync(scratch, { recursive: true });
  fs.writeFileSync(path.join(scratch, "spec.md"), "v1\n");
  const snaps = await Snapshots.open(repo, { force: [scratch] });
  assert.ok(snaps, "restore points need only git installed");
  // A git killed mid-snapshot leaves a lock; three messages at once must queue, not collide.
  fs.writeFileSync(snaps.lock, "");
  const [tree] = await Promise.all([snaps.take(), snaps.take(), snaps.take()]);
  fs.writeFileSync(path.join(repo, "GLOSSARY.md"), "two\n");
  fs.writeFileSync(path.join(scratch, "spec.md"), "v2\n");
  fs.rmSync(path.join(repo, "keep.md"));
  fs.mkdirSync(path.join(repo, "docs", "adr"), { recursive: true });
  fs.writeFileSync(path.join(repo, "docs", "adr", "0001-x.md"), "new\n");
  fs.mkdirSync(path.join(repo, ".claude", "skills", "late"), { recursive: true });
  fs.writeFileSync(path.join(repo, ".claude", "skills", "late", "SKILL.md"), "skill\n");
  const r = await snaps.restore(tree);
  assert.equal(fs.readFileSync(path.join(repo, "GLOSSARY.md"), "utf8"), "one\n");
  assert.equal(fs.readFileSync(path.join(scratch, "spec.md"), "utf8"), "v1\n", "ignored run folder restored");
  assert.ok(fs.existsSync(path.join(repo, "keep.md")), "deleted file back");
  assert.ok(!fs.existsSync(path.join(repo, "docs")), "added file and its empty folders removed");
  assert.ok(fs.existsSync(path.join(repo, ".claude", "skills", "late", "SKILL.md")), "skill install kept");
  assert.ok(!r.files.some((f) => f.includes(".claude/skills")));
  assert.ok(!r.files.some((f) => f.startsWith("node_modules/")), "installs are never saved");
  assert.match(g("status", "--porcelain"), /^A  GLOSSARY\.md$/m, "the parent repo's staging area is untouched");
  assert.ok(!fs.existsSync(path.join(repo, ".git")), "the project folder gets no .git");
  snaps.dispose();
  fs.rmSync(outer, { recursive: true, force: true });
}

// Git panel: status, stage, unstage, commit, branches, refs and log in a temp repo; paths outside the project and busy runs are refused.
{
  const { gitOp } = await import("../src/git.mjs");
  const { execFileSync } = await import("node:child_process");
  const outer = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-git-test-"));
  const repo = path.join(outer, "repo");
  fs.mkdirSync(repo);
  const g = (...a) => execFileSync("git", a, { cwd: repo, encoding: "utf8" });
  const code = async (p) => { try { await p; return "ok"; } catch (e) { return e.code; } };

  assert.equal((await gitOp(repo, "status")).isRepo, false, "a plain folder isn't a repo");
  await gitOp(repo, "init");
  g("config", "user.name", "Smoke"); g("config", "user.email", "smoke@example.invalid"); g("config", "commit.gpgsign", "false");
  fs.writeFileSync(path.join(repo, "a.md"), "a\n");
  fs.writeFileSync(path.join(repo, "b c.md"), "b\n");
  fs.writeFileSync(path.join(outer, "secret.txt"), "no\n");

  let st = await gitOp(repo, "status");
  assert.ok(st.isRepo && st.head === null, "fresh repo has no HEAD");
  assert.deepEqual(st.files.map((f) => f.path).sort(), ["a.md", "b c.md"]);
  assert.ok(st.files.every((f) => f.untracked));
  assert.equal(typeof st.entire.installed, "boolean");

  assert.equal(await code(gitOp(repo, "stage", { paths: ["../secret.txt"] })), "invalid", "a path outside the repo is refused");
  assert.equal(await code(gitOp(repo, "stage", { paths: [path.join(outer, "secret.txt")] })), "invalid", "an absolute path is refused");
  assert.equal(await code(gitOp(repo, "stage", { paths: ["nope.md"] })), "invalid", "a path not in status is refused");
  assert.equal(await code(gitOp(repo, "stage", { paths: ["a.md"] }, { busy: true })), "busy", "changes wait while the agent works");
  assert.equal((await gitOp(repo, "status", {}, { busy: true })).isRepo, true, "reading works while the agent works");

  await gitOp(repo, "stage", { paths: ["a.md", "b c.md"] });
  await gitOp(repo, "unstage", { paths: ["b c.md"] }); // no HEAD yet
  st = await gitOp(repo, "status");
  assert.ok(st.files.find((f) => f.path === "a.md").staged && st.files.find((f) => f.path === "b c.md").untracked);
  assert.equal(await code(gitOp(repo, "commit", { message: "  " })), "invalid");
  const c = await gitOp(repo, "commit", { message: "First\n\nEntire-Checkpoint: a3b2c4d5e6f7" });
  assert.match(c.sha, /^[0-9a-f]{40}$/);
  assert.equal(c.checkpoint, "a3b2c4d5e6f7", "the Entire-Checkpoint trailer is read back");
  assert.equal(g("log", "-1", "--format=%s").trim(), "First");

  fs.writeFileSync(path.join(repo, "a.md"), "a2\n");
  await gitOp(repo, "stage", { paths: ["a.md"] });
  await gitOp(repo, "unstage", { paths: ["a.md"] }); // with HEAD: git restore --staged
  assert.ok((await gitOp(repo, "status")).files.find((f) => f.path === "a.md").unstaged);

  assert.equal(await code(gitOp(repo, "createBranch", { name: "-x" })), "invalid");
  assert.equal(await code(gitOp(repo, "createBranch", { name: "a..b" })), "invalid");
  await gitOp(repo, "createBranch", { name: "feat/x" });
  g("update-ref", "refs/entire/checkpoints/a3/b2c4d5e6f7", "HEAD");
  g("tag", "v1");
  const br = await gitOp(repo, "branches");
  assert.ok(br.current && br.branches.some((b) => b.name === "feat/x" && !b.current && b.subject === "First"));
  const refs = await gitOp(repo, "refs");
  assert.equal(refs.groups.tag[0].name, "v1");
  assert.equal(refs.groups.entire.length, 1, "Entire checkpoint refs are grouped on their own");
  assert.ok(refs.groups.branch.some((b) => b.name === "feat/x"));
  assert.equal(await code(gitOp(repo, "checkout", { name: "missing" })), "invalid");
  await gitOp(repo, "checkout", { name: "feat/x" });
  assert.equal((await gitOp(repo, "status")).branch, "feat/x", "uncommitted changes that don't conflict come along");
  const log = await gitOp(repo, "log", { limit: 500 });
  assert.equal(log.commits.length, 1);
  assert.equal(log.commits[0].checkpoint, "a3b2c4d5e6f7");
  assert.equal(await code(gitOp(repo, "push")), "invalid", "no upstream and no origin");
  assert.equal(await code(gitOp(repo, "rm -rf")), "invalid", "unknown ops are refused");
  // entireInstall: never actually run here; both checks fail before the installer would start.
  assert.equal(await code(gitOp(repo, "entireInstall", {}, { busy: true })), "busy", "install waits while the agent works");
  assert.equal(await code(gitOp(repo, "entireInstall", { cmd: "x" })), "invalid", "install takes no args");
  assert.equal(await code(gitOp(repo, "entireInstall", ["x"])), "invalid", "install takes no args (array)");
  assert.ok(typeof (await gitOp(repo, "status")).entire.installCommand === "string", "status says the install command");

  // The engine route answers for its own sessions only.
  const s2 = await startServer({ port: 0, skillDir, defaultProject: repo, token });
  const r = await fetch(`http://127.0.0.1:${s2.port}/api/sessions/nope/git`, { method: "POST", headers, body: JSON.stringify({ op: "status" }) });
  assert.equal(r.status, 404);
  // The environment route (gitEnv): only folders this helper serves. The default project is one; an unknown folder,
  // a missing one, a parent of a served folder and no folder are refused with "not-allowed".
  const envGit = (projectDir, op = "status") => fetch(`http://127.0.0.1:${s2.port}/api/env-git`, { method: "POST", headers, body: JSON.stringify({ projectDir, op }) });
  const ok = await envGit(repo);
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).isRepo, true);
  const stranger = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-stranger-"));
  for (const dir of [stranger, path.join(stranger, "missing"), outer, ""]) {
    const no = await envGit(dir);
    assert.equal(no.status, 403, `refuses ${dir || "(empty)"}`);
    assert.equal((await no.json()).code, "not-allowed");
  }
  assert.equal((await envGit(stranger, "init")).status, 403, "no git init in a folder the helper doesn't serve");
  assert.ok(!fs.existsSync(path.join(stranger, ".git")));
  fs.rmSync(stranger, { recursive: true, force: true });
  s2.close();
  // Folders kept in the trust file are served after a restart.
  const trustFile = path.join(outer, "folders.json");
  fs.writeFileSync(trustFile, JSON.stringify([repo]));
  const s3 = await startServer({ port: 0, skillDir, defaultProject: os.tmpdir(), token, trustFile });
  const r3 = await fetch(`http://127.0.0.1:${s3.port}/api/env-git`, { method: "POST", headers, body: JSON.stringify({ projectDir: repo, op: "status" }) });
  assert.equal(r3.status, 200);
  s3.close();
  fs.rmSync(outer, { recursive: true, force: true });
}

// Device identity (src/device.mjs, src/keystore.mjs): key round trip, fingerprint, device files, and where the key is
// kept. The env vars are set per block (see withDeviceEnv) and read on every call, so each block sets its own.
const DEVICE_SERVER = "http://127.0.0.1:8789";
const KEY_ENV = ["CLEARSPEC_HOME", "CLEARSPEC_KEYSTORE", "CLEARSPEC_TEST_KEYRING_FAIL"];
/** Runs fn(home) with a temp CLEARSPEC_HOME and the given env, then restores the env and removes the temp folder. */
async function withDeviceEnv(vars, fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-device-"));
  const saved = Object.fromEntries(KEY_ENV.map((k) => [k, process.env[k]]));
  for (const k of KEY_ENV) delete process.env[k];
  Object.assign(process.env, { CLEARSPEC_HOME: home }, vars);
  resetKeyStoreProbe();
  fakeStore.clear();
  try {
    await fn(home);
  } finally {
    for (const k of KEY_ENV) {
      if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k];
    }
    resetKeyStoreProbe();
    fakeStore.clear();
    fs.rmSync(home, { recursive: true, force: true });
  }
}
const allFilesIn = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFilesIn(path.join(dir, e.name)) : [path.join(dir, e.name)]));
const verifySig = (pub, message, sig) => {
  const publicKey = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub }, format: "jwk" });
  return crypto.verify(null, Buffer.from(message, "utf8"), publicKey, Buffer.from(sig, "base64url"));
};
const signTest = (key, message) => sign(key, message);

// File store (CLEARSPEC_KEYSTORE=file): the old behaviour. device.key is written (0600 on POSIX), and the device file says "file".
await withDeviceEnv({ CLEARSPEC_KEYSTORE: "file" }, async (home) => {
  const { privateKey, pub } = newKey();
  assert.equal(pub.length, 43, "public key is 32 raw bytes, base64url");
  assert.equal(readDevice(), null, "no device yet");
  assert.match(statusLines(null).join("\n"), /not signed in/, "status without a device says so");
  const kind = await saveKey({ server: DEVICE_SERVER, deviceId: "a1b2c3" }, privateKey);
  assert.equal(kind, "file", "the file store is used when forced");
  writeDevice({ server: DEVICE_SERVER, uid: "1", deviceId: "a1b2c3", login: "tester", name: "box", alg: "ed25519", keyStore: kind });
  const message = ["clearspec-device-v1", "http://127.0.0.1:8789", "a1b2c3", "nonce"].join("\n");
  const sig = signTest(await loadKey(readDevice()), message);
  assert.ok(verifySig(pub, message, sig), "signature verifies with the public key");
  assert.ok(!verifySig(pub, message + "x", sig), "a changed message fails");

  const fp = fingerprint();
  assert.equal(fp.length, 43, "fingerprint is 43 characters");
  assert.equal(fingerprint(), fp, "fingerprint is stable across calls");

  assert.equal(readDevice().deviceId, "a1b2c3", "device round trip");
  assert.equal(readDevice().keyStore, "file", "device.json records the file store");
  assert.equal(fs.existsSync(path.join(home, "device.key")), true, "device.key is written with the file store");
  if (process.platform !== "win32") {
    assert.equal(fs.statSync(path.join(home, "device.json")).mode & 0o777, 0o600, "device.json is 0600");
    assert.equal(fs.statSync(path.join(home, "device.key")).mode & 0o777, 0o600, "device.key is 0600");
  }
  assert.match(statusLines(readDevice()).join("\n"), new RegExp(`file ${keyFilePath().replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")} \\(no system keychain found\\)`), "status names the file");
  await deleteDevice();
  assert.equal(readDevice(), null, "logout removes the device");
  assert.ok(!fs.existsSync(path.join(home, "device.key")), "logout removes the key");
});

// Fake OS store (CLEARSPEC_KEYSTORE=fake): device.json says "os", device.key is never written (even when an old one
// is there), the key round-trips through the store, and deleteDevice clears the store and the files.
await withDeviceEnv({ CLEARSPEC_KEYSTORE: "fake" }, async (home) => {
  const { privateKey, pub } = newKey();
  fs.writeFileSync(path.join(home, "device.key"), "stale key from an older version");
  const kind = await saveKey({ server: DEVICE_SERVER, deviceId: "f00d01" }, privateKey);
  assert.equal(kind, "os", "the OS store is used");
  assert.equal(fs.existsSync(path.join(home, "device.key")), false, "an old device.key is removed");
  writeDevice({ server: DEVICE_SERVER, uid: "1", deviceId: "f00d01", login: "tester", name: "box", alg: "ed25519", keyStore: kind });
  assert.equal(readDevice().keyStore, "os", "device.json says os");
  assert.equal(fs.existsSync(path.join(home, "device.key")), false, "device.key is never written with the fake store");
  assert.equal(fakeStore.size, 1, "the key is in the fake store");
  for (const f of allFilesIn(home)) assert.ok(!fs.readFileSync(f, "utf8").includes("PRIVATE KEY"), `no secret on disk in ${path.basename(f)}`);

  const message = ["clearspec-device-v1", "http://127.0.0.1:8789", "f00d01", "nonce"].join("\n");
  const sig = signTest(await loadKey(readDevice()), message);
  assert.ok(verifySig(pub, message, sig), "the key round-trips through the store");
  assert.match(statusLines(readDevice()).join("\n"), /Key kept in: system keychain/, "status names the keychain");

  fakeStore.clear();
  await assert.rejects(loadKey(readDevice()), /missing from the system keychain\. Run clearspec logout, then clearspec login\./, "a missing store entry gives a clear error");
  await saveKey({ server: DEVICE_SERVER, deviceId: "f00d01" }, privateKey);
  await deleteDevice();
  assert.equal(fakeStore.size, 0, "logout clears the fake store");
  assert.equal(readDevice(), null, "logout removes the device");
  assert.deepEqual(allFilesIn(home), [], "logout leaves no files behind");
});

// Store unavailable (CLEARSPEC_TEST_KEYRING_FAIL makes the probe throw): auto falls back to the file store and status says "file".
await withDeviceEnv({ CLEARSPEC_TEST_KEYRING_FAIL: "1" }, async (home) => {
  const { privateKey } = newKey();
  const kind = await saveKey({ server: DEVICE_SERVER, deviceId: "fa11ba" }, privateKey);
  assert.equal(kind, "file", "an unavailable OS store falls back to the file");
  assert.equal(fs.existsSync(path.join(home, "device.key")), true, "the fallback writes device.key");
  writeDevice({ server: DEVICE_SERVER, uid: "1", deviceId: "fa11ba", login: "tester", name: "box", alg: "ed25519", keyStore: kind });
  assert.match(statusLines(readDevice()).join("\n"), /Key kept in: file .* \(no system keychain found\)/, "status reports the file store");
  assert.ok(await loadKey(readDevice()), "the file key loads");
  await deleteDevice();
  assert.ok(!fs.existsSync(path.join(home, "device.key")), "logout removes the fallback key");
});
await withDeviceEnv({ CLEARSPEC_KEYSTORE: "os", CLEARSPEC_TEST_KEYRING_FAIL: "1" }, async () => {
  await assert.rejects(saveKey({ server: DEVICE_SERVER, deviceId: "x" }, newKey().privateKey), /keychain isn't available/, "a forced OS store with no keychain fails instead of falling back");
});

// Package: the OS key store is a runtime dependency, so `npm install` of the package brings it along.
{
  const pkg = JSON.parse(fs.readFileSync(path.join(here, "../package.json"), "utf8"));
  assert.ok(pkg.dependencies?.["@napi-rs/keyring"], "@napi-rs/keyring is a runtime dependency");
  assert.ok(!pkg.devDependencies?.["@napi-rs/keyring"], "@napi-rs/keyring is not only a dev dependency");
}

// Browser sign-in (src/login.mjs): the PKCE pair, the Allow page address, when a browser can open, and the loopback listener.
{
  const pair = pkcePair();
  assert.equal(pair.verifier.length, 43, "verifier is 32 random bytes, base64url");
  assert.equal(pair.challenge, crypto.createHash("sha256").update(pair.verifier).digest("base64url"), "challenge is sha256 of the verifier");
  assert.notEqual(pkcePair().verifier, pair.verifier, "each sign-in gets a new verifier");

  assert.equal(shouldOpenBrowser({}, "win32"), true, "Windows opens the browser");
  assert.equal(shouldOpenBrowser({}, "darwin"), true, "macOS opens the browser");
  assert.equal(shouldOpenBrowser({ DISPLAY: ":0" }, "linux"), true, "Linux with a display opens it");
  assert.equal(shouldOpenBrowser({ WAYLAND_DISPLAY: "wayland-0" }, "linux"), true, "Linux with Wayland opens it");
  assert.equal(shouldOpenBrowser({}, "linux"), false, "Linux with no display does not");
  assert.equal(shouldOpenBrowser({ DISPLAY: ":0", SSH_CONNECTION: "1 2 3 4 22" }, "linux"), false, "an SSH session does not");
  assert.equal(shouldOpenBrowser({ SSH_TTY: "/dev/pts/1" }, "win32"), false, "an SSH tty does not");

  const allow = new URL(authorizeUrl({ server: "https://app.example/x?y=1", port: 5555, state: "S", challenge: "C", pub: "P", name: "my box", platform: "linux-x64", fp: "F", version: "0.3.0" }));
  assert.equal(allow.origin + allow.pathname, "https://app.example/device/authorize", "the Allow page is on the server origin");
  assert.equal(allow.searchParams.get("port"), "5555");
  assert.equal(allow.searchParams.get("name"), "my box", "parameters are encoded");
  assert.equal(allow.searchParams.get("version"), "0.3.0");

  // The listener: a wrong state is refused and it keeps waiting; the right state exchanges the code once, then it closes.
  const state = crypto.randomBytes(32).toString("base64url");
  const seen = [];
  const good = async (code) => { seen.push(code); return { uid: "1", deviceId: "abc123", login: "tester" }; };
  const listener = await startCallbackListener({ state, exchange: good, timeoutMs: 5000 });
  const at = (qs) => fetch(`http://127.0.0.1:${listener.port}/callback?${qs}`);
  const wrong = await at("state=" + "x".repeat(43) + "&code=abc");
  assert.equal(wrong.status, 400, "a wrong state gets 400");
  assert.equal((await fetch(`http://127.0.0.1:${listener.port}/elsewhere`)).status, 404, "other paths get 404");
  assert.equal(await Promise.race([listener.done.then(() => "done"), new Promise((r) => setTimeout(() => r("waiting"), 50))]), "waiting", "still waiting after a wrong state");
  const ok = await at(`state=${state}&code=good`);
  assert.equal(ok.status, 200, "the right state gets 200");
  assert.match(await ok.text(), /clearspec is connected/);
  assert.deepEqual(await listener.done, { kind: "connected", uid: "1", deviceId: "abc123", login: "tester" }, "a code connects");
  assert.deepEqual(seen, ["good"], "the exchange ran once, with the code");
  await assert.rejects(at(`state=${state}&code=again`), "the listener closes after one success");

  const refused = await startCallbackListener({ state, exchange: async () => { throw new Error("invalid_grant"); }, timeoutMs: 5000 });
  const bad = await fetch(`http://127.0.0.1:${refused.port}/callback?state=${state}&code=used`);
  assert.equal(bad.status, 400, "a refused code gets an error page");
  refused.cancel();
  assert.deepEqual(await refused.done, { kind: "cancelled" }, "cancel closes the listener");

  const denied = await startCallbackListener({ state, exchange: async () => { throw new Error("must not run"); }, timeoutMs: 5000 });
  assert.equal((await fetch(`http://127.0.0.1:${denied.port}/callback?error=access_denied&state=${state}`)).status, 200);
  assert.deepEqual(await denied.done, { kind: "denied" }, "Deny ends the listener without an exchange");

  const slow = await startCallbackListener({ state, exchange: good, timeoutMs: 30 });
  assert.deepEqual(await slow.done, { kind: "timeout" }, "the listener times out");
}

// Run connections: the URLs the daemon builds carry no secret (the device access token travels in the Authorization
// header), and no CLI source file puts a token in a URL.
{
  const { runnerUrl, attachmentUrl } = await import("../src/remote.mjs");
  const runUrl = runnerUrl("https://app.example/", "abc12345");
  const fileUrl = attachmentUrl("https://app.example", "abc12345", "spec file.md");
  assert.equal(runUrl, "wss://app.example/ws/runner/abc12345");
  assert.equal(fileUrl, "https://app.example/runner/abc12345/attachment/spec%20file.md");
  for (const u of [runUrl, fileUrl]) assert.ok(!u.includes("?") && !u.includes("token="), `no secret in the URL: ${u}`);
  const srcDir = path.join(here, "../src");
  for (const f of fs.readdirSync(srcDir).filter((f) => f.endsWith(".mjs"))) {
    assert.ok(!/\?token=/.test(fs.readFileSync(path.join(srcDir, f), "utf8")), `${f} must not put a token in a URL`);
  }
}

// Signed messages per purpose: each has its own first line, and the reauth answer verifies with the device's public key.
{
  const server = "https://app.example/some/path";
  assert.equal(signedMessage("session", server, "a1b2", "N"), "clearspec-device-v1\nhttps://app.example\na1b2\nN");
  assert.equal(signedMessage("revoke", server, "a1b2", "N"), "clearspec-revoke-v1\nhttps://app.example\na1b2\nN");
  assert.equal(signedMessage("reauth", server, "a1b2", "N"), "clearspec-reauth-v1\nhttps://app.example\na1b2\nN");
  const { privateKey, pub } = newKey();
  const answer = reauthAnswer(privateKey, server, "a1b2", "NONCE1");
  assert.deepEqual(Object.keys(answer).sort(), ["sig", "t"]);
  assert.equal(answer.t, "reauth");
  const publicKey = crypto.createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub }, format: "jwk" });
  const sig = Buffer.from(answer.sig, "base64url");
  assert.equal(crypto.verify(null, Buffer.from(signedMessage("reauth", server, "a1b2", "NONCE1")), publicKey, sig), true, "reauth answer must verify");
  assert.equal(crypto.verify(null, Buffer.from(signedMessage("session", server, "a1b2", "NONCE1")), publicKey, sig), false, "a reauth signature must not pass as a session");
  assert.equal(crypto.verify(null, Buffer.from(signedMessage("reauth", server, "a1b2", "NONCE2")), publicKey, sig), false, "a reauth signature is for one nonce");
}

// Redaction (src/log.mjs): every secret value in these samples is gone; field names and the rest of the line stay.
{
  const { redact } = await import("../src/log.mjs");
  const b64 = "Q".repeat(43); // a 43-character base64url run: a key, a signature or a nonce
  const samples = [
    ["bearer", "auth Bearer s3cr3tTokenValue123 done", ["s3cr3tTokenValue123"]],
    ["access token", "got v1.AbCdEf123_-x.QrStUv98-_z ok", ["AbCdEf123_-x", "QrStUv98-_z"]],
    ["pem", "key -----BEGIN PRIVATE KEY-----MIGHAgEAMBMGByqGSM49AgEG-----END PRIVATE KEY----- end", ["MIGHAgEAMBMG"]],
    ["json", '{"nonce":"NONCE-VALUE-1","sig":"SIG-VALUE-2","code":"CODE-VALUE-3","device_code":"DEVICE-VALUE-4","verifier":"VERIFIER-5","access":"ACCESS-6","token":"TOKEN-7","password":"PASS-8","key":"KEY-9"}',
      ["NONCE-VALUE-1", "SIG-VALUE-2", "CODE-VALUE-3", "DEVICE-VALUE-4", "VERIFIER-5", "ACCESS-6", "TOKEN-7", "PASS-8", "KEY-9"]],
    ["object dump", "{ nonce: 'NONCE-OBJ' }", ["NONCE-OBJ"]],
    ["query", "GET /callback?state=keep&code=CODE-IN-URL&x=1", ["CODE-IN-URL"]],
    ["query device_code", "poll ?device_code=DEVCODE-Q&grant=x", ["DEVCODE-Q"]],
    ["base64url run", `sig ${b64}`, [b64]],
  ];
  for (const [what, line, secrets] of samples) {
    const out = redact(line);
    for (const secret of secrets) assert.ok(!out.includes(secret), `${what}: ${secret} survived: ${out}`);
    assert.ok(out.includes("[redacted]"), `${what}: nothing was redacted: ${out}`);
  }
  assert.equal(redact("connected to the web app as dev"), "connected to the web app as dev", "ordinary lines pass");
  assert.equal(redact('{"keyStore":"os","state":"running"}'), '{"keyStore":"os","state":"running"}', "keyStore is not a secret field");
  assert.ok(redact("GET /callback?state=keep").includes("state=keep"), "state is not a listed secret");
}

// Log (src/log.mjs): three files at most with rotation, the timestamp and level format, a multi-line key redacted, and follow.
{
  const { createLog, followLog } = await import("../src/log.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-log-"));
  try {
    const file = path.join(dir, "logs", "clearspec.log");
    const logger = createLog({ file, maxBytes: 1000, keep: 3 });
    for (let i = 0; i < 300; i++) logger.info(`line ${i} ${"x".repeat(40)}`);
    const names = fs.readdirSync(path.dirname(file)).sort();
    assert.deepEqual(names, ["clearspec.log", "clearspec.log.1", "clearspec.log.2"], "rotation keeps three files");
    for (const n of names) assert.ok(fs.statSync(path.join(path.dirname(file), n)).size <= 1000, `${n} is over the size limit`);
    assert.match(fs.readFileSync(file, "utf8").trim().split("\n").at(-1), /line 299 /, "the newest line is in the current file");
    logger.info("-----BEGIN PRIVATE KEY-----");
    logger.info("MIIEvQIBADANBgkqhkiG9w0BAQEFAASC");
    logger.info("-----END PRIVATE KEY-----");
    logger.info("after");
    const tail = fs.readFileSync(file, "utf8");
    assert.ok(!tail.includes("MIIEvQ"), "a key split over lines is not logged");
    assert.match(tail.trim().split("\n").at(-1), /^\d{4}-\d\d-\d\dT[\d:.]+Z INFO  after$/, "timestamp, level, message");

    const followed = path.join(dir, "f.log");
    fs.writeFileSync(followed, "a\n");
    const got = [];
    const stop = followLog(followed, (t) => got.push(t), { interval: 20, start: "beginning" });
    fs.appendFileSync(followed, "b\n");
    await new Promise((r) => setTimeout(r, 200));
    stop();
    assert.equal(got.join(""), "a\nb\n", "follow reads what was there and what was added");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// Keepalive (src/remote.mjs keepAlive, on its own): a connection that answers pings stays open; one that answers nothing
// is cut. The sleep-and-wake reconnect (SIGSTOP and SIGCONT of a real service) is not tested here.
{
  const { keepAlive } = await import("../src/remote.mjs");
  const { EventEmitter } = await import("node:events");
  const fake = (answers) => {
    const ws = new EventEmitter();
    ws.readyState = WebSocket.OPEN;
    ws.pings = 0;
    ws.terminated = false;
    ws.ping = () => { ws.pings++; if (answers) ws.emit("pong"); };
    ws.terminate = () => { ws.terminated = true; ws.readyState = WebSocket.CLOSED; ws.emit("close"); };
    return ws;
  };
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const good = fake(true);
  keepAlive(good, "test", 30);
  await sleepMs(300);
  assert.equal(good.terminated, false, "a connection that answers stays open");
  assert.ok(good.pings >= 3, "it was pinged");
  good.emit("close");
  const silent = fake(false);
  keepAlive(silent, "test", 30);
  for (let i = 0; i < 100 && !silent.terminated; i++) await sleepMs(50);
  assert.equal(silent.terminated, true, "a connection that answers nothing is cut");
}

// Supervisor and control channel (src/supervisor.mjs, src/control.mjs): one copy per home, a restart after the child is
// killed, exit code 3 stops the supervisor, stop ends everything, a stale socket is taken over (POSIX). The service is a
// stub (CLEARSPEC_CHILD_CMD, a JSON array), the OS service is the fake one, and each case has its own CLEARSPEC_HOME.
{
  const { spawn } = await import("node:child_process");
  const { sendControl } = await import("../src/control.mjs");
  const bin = path.join(here, "../bin/clearspec.mjs");
  const stub = [process.execPath, "-e", "setInterval(() => {}, 1000)"];
  const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
  const waitUntil = async (fn, what, ms = 15_000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) { const v = await fn(); if (v) return v; await sleepMs(100); }
    throw new Error(`timed out waiting for ${what}`);
  };
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch (err) { return err.code === "EPERM"; } };
  const procs = [];
  const pids = []; // service pids this block saw; killed by exact pid in finally if still alive
  const supervisor = (home, child) => {
    const env = { ...process.env, CLEARSPEC_HOME: home, CLEARSPEC_SERVICE: "fake", CLEARSPEC_BACKOFF_MS: "50", CLEARSPEC_CHILD_CMD: JSON.stringify(child) };
    const p = spawn(process.execPath, [bin, "daemon", "--project", home], { env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    const exited = new Promise((r) => p.on("exit", (code) => r(code)));
    procs.push(p);
    return { p, out: () => out, exited };
  };
  const newHome = () => fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-sup-"));

  const home = newHome();
  try {
    const first = supervisor(home, stub);
    const ping = await waitUntil(() => sendControl("ping", { home }), "the supervisor to answer");
    assert.equal(ping.pid, first.p.pid, "ping answers with the supervisor's pid");
    const st1 = await sendControl("status", { home });
    assert.equal(st1.child.state, "running", "the service is running");
    assert.ok(st1.child.pid, "the service has a pid");
    pids.push(st1.child.pid);
    assert.equal(typeof st1.version, "string", "status carries the version");
    assert.equal(fs.existsSync(path.join(home, "connect.lock")), false, "no connect.lock is made");

    const second = supervisor(home, stub);
    assert.equal(await second.exited, 0, "a second copy exits 0");
    assert.equal(second.out(), "", "a second copy prints nothing");

    process.kill(st1.child.pid);
    const st2 = await waitUntil(async () => {
      const s = await sendControl("status", { home });
      return s?.child?.pid && s.child.pid !== st1.child.pid ? s : null;
    }, "the service to come back after it was killed");
    pids.push(st2.child.pid);
    assert.equal(st2.pid, first.p.pid, "the same supervisor restarted it");
    assert.ok(st2.child.restarts >= 1, "the restart is counted");

    assert.equal((await sendControl("stop", { home })).ok, true, "stop is answered");
    assert.equal(await first.exited, 0, "stop: the supervisor exits 0");
    assert.equal(alive(st2.child.pid), false, "stop: the service is gone");
    assert.equal(await sendControl("ping", { home }), null, "nothing answers after stop");
    assert.equal(fs.existsSync(path.join(home, "connect.lock")), false, "still no connect.lock");
  } finally {
    for (const p of procs) if (p.exitCode === null && p.signalCode === null) p.kill();
    for (const pid of pids) if (alive(pid)) { try { process.kill(pid); } catch {} }
    fs.rmSync(home, { recursive: true, force: true });
  }

  const home2 = newHome();
  try {
    const revoked = supervisor(home2, [process.execPath, "-e", "process.exit(3)"]);
    assert.equal(await revoked.exited, 0, "a service that exits with 3 stops the supervisor with 0");
    const lines = fs.readFileSync(path.join(home2, "logs", "clearspec.log"), "utf8").trimEnd().split("\n");
    assert.match(lines.at(-1), /ERROR .*no longer valid\. Run clearspec login again\.$/, "the revoked message is the last log line");
    assert.ok(!lines.some((l) => /Starting it again/.test(l)), "no restart after exit code 3");
  } finally {
    fs.rmSync(home2, { recursive: true, force: true });
  }

  if (process.platform !== "win32") {
    const home3 = newHome();
    try {
      fs.writeFileSync(path.join(home3, "control.sock"), "left behind by a crashed supervisor");
      const s = supervisor(home3, stub);
      const ping = await waitUntil(() => sendControl("ping", { home: home3 }), "the stale socket to be taken over");
      assert.equal(ping.pid, s.p.pid, "the stale socket was replaced by the new supervisor");
      const st = await sendControl("status", { home: home3 });
      pids.push(st.child.pid);
      await sendControl("stop", { home: home3 });
      assert.equal(await s.exited, 0, "the supervisor on a taken-over socket stops cleanly");
    } finally {
      fs.rmSync(home3, { recursive: true, force: true });
    }
  }

  // With nothing running, status says so (the OS service here is the default one: not installed).
  const home4 = newHome();
  const savedHome = process.env.CLEARSPEC_HOME;
  const savedSvc = process.env.CLEARSPEC_SERVICE;
  try {
    process.env.CLEARSPEC_HOME = home4;
    delete process.env.CLEARSPEC_SERVICE;
    const { serviceLines } = await import("../src/login.mjs");
    const lines = await serviceLines();
    assert.match(lines[0], /Service:\s+not running \(not installed/, "status says the service is not running");
  } finally {
    if (savedHome === undefined) delete process.env.CLEARSPEC_HOME; else process.env.CLEARSPEC_HOME = savedHome;
    if (savedSvc === undefined) delete process.env.CLEARSPEC_SERVICE; else process.env.CLEARSPEC_SERVICE = savedSvc;
    fs.rmSync(home4, { recursive: true, force: true });
  }
}

// Windows background service (src/os-service/windows.mjs). Pure pieces first, then install, start, stop, uninstall and
// state with a fake command runner: nothing real is created, and the schtasks arguments are checked exactly.
{
  const lf = (s) => s.replace(/\r\n/g, "\n");
  const fixture = fs.readFileSync(path.join(here, "fixtures", "windows-task.xml"), "utf8");
  const input = {
    node: "C:\\Program Files\\nodejs\\node.exe",
    entry: "C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\clearspec\\bin\\clearspec.mjs",
    user: "PC\\me",
    launcher: "C:\\Users\\me\\AppData\\Local\\clearspec\\run-hidden.vbs",
  };
  assert.equal(lf(taskXml(input)), lf(fixture), "the task XML matches the fixture");
  assert.equal(utf16Bom("<x/>")[0], 0xff, "the XML is written with a UTF-16 byte order mark");

  // The launcher: a path with a space and a quote, doubled for VBScript, and it reads back the same.
  const weird = { node: "C:\\Program Files\\nodejs\\node.exe", entry: 'C:\\My "Tools"\\clearspec.mjs' };
  const vbs = launcherVbs(weird);
  assert.ok(vbs.includes('WshShell.Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\My ""Tools""\\clearspec.mjs"" daemon", 0, False'), `launcher quoting: ${vbs}`);
  assert.deepEqual(parseLauncher(vbs), { node: weird.node, entry: weird.entry, home: undefined }, "the launcher reads back");
  const withHome = launcherVbs({ ...weird, home: 'C:\\Users\\me\\my "home"' });
  assert.ok(withHome.includes('WshShell.Environment("Process")("CLEARSPEC_HOME") = "C:\\Users\\me\\my ""home"""'), "CLEARSPEC_HOME is set for the launched process");
  assert.equal(parseLauncher(withHome).home, 'C:\\Users\\me\\my "home"', "the home reads back");
  assert.equal(taskName(undefined), "clearspec", "the real task is called clearspec");
  assert.match(taskName("C:\\test-home"), /^clearspec-[0-9a-f]{8}$/, "a test install gets its own task name");

  // A fake runner: records every call and answers from `replies` (a function gets the arguments).
  const fakeRun = (replies) => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      const r = replies[args[0]];
      return typeof r === "function" ? r(args) : (r ?? { status: 0, stdout: "", stderr: "" });
    };
    return { run, calls };
  };
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-win-"));
  try {
    const home = path.join(root, "test-home");
    const localAppData = path.join(root, "LocalAppData");
    const node = process.execPath;
    const entry = input.entry;
    const make = (replies) => {
      const fake = fakeRun(replies);
      return { ...fake, svc: createWindowsService({ run: fake.run, homeDir: home, localAppData, user: "PC\\me" }) };
    };
    const name = taskName(home);
    const launcher = path.join(localAppData, "clearspec", launcherName(home));

    // install: the launcher is written, the XML goes to schtasks as a file, then the temp file is deleted.
    const inst = make({ "/Create": () => ({ status: 0, stdout: "", stderr: "" }) });
    inst.svc.install({ node, entry });
    const createCall = inst.calls.find((c) => c[1] === "/Create");
    assert.deepEqual(createCall.slice(1, 4), ["/Create", "/TN", name], "install: /Create with this task's name");
    assert.equal(createCall[4], "/XML");
    assert.equal(createCall[6], "/F", "install: /F replaces an old task");
    assert.equal(fs.existsSync(createCall[5]), false, "the temp XML is deleted after install");
    const launcherText = fs.readFileSync(launcher).subarray(2).toString("utf16le");
    assert.deepEqual(parseLauncher(launcherText), { node, entry, home }, "install writes the launcher for this node, entry and test home");
    assert.equal(inst.svc.paths.launcher, launcher, "the launcher is in local app data, named for the test home");

    // The XML written for schtasks is the fixture's content (read it while the fake runner sees it).
    let seenXml = null;
    const reading = make({
      "/Create": (args) => { seenXml = fs.readFileSync(args[4]).subarray(2).toString("utf16le"); return { status: 0, stdout: "", stderr: "" }; },
    });
    reading.svc.install({ node, entry });
    assert.equal(lf(seenXml), lf(taskXml({ user: "PC\\me", launcher: reading.svc.paths.launcher })), "install writes the XML as UTF-16");

    // install failure: Task Scheduler's message comes out.
    const bad = make({ "/Create": () => ({ status: 1, stdout: "", stderr: "ERROR: Access is denied." }) });
    assert.throws(() => bad.svc.install({ node, entry }), /Access is denied/, "a refused task throws with the reason");

    // start, stop
    const ctl = make({});
    ctl.svc.start();
    ctl.svc.stop();
    assert.deepEqual(ctl.calls, [["schtasks", "/Run", "/TN", name], ["schtasks", "/End", "/TN", name]], "start and stop use /Run and /End");

    // state: not found, found, broken node, broken launcher.
    const notFound = make({ "/Query": { status: 1, stdout: "", stderr: "ERROR: The system cannot find the file specified." } });
    assert.equal(notFound.svc.state(), "not installed");
    assert.equal(notFound.svc.isInstalled(), false);
    assert.deepEqual(notFound.calls[0], ["schtasks", "/Query", "/TN", name, "/XML"], "state queries the task as XML");

    const xmlFor = (launcherPath) => taskXml({ user: "PC\\me", launcher: launcherPath });
    const found = make({ "/Query": { status: 0, stdout: xmlFor(launcher), stderr: "" } });
    fs.mkdirSync(path.dirname(launcher), { recursive: true });
    fs.writeFileSync(launcher, utf16Bom(launcherVbs({ node, entry })));
    assert.equal(found.svc.state(), "installed", "a task whose node exists is installed");

    const gone = path.join(root, "nvm", "v18", "node.exe");
    fs.writeFileSync(launcher, utf16Bom(launcherVbs({ node: gone, entry })));
    const brokenNode = make({ "/Query": { status: 0, stdout: xmlFor(launcher), stderr: "" } });
    assert.equal(brokenNode.svc.state(), "broken", "a task pointing at a missing node is broken");

    const noLauncher = path.join(root, "missing", "run-hidden.vbs");
    const brokenLauncher = make({ "/Query": { status: 0, stdout: xmlFor(noLauncher), stderr: "" } });
    assert.equal(brokenLauncher.svc.state(), "broken", "a task whose launcher is missing is broken");

    // uninstall: /Delete, then the launcher goes. A task that isn't there is fine.
    fs.writeFileSync(launcher, utf16Bom(launcherVbs({ node, entry })));
    const del = make({});
    del.svc.uninstall();
    assert.deepEqual(del.calls, [["schtasks", "/Delete", "/TN", name, "/F"]], "uninstall uses /Delete /F");
    assert.equal(fs.existsSync(launcher), false, "uninstall removes the launcher");
    const alreadyGone = make({ "/Delete": { status: 1, stdout: "", stderr: "ERROR: The system cannot find the file specified." }, "/Query": { status: 1, stdout: "", stderr: "" } });
    assert.doesNotThrow(() => alreadyGone.svc.uninstall(), "uninstall ignores a task that isn't there");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // The OS service is chosen per platform. CLEARSPEC_SERVICE=fake forces the fake.
  const savedSvc = process.env.CLEARSPEC_SERVICE;
  try {
    process.env.CLEARSPEC_SERVICE = "fake";
    assert.equal((await currentService()).name, "fake", "CLEARSPEC_SERVICE=fake selects the fake");
  } finally {
    if (savedSvc === undefined) delete process.env.CLEARSPEC_SERVICE; else process.env.CLEARSPEC_SERVICE = savedSvc;
  }
}

// macOS (src/os-service/macos.mjs) and Linux (src/os-service/linux.mjs) background services. The pure builders are checked
// against the fixtures; install, start, stop, uninstall and state run with fake command runners and temp folders standing
// in for $HOME. launchctl and systemctl are never run, so this block is the same on every OS.
{
  const lf = (s) => s.replace(/\r\n/g, "\n");
  const fakeRun = (replies, keyOf) => {
    const calls = [];
    const run = (cmd, args) => {
      calls.push([cmd, ...args]);
      const r = replies[keyOf(args)];
      return typeof r === "function" ? r(args) : (r ?? { status: 0, stdout: "", stderr: "" });
    };
    return { run, calls };
  };
  const ok = { status: 0, stdout: "", stderr: "" };
  const fail = (stderr, status = 1) => ({ status, stdout: "", stderr });

  // macOS: the plist against its fixture, then the service against fake launchctl calls.
  const macFixture = fs.readFileSync(path.join(here, "fixtures", "macos-agent.plist"), "utf8");
  const macInput = { node: "/usr/local/bin/node", entry: "/usr/local/lib/node_modules/clearspec/bin/clearspec.mjs", path: "/usr/local/bin:/usr/bin:/bin" };
  assert.equal(lf(plist(macInput)), lf(macFixture), "the plist matches the fixture");
  assert.match(plist({ ...macInput, home: "/Users/me/test home" }), /<key>CLEARSPEC_HOME<\/key>\s*<string>\/Users\/me\/test home<\/string>/, "CLEARSPEC_HOME is in the environment when set");
  assert.match(plist({ ...macInput, entry: "/x/a&b<c>" }), /<string>\/x\/a&amp;b&lt;c&gt;<\/string>/, "plist values are XML-escaped");
  assert.equal(parsePlistNode(macFixture), "/usr/local/bin/node", "the node reads back from the plist");
  assert.equal(agentLabel(undefined), "dev.clearspec.agent", "the real agent is dev.clearspec.agent");
  assert.match(agentLabel("/Users/me/test home"), /^dev\.clearspec\.agent\.[0-9a-f]{8}$/, "a test install gets its own label");

  const macRoot = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-mac-"));
  try {
    const userHome = path.join(macRoot, "home");
    const entry = macInput.entry;
    const node = process.execPath; // exists, so the agent counts as installed
    const make = (replies = {}) => {
      const fake = fakeRun(replies, (args) => args[0]);
      return { ...fake, svc: createMacService({ run: fake.run, homeDir: "", userHome, uid: 501, path: macInput.path }) };
    };
    const plistFile = path.join(userHome, "Library", "LaunchAgents", "dev.clearspec.agent.plist");
    const service = "gui/501/dev.clearspec.agent";

    // install: the plist is written, bootout (not loaded yet is fine), then bootstrap into the user's GUI session.
    const inst = make({ bootout: fail("Boot-out failed: 3: No such process", 3) });
    inst.svc.install({ node, entry });
    assert.deepEqual(inst.calls, [
      ["launchctl", "bootout", service],
      ["launchctl", "bootstrap", "gui/501", plistFile],
    ], "install: bootout, then bootstrap");
    assert.equal(fs.readFileSync(plistFile, "utf8"), plist({ node, entry, path: macInput.path }), "install writes the plist for this node and entry");
    if (process.platform !== "win32") assert.equal(fs.statSync(plistFile).mode & 0o777, 0o644, "the plist is mode 0644");
    assert.throws(() => make({ bootstrap: fail("Bootstrap failed: 5: Input/output error", 5) }).svc.install({ node, entry }), /Input\/output error/, "a plist launchctl refuses throws with its reason");

    // start: loads the agent again (already loaded is fine), then kickstarts it. A kickstart that fails throws.
    const ctl = make({});
    ctl.svc.start();
    assert.deepEqual(ctl.calls, [
      ["launchctl", "bootstrap", "gui/501", plistFile],
      ["launchctl", "kickstart", service],
    ], "start: bootstrap, then kickstart");
    assert.throws(() => make({ kickstart: fail("Could not find service", 113) }).svc.start(), /Could not find service/, "start throws when kickstart fails");

    // stop: unloads the agent with bootout (a killed KeepAlive agent would come straight back).
    const stopper = make({});
    stopper.svc.stop();
    assert.deepEqual(stopper.calls, [["launchctl", "bootout", service]], "stop uses bootout, not kill");

    // uninstall: bootout (not loaded is fine), then the plist goes.
    fs.mkdirSync(path.dirname(plistFile), { recursive: true });
    fs.writeFileSync(plistFile, "x");
    const del = make({});
    del.svc.uninstall();
    assert.deepEqual(del.calls, [["launchctl", "bootout", service]], "uninstall uses bootout");
    assert.equal(fs.existsSync(plistFile), false, "uninstall deletes the plist");
    fs.writeFileSync(plistFile, "x");
    const notLoaded = make({ bootout: fail("Could not find service", 113), print: fail("Could not find service", 113) });
    assert.doesNotThrow(() => notLoaded.svc.uninstall(), "uninstall ignores an agent that isn't loaded");
    assert.equal(fs.existsSync(plistFile), false, "uninstall still deletes the plist when the agent wasn't loaded");
    fs.writeFileSync(plistFile, "x");
    assert.throws(() => make({ bootout: fail("Input/output error", 5), print: ok }).svc.uninstall(), /Input\/output error/, "uninstall throws when the agent is still loaded");
    fs.rmSync(plistFile, { force: true });

    // state: no plist, a plist whose node exists, a plist whose node is gone. State never runs launchctl.
    const st = make({});
    assert.equal(st.svc.state(), "not installed", "no plist: not installed");
    assert.equal(st.svc.isInstalled(), false);
    fs.writeFileSync(plistFile, plist({ node, entry, path: macInput.path }));
    assert.equal(make({}).svc.state(), "installed", "a plist whose node exists is installed");
    fs.writeFileSync(plistFile, plist({ node: path.join(macRoot, "nvm", "v18", "bin", "node"), entry, path: macInput.path }));
    assert.equal(make({}).svc.state(), "broken", "a plist whose node is missing is broken");
    assert.equal(st.calls.length, 0, "state runs no launchctl");

    // login's notices: what macOS will show, and the Documents, Desktop and Downloads permission.
    assert.ok(st.svc.loginNotice.some((l) => /"Background item added"/.test(l)), "login says macOS will show Background item added");
    assert.ok(st.svc.loginNotice.some((l) => /Documents, Desktop or Downloads/.test(l)), "login says macOS may ask about Documents, Desktop or Downloads");
    assert.match(createMacService({ homeDir: "/tmp/x", userHome, uid: 501 }).paths.label, /^dev\.clearspec\.agent\.[0-9a-f]{8}$/, "a test install has its own label");
  } finally {
    fs.rmSync(macRoot, { recursive: true, force: true });
  }

  // Linux: the unit against its fixture, then install, linger, start, stop, uninstall and state with a fake systemctl.
  const linuxFixture = fs.readFileSync(path.join(here, "fixtures", "linux-clearspec.service"), "utf8");
  const linuxInput = { node: "/home/me/.nvm/versions/node/v22.0.0/bin/node", entry: macInput.entry, path: macInput.path };
  assert.equal(lf(unitFile(linuxInput)), lf(linuxFixture), "the unit file matches the fixture");
  assert.equal(parseUnitNode(linuxFixture), linuxInput.node, "the node reads back from the unit");
  assert.match(unitFile({ ...linuxInput, home: "/home/me/test home" }), /^Environment="CLEARSPEC_HOME=\/home\/me\/test home"$/m, "CLEARSPEC_HOME is set when given, quoted for the space");
  const weird = unitFile({ ...linuxInput, node: "/opt/100%/node", entry: 'C:\\My "Tools"/clearspec.mjs' });
  assert.ok(weird.includes('ExecStart="/opt/100%%/node" "C:\\\\My \\"Tools\\"/clearspec.mjs" daemon'), `ExecStart quoting: ${weird}`);
  assert.equal(parseUnitNode(weird), "/opt/100%/node", "the escaped node reads back");
  assert.equal(unitName(undefined), "clearspec.service", "the real unit is clearspec.service");
  assert.match(unitName("/home/me/test"), /^clearspec-[0-9a-f]{8}\.service$/, "a test install gets its own unit");

  const linRoot = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-linux-"));
  try {
    const userHome = path.join(linRoot, "home");
    const unitPath = path.join(userHome, ".config", "systemd", "user", "clearspec.service");
    const node = process.execPath;
    const entry = linuxInput.entry;
    const systemctlKey = (args) => (args[0] === "--user" ? args[1] : args[0]); // "show-environment", "enable", "start", ...
    const make = (replies = {}, extra = {}) => {
      const fake = fakeRun(replies, systemctlKey);
      const logs = [];
      const svc = createLinuxService({
        run: fake.run, homeDir: "", userHome, user: "me", path: linuxInput.path, env: {}, stdinIsTTY: false,
        log: (line) => logs.push(line), ask: async () => { throw new Error("the linger question should not be asked"); }, ...extra,
      });
      return { ...fake, svc, logs };
    };
    const reset = () => fs.rmSync(unitPath, { force: true });
    const yes = { "show-environment": ok, enable: ok, "enable-linger": ok };

    // no user systemd: login gets the foreground message, and nothing is written or enabled.
    reset();
    const none = make({ "show-environment": fail("Failed to connect to bus: No medium found", 1) });
    await assert.rejects(none.svc.install({ node, entry, linger: "yes" }), (err) => err.foreground === true
      && err.message === "This system has no user service manager (systemd --user). Run `clearspec daemon` in a terminal (or under your own process manager) to stay connected.", "no user systemd gives the foreground message");
    assert.deepEqual(none.calls, [["systemctl", "--user", "show-environment"]], "no user systemd: nothing else is run");
    assert.equal(fs.existsSync(unitPath), false, "no user systemd: no unit is written");

    // install with linger answered yes: the unit is written, reloaded, enabled and started, then linger is turned on.
    reset();
    const inst = make(yes);
    await inst.svc.install({ node, entry, linger: "yes" });
    assert.deepEqual(inst.calls, [
      ["systemctl", "--user", "show-environment"],
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "enable", "--now", "clearspec.service"],
      ["loginctl", "enable-linger", "me"],
    ], "install: reload, enable --now, then enable-linger");
    assert.equal(fs.readFileSync(unitPath, "utf8"), unitFile({ node, entry, path: linuxInput.path }), "install writes the unit for this node and entry");

    // The linger answers: flag no, no TTY with a display, no TTY without a display, a prompt answered n, a prompt left blank.
    reset();
    const flagNo = make(yes);
    await flagNo.svc.install({ node, entry, linger: "no" });
    assert.equal(flagNo.calls.some((c) => c[0] === "loginctl"), false, "--no-linger: no linger, no question");

    reset();
    const noTtyDisplay = make(yes, { env: { DISPLAY: ":0" } });
    await noTtyDisplay.svc.install({ node, entry });
    assert.equal(noTtyDisplay.calls.some((c) => c[0] === "loginctl"), false, "no terminal with a display: default no linger");

    reset();
    const noTtyNoDisplay = make(yes, { env: {} });
    await noTtyNoDisplay.svc.install({ node, entry });
    assert.deepEqual(noTtyNoDisplay.calls.at(-1), ["loginctl", "enable-linger", "me"], "no terminal without a display: default linger");

    reset();
    const questions = [];
    const answerN = make(yes, { env: {}, stdinIsTTY: true, ask: async (q) => { questions.push(q); return "n"; } });
    await answerN.svc.install({ node, entry });
    assert.equal(answerN.calls.some((c) => c[0] === "loginctl"), false, "the prompt answered n: no linger");
    assert.match(questions[0], /Keep clearspec running when you're logged out\? \[Y\/n\]/, "the prompt asks the question with yes as the default (no display)");

    reset();
    const blankWithDisplay = make(yes, { env: { WAYLAND_DISPLAY: "wayland-0" }, stdinIsTTY: true, ask: async () => "" });
    await blankWithDisplay.svc.install({ node, entry });
    assert.equal(blankWithDisplay.calls.some((c) => c[0] === "loginctl"), false, "a blank answer with a display takes the default, no");

    // enable-linger fails: the manual command is printed and install still succeeds.
    reset();
    const noPolkit = make({ ...yes, "enable-linger": fail("Failed to enable linger: Interactive authentication required.") });
    await noPolkit.svc.install({ node, entry, linger: "yes" });
    assert.ok(noPolkit.logs.some((l) => l.includes("sudo loginctl enable-linger me")), "a failing enable-linger prints the sudo command");
    assert.ok(fs.existsSync(unitPath), "the unit is still installed when linger fails");

    // start, stop: systemctl --user start and stop of the unit.
    const ctl = make({});
    ctl.svc.start();
    ctl.svc.stop();
    assert.deepEqual(ctl.calls, [
      ["systemctl", "--user", "start", "clearspec.service"],
      ["systemctl", "--user", "stop", "clearspec.service"],
    ], "start and stop use systemctl --user");
    assert.throws(() => make({ start: fail("Unit not found.") }).svc.start(), /Unit not found/, "start throws when systemd can't start the unit");

    // uninstall: disable, delete the unit, reload, and stop last (on revoke the stop ends the service itself). Linger is left alone.
    const del = make({});
    del.svc.uninstall();
    assert.deepEqual(del.calls, [
      ["systemctl", "--user", "disable", "clearspec.service"],
      ["systemctl", "--user", "daemon-reload"],
      ["systemctl", "--user", "stop", "clearspec.service"],
    ], "uninstall: disable, daemon-reload, then stop");
    assert.equal(fs.existsSync(unitPath), false, "uninstall deletes the unit");

    // state: no unit, a unit whose node exists, a unit whose node is gone.
    const st = make({});
    assert.equal(st.svc.state(), "not installed", "no unit: not installed");
    assert.equal(st.svc.isInstalled(), false);
    fs.mkdirSync(path.dirname(unitPath), { recursive: true });
    fs.writeFileSync(unitPath, unitFile({ node, entry, path: linuxInput.path }));
    assert.equal(make({}).svc.state(), "installed", "a unit whose node exists is installed");
    fs.writeFileSync(unitPath, unitFile({ node: path.join(linRoot, "nvm", "v18", "bin", "node"), entry, path: linuxInput.path }));
    assert.equal(make({}).svc.state(), "broken", "a unit whose node is missing is broken");
    assert.equal(st.calls.length, 0, "state runs no systemctl");
  } finally {
    fs.rmSync(linRoot, { recursive: true, force: true });
  }
}

// Ticket 14: where clearspec runs from, the copy for npx, the Node and entry records, and the service step's order.
{
  assert.equal(BROKEN_NOTE, "Service points at a Node that no longer exists, run `clearspec login` to repair", "the broken note's wording");
  const kinds = [
    ["C:\\Users\\me\\AppData\\Local\\npm-cache\\_npx\\1a2b3c\\node_modules\\clearspec\\bin\\clearspec.mjs", "npx"],
    ["C:/Users/me/AppData/Local/npm-cache/_NPX/1a2b3c/node_modules/clearspec/bin/clearspec.mjs", "npx"],
    ["/Users/me/.npm/_npx/9f8e7d/node_modules/clearspec/bin/clearspec.mjs", "npx"],
    ["/home/me/.npm/_npx/9f8e7d/node_modules/clearspec/bin/clearspec.mjs", "npx"],
    ["C:\\Users\\me\\AppData\\Roaming\\npm\\node_modules\\clearspec\\bin\\clearspec.mjs", "global"],
    ["/usr/local/lib/node_modules/clearspec/bin/clearspec.mjs", "global"],
    ["/home/me/.nvm/versions/node/v22.0.0/lib/node_modules/clearspec/bin/clearspec.mjs", "global"],
    ["D:\\workspace\\clearspec\\cli-app\\bin\\clearspec.mjs", "local"],
    ["/home/me/src/clearspec/cli-app/bin/clearspec.mjs", "local"],
  ];
  for (const [p, want] of kinds) assert.equal(installKind(p), want, `installKind(${p})`);
  assert.equal(installKind("/opt/tools/npm/bin/clearspec.mjs", { globalPrefix: "/opt/tools/npm/" }), "global", "a path under the npm global prefix is global");
  assert.equal(installKind("/opt/tools/npm/_npx/x/node_modules/clearspec/bin/clearspec.mjs", { globalPrefix: "/opt/tools/npm" }), "npx", "the npx cache wins over the prefix");

  // The service step: a broken service is stopped, reinstalled with this Node, then started. Nothing real runs.
  const want = path.join("/home/me/.clearspec/app/node_modules/clearspec/bin/clearspec.mjs");
  const stepCalls = [];
  const stepStop = async () => { stepCalls.push(["stop"]); };
  const stepStart = async () => { stepCalls.push(["start"]); return "started"; };
  const fakeSvc = (state, recorded, installFails = false) => ({
    state: () => state,
    isInstalled: () => true,
    recorded: () => recorded,
    install: async (opts) => {
      stepCalls.push(["install", opts.node, opts.entry]);
      if (installFails) throw new Error("no");
    },
  });
  const brokenSvc = fakeSvc("broken", { node: "/home/me/.nvm/v18/bin/node", entry: want });
  assert.equal(await serviceStep(brokenSvc, { node: process.execPath, entry: want, stop: stepStop, start: stepStart }), "started");
  assert.deepEqual(stepCalls, [["stop"], ["install", process.execPath, want], ["start"]], "a broken service: stop, install with this Node, start");

  stepCalls.length = 0;
  const healthy = fakeSvc("installed", { node: process.execPath, entry: want });
  await serviceStep(healthy, { node: process.execPath, entry: want, stop: stepStop, start: stepStart });
  assert.deepEqual(stepCalls, [["start"]], "a service that already runs this Node and entry is left running");

  stepCalls.length = 0;
  await serviceStep(fakeSvc("installed", { node: "/old/node", entry: want }), { node: process.execPath, entry: want, stop: stepStop, start: stepStart });
  assert.deepEqual(stepCalls, [["stop"], ["install", process.execPath, want], ["start"]], "a different recorded Node is repaired the same way");

  stepCalls.length = 0;
  await serviceStep(fakeSvc("installed", { node: "/old/node", entry: want }), { node: process.execPath, entry: want, alreadyStopped: true, stop: stepStop, start: stepStart });
  assert.deepEqual(stepCalls, [["install", process.execPath, want], ["start"]], "a service stopped before a copy swap is not stopped twice");

  stepCalls.length = 0;
  await assert.rejects(serviceStep(fakeSvc("broken", null, true), { node: process.execPath, entry: want, stop: stepStop, start: stepStart }), (err) => err.installFailed === true, "an install failure is marked");
  assert.deepEqual(stepCalls, [["stop"], ["install", process.execPath, want]], "no start after a failed install");

  // The npx copy. A fake npx folder: _npx/abc/node_modules holds clearspec and its dependency, as npm lays them out.
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-npx-"));
  try {
    const npxModules = path.join(root, "_npx", "abc", "node_modules");
    const pkgRoot = path.join(npxModules, "clearspec");
    const writePkg = (version, extra = {}) => {
      fs.mkdirSync(path.join(pkgRoot, "bin"), { recursive: true });
      fs.mkdirSync(path.join(pkgRoot, "src"), { recursive: true });
      fs.writeFileSync(path.join(pkgRoot, "package.json"), JSON.stringify({ name: "clearspec", version, bin: { clearspec: "bin/clearspec.mjs" }, ...extra }, null, 2));
      fs.writeFileSync(path.join(pkgRoot, "bin", "clearspec.mjs"), `// clearspec ${version}\n`);
      fs.writeFileSync(path.join(pkgRoot, "src", "x.mjs"), "export const x = 1;\n");
    };
    writePkg("0.3.0");
    fs.mkdirSync(path.join(npxModules, "dep"), { recursive: true });
    fs.writeFileSync(path.join(npxModules, "dep", "index.js"), "module.exports = 1;\n");
    fs.mkdirSync(path.join(npxModules, ".bin"), { recursive: true });
    fs.writeFileSync(path.join(npxModules, ".bin", "clearspec"), "shim\n");

    const home = path.join(root, "home");
    const app = path.join(home, "app");
    const appVersion = () => JSON.parse(fs.readFileSync(path.join(app, "node_modules", "clearspec", "package.json"), "utf8")).version;
    let swaps = 0;
    const countSwap = () => { swaps += 1; };

    // First run: copies, the entry is the copy's bin, beforeSwap runs once.
    const entry = await copyServiceApp({ packageRoot: pkgRoot, home, beforeSwap: countSwap });
    assert.equal(entry, path.join(app, "node_modules", "clearspec", "bin", "clearspec.mjs"), "the entry is the copy's bin");
    assert.equal(swaps, 1, "beforeSwap runs once for a fresh copy");
    assert.ok(fs.existsSync(path.join(app, "node_modules", "clearspec", "src", "x.mjs")), "the package's files are copied");
    assert.ok(fs.existsSync(path.join(app, "node_modules", "dep", "index.js")), "the dependencies are copied");
    assert.equal(fs.existsSync(path.join(app, "node_modules", ".bin")), false, "the .bin shims are not copied");

    // Same version and same package.json: skipped (no copy, no stop).
    assert.equal(await copyServiceApp({ packageRoot: pkgRoot, home, beforeSwap: countSwap }), entry);
    assert.equal(swaps, 1, "the same version is skipped");

    // A newer version replaces the copy and leaves no app.new or app.old behind.
    writePkg("0.4.0");
    await copyServiceApp({ packageRoot: pkgRoot, home, beforeSwap: countSwap });
    assert.equal(swaps, 2, "a bumped version re-copies");
    assert.equal(appVersion(), "0.4.0", "the copy now holds the new version");
    assert.equal(fs.existsSync(path.join(home, "app.new")), false, "no app.new is left");
    assert.equal(fs.existsSync(path.join(home, "app.old")), false, "no app.old is left");

    // Same version but other content: the hash differs, so it re-copies.
    writePkg("0.4.0", { description: "changed" });
    await copyServiceApp({ packageRoot: pkgRoot, home, beforeSwap: countSwap });
    assert.equal(swaps, 3, "same version with other package.json content re-copies");

    // A failing stop before the swap leaves the old copy in place and no app.new.
    writePkg("0.5.0");
    await assert.rejects(copyServiceApp({ packageRoot: pkgRoot, home, beforeSwap: () => { throw new Error("stop failed"); } }), /stop failed/);
    assert.equal(appVersion(), "0.4.0", "a failed stop leaves the old copy");
    assert.equal(fs.existsSync(path.join(home, "app.new")), false, "a failed stop leaves no app.new");

    // serviceEntry from the npx path copies; from anywhere else it is the bin itself, with no copy.
    assert.equal(await serviceEntry({ binPath: path.join(pkgRoot, "bin", "clearspec.mjs"), home, beforeSwap: countSwap }), entry, "serviceEntry from npx returns the copy");
    assert.equal(appVersion(), "0.5.0", "serviceEntry copied the new version");
    assert.equal(swaps, 4, "serviceEntry stopped the service once for the swap");
    const localBin = "/home/me/src/clearspec/cli-app/bin/clearspec.mjs";
    assert.equal(await serviceEntry({ binPath: localBin, home, beforeSwap: countSwap }), localBin, "a checkout runs its own bin");
    assert.equal(swaps, 4, "a checkout copies nothing");

    // The npx cache can go: the copy keeps working.
    fs.rmSync(path.join(root, "_npx"), { recursive: true, force: true });
    assert.ok(fs.existsSync(entry), "deleting the npx cache leaves the copy's entry");
    assert.ok(fs.existsSync(path.join(app, "node_modules", "dep", "index.js")), "and its dependencies");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }

  // recorded(): what each OS service runs, read back from its own file (no real service is touched).
  const recRoot = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-rec-"));
  try {
    const rec = { node: process.execPath, entry: want };
    // Windows: the task's launcher.
    const localAppData = path.join(recRoot, "LocalAppData");
    const winHome = path.join(recRoot, "win-home");
    const winLauncher = path.join(localAppData, "clearspec", launcherName(winHome));
    fs.mkdirSync(path.dirname(winLauncher), { recursive: true });
    fs.writeFileSync(winLauncher, utf16Bom(launcherVbs(rec)));
    const winSvc = createWindowsService({ run: () => ({ status: 0, stdout: taskXml({ user: "PC\\me", launcher: winLauncher }), stderr: "" }), homeDir: winHome, localAppData, user: "PC\\me" });
    assert.deepEqual(winSvc.recorded(), rec, "windows: recorded() reads the launcher's node and entry");
    fs.rmSync(winLauncher);
    assert.equal(winSvc.recorded(), null, "windows: no launcher, nothing recorded");

    // macOS: the plist's ProgramArguments.
    const macSvc = createMacService({ run: () => ({ status: 0, stdout: "", stderr: "" }), homeDir: "", userHome: recRoot, uid: 501, path: "/usr/bin" });
    assert.equal(macSvc.recorded(), null, "macos: no plist, nothing recorded");
    fs.mkdirSync(path.join(recRoot, "Library", "LaunchAgents"), { recursive: true });
    fs.writeFileSync(path.join(recRoot, "Library", "LaunchAgents", "dev.clearspec.agent.plist"), plist({ ...rec, entry: want, path: "/usr/bin" }));
    assert.deepEqual(macSvc.recorded(), rec, "macos: recorded() reads the node and entry");

    // Linux: the unit's ExecStart.
    const linSvc = createLinuxService({ run: () => ({ status: 0, stdout: "", stderr: "" }), homeDir: "", userHome: recRoot, user: "me", path: "/usr/bin", env: {}, stdinIsTTY: false, log: () => {} });
    assert.equal(linSvc.recorded(), null, "linux: no unit, nothing recorded");
    fs.mkdirSync(path.join(recRoot, ".config", "systemd", "user"), { recursive: true });
    fs.writeFileSync(path.join(recRoot, ".config", "systemd", "user", "clearspec.service"), unitFile({ ...rec, entry: want, path: "/usr/bin" }));
    assert.deepEqual(linSvc.recorded(), rec, "linux: recorded() reads the node and entry");
  } finally {
    fs.rmSync(recRoot, { recursive: true, force: true });
  }
}

console.log("smoke: ok (browser sign-in, registry, engine, ACP adapter, ask_user bridge, open and partly answered rounds, chat fallback, setup, outputs, attachments, skill install, restore points, git panel, device keys and files)");
process.exit(0);
