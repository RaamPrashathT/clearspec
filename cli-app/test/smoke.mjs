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
assert.ok(formatAnswers(qs, { "A?": "Please explain this question first, with an example." }).includes("Explain first"));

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

console.log("smoke: ok (registry, engine, ACP adapter, ask_user bridge, open and partly answered rounds, chat fallback, setup, outputs, attachments, skill install)");
process.exit(0);
