// The local engine: a headless HTTP + WebSocket server on 127.0.0.1, driven only by `clearspec daemon`
// (src/remote.mjs). There is no UI here; the UI is the hosted web app. Every call needs the launch token.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocketServer } from "ws";
import { describeAgents, getAgent, splitCommand, launchCommand, which } from "./agents.mjs";
import { pickFolder } from "./folder-picker.mjs";
import { claudeInfo, acpInfo, copilotInfo } from "./agent-info.mjs";
import { Session } from "./session.mjs";
import { ClaudeSdkAdapter } from "./adapters/claude-sdk.mjs";
import { AcpAdapter } from "./adapters/acp.mjs";
import { CopilotSdkAdapter } from "./adapters/copilot-sdk.mjs";
import { installSkills, bundledSkills } from "./install-skills.mjs";
import { searchSkills, previewSkill, installSkill, listInstalledSkills } from "./skills-registry.mjs";
import { gitOp } from "./git.mjs";
import { buildMap, ignoreMap } from "./graphify.mjs";

/** What runs when the developer picks nothing (the Pocock skills clearspec vendors). */
export const DEFAULT_SLOTS = { interview: "grill-with-docs", spec: "to-spec", addons: [] };

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

export function resolveSkillDir(explicit) {
  const candidates = [
    explicit,
    process.env.CLEARSPEC_SKILL_DIR,
    // A checkout of this repo wins over the bundled copy, which goes stale until the next `npm run sync-skill`.
    path.join(ROOT, "..", "skills", "clearspec"),
    path.join(ROOT, "skill"),        // bundled copy (npm run sync-skill), the only one in the published package
  ].filter(Boolean);
  return candidates.find((d) => fs.existsSync(path.join(d, "SKILL.md"))) ?? null;
}

const PHASES = ["interview", "spec", "mockups"];
const SKILL_NAME = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

/**
 * The skills that fill each step of this run: { interview, spec, addons: [{ skill, phase }] }. Missing values get the
 * defaults. Every skill must be installed in the project (or be one clearspec just installed), so the agent can read it.
 */
export function resolveSlots(raw, projectDir, conductorDir) {
  const r = raw && typeof raw === "object" ? raw : {};
  const pick = (v, d) => (typeof v === "string" && v.trim() ? v.trim() : d);
  const slots = {
    interview: pick(r.interview, DEFAULT_SLOTS.interview),
    spec: pick(r.spec, DEFAULT_SLOTS.spec),
    addons: (Array.isArray(r.addons) ? r.addons : []).slice(0, 8)
      .map((a) => ({ skill: pick(a?.skill, ""), phase: PHASES.includes(a?.phase) ? a.phase : "mockups" }))
      .filter((a) => a.skill),
  };
  const dirs = [".claude/skills", ".agents/skills"].map((d) => path.join(projectDir, d));
  // The conductor's own folder sits next to the skills it installed; the bundled vendor copy is the last resort.
  const vendor = path.join(conductorDir, "vendor", "mattpocock");
  const found = (n) => dirs.some((d) => fs.existsSync(path.join(d, n, "SKILL.md"))) || fs.existsSync(path.join(vendor, n, "SKILL.md"));
  for (const n of [slots.interview, slots.spec, ...slots.addons.map((a) => a.skill)]) {
    if (!SKILL_NAME.test(n) || n === "clearspec") throw new Error(`"${n}" isn't a skill name clearspec can use.`);
    if (!found(n)) throw new Error(`The skill "${n}" isn't installed in this project. Install it from the Skills panel, or pick another.`);
  }
  return slots;
}

