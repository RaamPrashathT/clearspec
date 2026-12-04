// The local engine: a headless HTTP + WebSocket server on 127.0.0.1, driven only by `clearspec connect`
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

export function startServer({ port = 0, skillDir, defaultProject = process.cwd(), token: fixedToken } = {}) {
  const token = fixedToken || randomBytes(18).toString("base64url");
  const sessions = new Map();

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
    if (!idea) throw new Error("Describe the idea first.");

    const s = new Session({ agent, authMode: "cli", projectDir, idea, model: String(body.model ?? ""), effort: String(body.effort ?? ""), budgetUsd: Number(body.budgetUsd) || 0 });
    // The idea is the first chat message, so the run reads like a conversation from the start.
    s.emitEvent({ type: "text", role: "user", id: "idea", text: idea });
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
    const appUrl = `http://127.0.0.1:${server.address().port}`;
    if (agent.kind === "claude-sdk") {
      s.adapter = new ClaudeSdkAdapter(s, { skillDir: runDir });
    } else if (agent.kind === "copilot-sdk") {
      s.adapter = new CopilotSdkAdapter(s, { skillDir: runDir });
    } else {
      s.adapter = new AcpAdapter(s, { skillDir: runDir, command, args, appUrl, token });
    }
    sessions.set(s.id, s);
    const failed = (err) => { s.emitEvent({ type: "error", message: err.message }); s.setState("error", err.message); };
    // With attachments coming (§6), hold the kickoff until the first one is saved or 30 s pass (a 10 MB upload goes browser → cloud → this computer).
    const hold = Number(body.attachments) > 0
      ? new Promise((resolve) => { const t = setTimeout(resolve, 30_000); s.attachedOnce = () => { clearTimeout(t); resolve(); }; })
      : Promise.resolve();
    hold.then(() => (s.closed ? undefined : s.adapter.start())).catch((err) => {
      // Copilot without its SDK: fall back to the Copilot CLI over ACP, if that is installed.
      if (err.sdkUnavailable && agent.kind === "copilot-sdk" && which(command)) {
        s.emitEvent({ type: "text", role: "system", id: "fallback", text: "The Copilot SDK isn't available here; using the Copilot CLI over ACP instead." });
        s.adapter = new AcpAdapter(s, { skillDir: runDir, command, args, appUrl, token });
        s.adapter.start().catch(failed);
      } else failed(err);
    });
    return s;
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
        try { return send(res, 200, await pickFolder(String(body.start ?? ""))); }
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
        const body = await readJson(req, 80e6); // 5 files of 10 MB, base64
        try { return send(res, 200, { files: s.saveAttachments(body.files) }); }
        catch (err) { return send(res, 400, { error: err.message }); }
      }

      const sm = /^\/api\/sessions\/([^/]+)\/(stop|message|answer|model)$/.exec(p);
      if (sm && req.method === "POST") {
        const s = sessions.get(sm[1]);
        if (!s) return send(res, 404, { error: "session" });
        const body = await readJson(req);
        if (sm[2] === "stop") { s.dispose(); s.setState("stopped"); }
        if (sm[2] === "model") { try { await s.adapter.setModel(String(body.value ?? "")); } catch (err) { return send(res, 400, { error: err.message }); } }
        if (sm[2] === "message") s.adapter.sendUser(String(body.text ?? ""));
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