export function startServer({ port = 0, skillDir, defaultProject = process.cwd(), token: fixedToken, trustFile = null } = {}) {
  const token = fixedToken || randomBytes(18).toString("base64url");
  const sessions = new Map();

  // Folders this helper serves, for the environment git panel (POST /api/env-git): the default project, every folder a
  // run started in, and every folder picked in this computer's own folder dialog. Kept in trustFile (if given) so
  // they survive a restart. The cloud's word alone never adds a folder.
  const real = (d) => { try { const r = fs.realpathSync.native(path.resolve(String(d))); return fs.statSync(r).isDirectory() ? r : null; } catch { return null; } };
  const key = (d) => (process.platform === "win32" ? d.toLowerCase() : d);
  const trusted = new Map(); // key → realpath
  const trust = (d, save = true) => {
    const r = real(d);
    if (!r || trusted.has(key(r))) return;
    trusted.set(key(r), r);
    if (save && trustFile) {
      try { fs.mkdirSync(path.dirname(trustFile), { recursive: true }); fs.writeFileSync(trustFile, JSON.stringify([...trusted.values()], null, 2), { mode: 0o600 }); } catch {}
    }
  };
  if (trustFile) { try { for (const d of JSON.parse(fs.readFileSync(trustFile, "utf8"))) trust(d, false); } catch {} }
  trust(defaultProject, false);

  const tokenOk = (t) => {
    if (!t) return false;
    const a = Buffer.from(String(t)), b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  const authed = (req) => tokenOk(req.headers["x-clearspec-token"]);

  const send = (res, code, body) => {
    res.writeHead(code, { "content-type": "application/json", "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  };
  const readJson = (req, max = 2e6) => new Promise((resolve, reject) => {
    let data = "";
    req.on("data", (c) => { data += c; if (data.length > max) req.destroy(); });
    req.on("end", () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
  });

  /** Which agent, folder and launch command a request means. Shared by run start and the info probe. */
  function resolveTarget(body) {
    const agent = getAgent(body.agentId);
    if (!agent) throw new Error("Choose an agent.");
    const projectDir = path.resolve(String(body.projectDir || defaultProject));
    if (!fs.existsSync(projectDir) || !fs.statSync(projectDir).isDirectory()) throw new Error(`Folder not found: ${projectDir}`);
    let command = null, args = [];
    if (agent.id === "custom") {
      const parts = splitCommand(String(body.customCommand ?? ""));
      if (!parts.length) throw new Error("Enter the agent's ACP launch command.");
      [command, ...args] = parts;
    } else if (agent.kind !== "claude-sdk") {
      ({ command, args } = launchCommand(agent));
    }
    return { agent, projectDir, command, args };
  }

  function createSession(body) {
    const { agent, projectDir, command, args } = resolveTarget(body);
    const idea = String(body.idea ?? "").trim();
    const seed = String(body.seed ?? "").trim();
    if (!idea && !seed) throw new Error("Describe the idea first.");

    const s = new Session({ agent, authMode: "cli", projectDir, idea, seed, model: String(body.model ?? ""), effort: String(body.effort ?? ""), budgetUsd: Number(body.budgetUsd) || 0 });
    // The idea is the first chat message, so the run reads like a conversation from the start.
    if (idea) s.emitEvent({ type: "text", role: "user", id: "idea", text: idea });
    // Install the conductor and the skills it runs into the project; the run reads the project's copy.
    let runDir = skillDir;
    try {
      const r = installSkills(projectDir, skillDir);
      runDir = r.runDir;
      s.emitEvent({ type: "skills", installed: r.installed, refreshed: r.refreshed, kept: r.kept, current: r.current });
    } catch (err) {
      s.emitEvent({ type: "notice", severity: "warning", title: "Couldn't install the skills into the project", description: `${err.message}
Using the copy bundled with clearspec.` });
    }
    try { s.slots = resolveSlots(body.slots, projectDir, runDir); }
    catch (err) { s.dispose?.(); throw err; }
    s.emitEvent({ type: "slots", ...s.slots });
    s.startSetup();
    s.launch = { agent, command, args, runDir };
    s.started = new Promise((resolve) => { s.onLaunch = resolve; }); // messages sent before the agent exists wait for it
    sessions.set(s.id, s);
    trust(projectDir);
    // With attachments coming (§6), hold the kickoff until the first one is saved or 30 s pass (a 6 MB upload goes browser → cloud → this computer).
    const hold = Number(body.attachments) > 0
      ? new Promise((resolve) => { const t = setTimeout(resolve, 30_000); s.attachedOnce = () => { clearTimeout(t); resolve(); }; })
      : Promise.resolve();
    // The codebase map, built alongside; the agent starts once it is ready (or failed, or 2 min passed).
    const map = prepareMap(s);
    // The first restore point is the project before the agent touches anything.
    hold.then(() => s.openSnapshots()).then(() => s.snapshot("idea"))
      .catch(() => {}) // no restore points is no reason not to start
      .then(() => map)
      .then(() => { if (!s.closed) launch(s); })
      .catch((err) => { s.emitEvent({ type: "error", message: err.message }); s.setState("error", err.message); });
    return s;
  }

  /** Build or refresh graphify-out/ and set s.map = { command } when the agent can use it. Never fails the run. */
  async function prepareMap(s) {
    const r = await buildMap(s.projectDir);
    if (r.status === "ready") {
      s.map = { command: r.command };
      try { ignoreMap(s.projectDir); } catch { /* a read-only .gitignore is no reason to drop the map */ }
      s.emitEvent({ type: "text", role: "system", id: "map", notice: "info", text: `Codebase map ready: ${r.nodes} parts mapped in ${(r.ms / 1000).toFixed(1)} s. The agent asks it before reading files.` });
    } else if (r.reason === "no-python") {
      s.emitEvent({ type: "notice", severity: "warning", title: "Codebase map is off", description: "It needs Python 3.11+ with uv (or graphify installed), which this computer doesn't have. The run works without it; the agent just reads files directly.\nInstall uv from https://docs.astral.sh/uv/ to turn it on." });
    } else if (r.status === "failed") {
      s.emitEvent({ type: "notice", severity: "warning", title: "Couldn't build the codebase map", description: `${r.reason}\nThe run goes on without it.` });
    }
  }

  /** Make the run's agent and start it. Each agent gets its own view of the session, so one retired by a rewind goes quiet. */
  function launch(s) {
    const { agent, command, args, runDir } = s.launch;
    const appUrl = `http://127.0.0.1:${server.address().port}`;
    const make = (kind) => {
      const view = s.agentView();
      if (kind === "claude-sdk") return new ClaudeSdkAdapter(view, { skillDir: runDir });
      if (kind === "copilot-sdk") return new CopilotSdkAdapter(view, { skillDir: runDir });
      return new AcpAdapter(view, { skillDir: runDir, command, args, appUrl, token });
    };
    const failed = (err) => { s.emitEvent({ type: "error", message: err.message }); s.setState("error", err.message); };
    s.adapter = make(agent.kind);
    s.onLaunch?.();
    const restore = s.restore; // read by start(); kept for the ACP fallback below
    s.adapter.start().catch((err) => {
      // Copilot without its SDK: fall back to the Copilot CLI over ACP, if that is installed.
      if (err.sdkUnavailable && agent.kind === "copilot-sdk" && which(command)) {
        s.emitEvent({ type: "text", role: "system", id: "fallback", text: "The Copilot SDK isn't available here; using the Copilot CLI over ACP instead." });
        s.restore = restore;
        s.adapter = make("acp");
        s.adapter.start().catch(failed);
      } else failed(err);
    });
  }

  /** A message the developer typed: show it, save a restore point, then hand it to the agent. */
  async function userMessage(s, text) {
    const id = `u${Date.now()}`;
    s.emitEvent({ type: "text", role: "user", id, text });
    await s.snapshot(id);
    if (!s.adapter && !s.restore) await s.started;
    const r = s.restore;
    if (!r) return s.adapter.sendUser(text, id);
    // First message after a rewind: it starts the new agent.
    if (r.fresh) { s.idea = text; s.restore = null; s.marks.set(id, "fresh"); }
    else { r.text = text; s.marks.set(id, r.resume ?? null); }
    s.setState("starting");
    launch(s);
  }

  /**
   * Restore the run to just before message `id`: files back to that point (installed skills stay), the chat cut there,
   * and a new agent that starts from there with the next message. `text`, if given, is sent as that message (Edit).
   */
  async function rewind(s, id, text) {
    const live = s.liveEvents();
    if (!live.some((e) => e.type === "text" && e.role === "user" && e.id === id)) throw new Error("That message isn't in this run any more.");
    if (!s.launch) throw new Error("This run can't be restored.");
    const mark = s.marks.get(id);
    const fresh = id === "idea" || mark === "fresh";
    const transcript = fresh ? "" : s.transcriptBefore(id);
    // Retire the agent first, so nothing it still says lands in the restored chat.
    const old = s.adapter;
    old?.s?.retire?.();
    s.cancelPending();
    try { old?.stop?.(); } catch {}
    let files = null, problem = "";
    const tree = s.snaps.get(id);
    if (s.snapper && tree) {
      try { files = (await s.snapper.restore(tree)).files; }
      catch (err) { problem = err.message; }
    }
    s.emitEvent({ type: "rewind", to: id, files });
    const n = files?.length ?? 0;
    s.emitEvent({
      type: "text", role: "system", id: `r${Date.now()}`,
      text: problem ? `Restored the conversation, but couldn't undo the file changes: ${problem}`
        : files ? `Restored to before that message. ${n ? `Undid changes to ${n} file${n === 1 ? "" : "s"}` : "No files had changed"}; installed skills were kept.`
        : !s.snapper ? "Restored the conversation. Files weren't changed: restore points need git installed on this computer."
        : "Restored the conversation. There was no restore point for that message, so files weren't changed.",
    });
    s.restore = fresh ? { fresh: true } : { transcript, resume: mark && mark !== "fresh" ? mark : null };
    s.refreshOutputs();
    s.setState("idle", "Restored");
    if (text) await userMessage(s, text);
  }

  const server = http.createServer(async (req, res) => {
    const p = new URL(req.url, "http://x").pathname;
    try {
      // Bridge from the injected MCP server (ask_user).
      if (p === "/internal/ask" && req.method === "POST") {
        if (!authed(req)) return send(res, 401, { error: "token" });
        const body = await readJson(req);
        const s = sessions.get(body.session);
        if (!s || !s.adapter?.askFromAgent) return send(res, 404, { error: "session" });
        s.adapter.askFromAgent(body.questions);
        return send(res, 200, { ok: true });
      }

      if (!authed(req)) return send(res, 401, { error: "unauthorized" });

      if (p === "/api/config") {
        const body = req.method === "POST" ? await readJson(req) : {};
        return send(res, 200, { skillDir, defaultProject, agents: await describeAgents({ fresh: Boolean(body.fresh) }) });
      }
      if (p === "/api/agent-info" && req.method === "POST") {
        const body = await readJson(req);
        try {
          const t = resolveTarget(body);
          if (t.agent.kind === "claude-sdk") return send(res, 200, await claudeInfo({ authMode: "cli", cwd: t.projectDir }));
          if (t.agent.kind === "copilot-sdk") {
            try { return send(res, 200, await copilotInfo()); } catch (err) { if (!err.sdkUnavailable) throw err; }
          }
          return send(res, 200, await acpInfo({ command: t.command, args: t.args, cwd: t.projectDir, env: { ...process.env } }));
        } catch (err) { return send(res, 200, { error: err.message, models: [], limits: [] }); }
      }
      if (p === "/api/pick-folder" && req.method === "POST") {
        const body = await readJson(req);
        try { const r = await pickFolder(String(body.start ?? "")); if (r?.path) trust(r.path); return send(res, 200, r); }
        catch (err) { return send(res, 500, { error: err.message }); }
      }
      // Skills: list what the project has, search the web, preview one at a fixed commit, install it into the project.
      const km = /^\/api\/skills\/(list|search|preview|install)$/.exec(p);
      if (km && req.method === "POST") {
        const body = await readJson(req);
        const projectFolder = () => {
          const dir = path.resolve(String(body.projectDir || defaultProject));
          if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error(`Folder not found: ${dir}`);
          return dir;
        };
        try {
          if (km[1] === "list") {
            const bundled = bundledSkills(skillDir).map((s) => s.name).filter((n) => n !== "clearspec");
            return send(res, 200, { installed: listInstalledSkills(projectFolder()).filter((s) => s.name !== "clearspec"), bundled, defaults: DEFAULT_SLOTS });
          }
          if (km[1] === "search") return send(res, 200, await searchSkills(String(body.q ?? "")));
          if (km[1] === "preview") return send(res, 200, await previewSkill(body));
          return send(res, 200, await installSkill({ ...body, projectDir: projectFolder() }));
        } catch (err) { return send(res, 400, { error: err.message }); }
      }
      if (p === "/api/sessions" && req.method === "POST") {
        const body = await readJson(req);
        try { return send(res, 200, createSession(body).summary()); }
        catch (err) { return send(res, 400, { error: err.message }); }
      }

      const am = /^\/api\/sessions\/([^/]+)\/attach$/.exec(p);
      if (am && req.method === "POST") {
        const s = sessions.get(am[1]);
        if (!s) return send(res, 404, { error: "session" });
        const body = await readJson(req, 50e6); // 5 files of 6 MB, base64
        try { return send(res, 200, { files: s.saveAttachments(body.files) }); }
        catch (err) { return send(res, 400, { error: err.message }); }
      }

      // The run's git panel (git.mjs). Changes are refused while the agent is working.
      const gm = /^\/api\/sessions\/([^/]+)\/git$/.exec(p);
      if (gm && req.method === "POST") {
        const s = sessions.get(gm[1]);
        if (!s) return send(res, 404, { error: "session" });
        const body = await readJson(req);
        try { return send(res, 200, await gitOp(s.projectDir, String(body.op ?? ""), body.args, { busy: ["starting", "running"].includes(s.state), agentId: s.agent.id })); }
        catch (err) { return send(res, 400, { error: err.message, code: err.code ?? "git" }); }
      }

      // The git panel before a run exists: an environment's folder on this computer, only if this helper serves it.
      if (p === "/api/env-git" && req.method === "POST") {
        const body = await readJson(req);
        const dir = real(body.projectDir ?? "");
        if (!dir || !trusted.has(key(dir))) {
          return send(res, 403, { error: "clearspec daemon on this computer doesn't serve that folder. Pick it with Browse on this computer, or start a run in it, then try again.", code: "not-allowed" });
        }
        const busy = [...sessions.values()].some((s) => ["starting", "running"].includes(s.state) && real(s.projectDir) && key(real(s.projectDir)) === key(dir));
        try { return send(res, 200, await gitOp(dir, String(body.op ?? ""), body.args, { busy })); }
        catch (err) { return send(res, 400, { error: err.message, code: err.code ?? "git" }); }
      }

      const sm = /^\/api\/sessions\/([^/]+)\/(stop|interrupt|message|answer|model|rewind)$/.exec(p);
      if (sm && req.method === "POST") {
        const s = sessions.get(sm[1]);
        if (!s) return send(res, 404, { error: "session" });
        const body = await readJson(req);
        if (sm[2] === "stop") { s.dispose(); s.setState("stopped"); }
        if (sm[2] === "interrupt") {
          // Like stopping a reply in a chat: the agent's turn ends, open questions are dismissed, the run stays open.
          const turn = s.adapter?.interrupt?.();
          s.cancelPending();
          await turn;
          if (["waiting", "starting"].includes(s.state) || (s.state === "running" && !s.adapter?.interrupt)) s.setState("idle", "Stopped");
        }
        if (sm[2] === "model") { try { await s.adapter.setModel(String(body.value ?? "")); } catch (err) { return send(res, 400, { error: err.message }); } }
        if (sm[2] === "message") await userMessage(s, String(body.text ?? ""));
        if (sm[2] === "rewind") {
          if (s.closed) return send(res, 409, { error: "This run has ended, so it can't be restored." });
          try { await rewind(s, String(body.id ?? ""), String(body.text ?? "").trim()); }
          catch (err) { return send(res, 400, { error: err.message }); }
        }
        if (sm[2] === "answer" && !s.resolvePending(body.id, body.value)) return send(res, 409, { error: "already answered" });
        return send(res, 200, { ok: true });
      }

      send(res, 404, { error: "not found" });
    } catch (err) {
      send(res, 500, { error: err.message });
    }
  });

  // Live event stream for one session: /ws?session=<id>. Replays history, then streams. Used by the relay in remote.mjs.
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url, "http://x");
    const origin = req.headers.origin ?? "";
    const s = sessions.get(url.searchParams.get("session"));
    if (url.pathname !== "/ws" || !authed(req) || !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin) || !s) {
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.send(JSON.stringify({ type: "hello", session: s.summary(), events: s.events }));
      const onEvent = (e) => ws.readyState === 1 && ws.send(JSON.stringify(e));
      s.on("event", onEvent);
      ws.on("close", () => s.off("event", onEvent));
    });
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const actual = server.address().port;
      resolve({ server, port: actual, close: () => { for (const s of sessions.values()) s.dispose(); server.close(); } });
    });
  });
}
