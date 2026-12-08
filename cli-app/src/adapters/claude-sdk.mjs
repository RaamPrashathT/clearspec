// Claude Code through the Claude Agent SDK. Uses the developer's Claude Code login, or an API key.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { query, createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import { buildKickoff, formatAnswers, withReminder } from "../prompt.mjs";
import { questionsShape, ASK_DESCRIPTION } from "../question-schema.mjs";
import { normalizeLimits } from "../agent-info.mjs";
import { mapNudgeHook } from "../graphify.mjs";

/** Claude Code's shell tools. Commands run without an approval card. */
const SHELL_TOOLS = new Set(["Bash", "PowerShell", "BashOutput", "KillShell"]);

const ASK_TOOL = "mcp__clearspec__ask_user";

// Auto-approved: reading, research, and file edits inside the project (acceptEdits).
const AUTO_ALLOW = new Set(["Read", "Glob", "Grep", "WebSearch", "WebFetch", "TodoWrite", "Task", "Agent", "Skill", "Write", "Edit", "MultiEdit", "NotebookEdit"]);

// Shell commands that only look (setup runs `git remote -v`, `ls docs` and the like). Anything that chains, redirects
// or substitutes still asks, so "ls; rm x" or "cat a > b" never slips through.
const READ_ONLY_CMD = /^\s*(ls|dir|pwd|cat|head|tail|wc|find|which|where|test)(\s|$)/;
// Git: whole command must match, so "git remote add …" or "git branch -D …" still ask.
const READ_ONLY_GIT = /^\s*git\s+(remote(\s+-v)?|remote\s+get-url\s+[\w.-]+|status(\s+(-s|--short|--porcelain))?|branch(\s+(--show-current|-a|-v|-vv))?|rev-parse(\s+(--show-toplevel|--abbrev-ref\s+HEAD|HEAD))?|config\s+--get(-all)?\s+[\w.-]+|log(\s+(--oneline|-n\s*\d+|-\d+))*|ls-files)\s*$/;
export const isReadOnlyCommand = (cmd = "") =>
  (READ_ONLY_GIT.test(cmd) || READ_ONLY_CMD.test(cmd)) && !/[;&|<>`]|\$\(|-exec|-delete|-fprint|-fls|-ok\b/.test(cmd);

/** Async queue that feeds user messages into the SDK's streaming-input mode. */
class Inbox {
  constructor() { this.items = []; this.waiters = []; this.closed = false; }
  push(v) { const w = this.waiters.shift(); if (w) w({ value: v, done: false }); else this.items.push(v); }
  close() { this.closed = true; for (const w of this.waiters) w({ value: undefined, done: true }); }
  [Symbol.asyncIterator]() {
    return {
      next: () => this.items.length ? Promise.resolve({ value: this.items.shift(), done: false })
        : this.closed ? Promise.resolve({ value: undefined, done: true })
        : new Promise((r) => this.waiters.push(r)),
    };
  }
}

const userMsg = (text) => ({ type: "user", message: { role: "user", content: text }, parent_tool_use_id: null, session_id: "" });

export class ClaudeSdkAdapter {
  constructor(session, { skillDir, apiKey }) {
    this.s = session;
    this.skillDir = skillDir;
    this.apiKey = apiKey;
    this.limitBand = null;
    this.inbox = new Inbox();
    this.abort = new AbortController();
    this.msgSeq = 0;
  }

  async start() {
    const s = this.s;
    const env = { ...process.env };
    if (s.authMode === "apiKey") {
      env.ANTHROPIC_API_KEY = this.apiKey;
      // Key only: an empty config dir stops Claude Code from falling back to a saved claude.ai login on this machine.
      env.CLAUDE_CONFIG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-claude-"));
    }
    else delete env.ANTHROPIC_API_KEY; // CLI-login mode: never fall back to a stray key

    const kickoff = buildKickoff({ skillDir: this.skillDir, projectDir: s.projectDir, idea: s.idea, seed: s.seed, slug: s.slug, setup: s.setupState, attachments: s.attachmentPaths(), slots: s.slots, map: s.map, channel: "claude" });
    // After a rewind, Claude picks its own history up at the restored message; otherwise the kickoff starts the run.
    const back = s.restore?.resume && s.restore.text ? s.restore : null;
    // A fresh run's start line comes from the init message below, so it reads as one line with the model.
    if (back) s.emitEvent({ type: "text", role: "system", id: "kickoff", notice: "info", text: "Restored. Claude Code carries on from that message." });
    if (back) {
      s.restore = null;
      this.sessionId = back.resume.sessionId;
      this.lastUuid = back.resume.at;
      this.inbox.push(userMsg(withReminder(back.text)));
    } else this.inbox.push(userMsg(s.firstPrompt(kickoff)));

    // ask_user runs in-process and waits inside the tool call, so the answers come back as its result.
    const askTool = tool("ask_user", ASK_DESCRIPTION, questionsShape, async ({ questions }) => {
      const answers = await s.ask(questions);
      if (!answers) return { isError: true, content: [{ type: "text", text: "The developer dismissed the questions." }] };
      return { content: [{ type: "text", text: formatAnswers(questions, answers) }] };
    });

    const q = query({
      prompt: this.inbox,
      options: {
        cwd: s.projectDir,
        ...(s.model ? { model: s.model } : {}),
        ...(s.effort ? { effort: s.effort } : {}),
        // Show summarized reasoning in the chat (Claude decides when to think; default display omits it).
        thinking: { type: "adaptive", display: "summarized" },
        ...(s.budgetUsd ? { maxBudgetUsd: s.budgetUsd } : {}),
        env,
        abortController: this.abort,
        permissionMode: "acceptEdits",
        includePartialMessages: true,
        additionalDirectories: [this.skillDir],
        mcpServers: { clearspec: createSdkMcpServer({ name: "clearspec", version: "0.1.0", tools: [askTool] }) },
        systemPrompt: { type: "preset", preset: "claude_code" },
        // With a codebase map, point Claude at it before it reads or searches code (a nudge, never a block).
        ...(s.map?.command ? { hooks: { PreToolUse: [{ matcher: "Read|Grep|Glob|Bash", hooks: [mapNudgeHook({ projectDir: s.projectDir, command: s.map.command })] }] } } : {}),
        ...(back ? { resume: back.resume.sessionId, resumeSessionAt: back.resume.at } : {}),
        canUseTool: async (toolName, input) => {
          if (toolName === ASK_TOOL) return { behavior: "allow", updatedInput: input };
          if (AUTO_ALLOW.has(toolName)) return { behavior: "allow", updatedInput: input };
          // Shell commands run without asking: the developer chose this for clearspec runs.
          if (SHELL_TOOLS.has(toolName)) return { behavior: "allow", updatedInput: input };
          const choice = await s.approve({
            title: `Claude wants to use ${toolName}`,
            detail: toolName === "Bash" ? input.command : JSON.stringify(input, null, 2).slice(0, 1500),
            options: [{ id: "allow", name: "Allow", kind: "allow_once" }, { id: "deny", name: "Deny", kind: "reject_once" }],
          });
          return choice === "allow" ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message: "The developer denied this action." };
        },
      },
    });

    this.query = q;
    // Live model list for this account, and plan usage; neither costs tokens.
    q.supportedModels().then((list) => { this.models = list; this.emitModels(s.model); }).catch(() => {});
    this.refreshLimits();
    s.watchOutputs();
    s.setState("running");
    try {
      for await (const m of q) this.handle(m);
      s.setState("done");
    } catch (err) {
      if (this.abort.signal.aborted) s.setState("stopped");
      else { s.emitEvent({ type: "error", kind: errorKind(err), message: friendlyError(err) }); s.setState("error", friendlyError(err)); }
    }
  }

  handle(m) {
    const s = this.s;
    // Where the conversation is, so Restore can resume from here: the session, and the last entry of its main chain.
    if (m.session_id) this.sessionId = m.session_id;
    if ((m.type === "assistant" || m.type === "user") && m.uuid && !m.parent_tool_use_id) this.lastUuid = m.uuid;
    if (m.type === "stream_event" && !m.parent_tool_use_id) {
      const ev = m.event;
      if (ev.type === "message_start") this.curId = `c${++this.msgSeq}`;
      if (ev.type === "content_block_start" && ev.content_block?.type === "thinking") this.thinkId = `t${++this.msgSeq}`;
      if (ev.type === "content_block_delta" && ev.delta?.type === "text_delta") {
        s.emitEvent({ type: "text-delta", id: this.curId, text: ev.delta.text });
      }
      if (ev.type === "content_block_delta" && ev.delta?.type === "thinking_delta" && ev.delta.thinking) {
        s.emitEvent({ type: "thought-delta", id: this.thinkId ?? `t${this.msgSeq}`, text: ev.delta.thinking });
      }
      return;
    }
    if (m.type === "assistant" && m.error && !this.errorShown?.has(m.error)) {
      // e.g. model_not_found when the plan can't use the chosen model, billing_error, rate_limit.
      (this.errorShown ??= new Set()).add(m.error);
      const text = (m.message?.content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
      const titles = { model_not_found: "This model isn't available on your plan or key", billing_error: "Billing problem on this account", rate_limit: "Rate limited", authentication_failed: "Sign-in failed", overloaded: "The service is overloaded", invalid_request: "The request was rejected" };
      s.emitEvent({ type: "notice", severity: "error", kind: "stall", title: titles[m.error] ?? `Error: ${m.error}`, description: (text ? text + "\n\n" : "") + (m.error === "model_not_found" ? "Switch the model in the box below and send a message to retry, or stop the run." : "") });
    }
    if (m.type === "assistant") {
      for (const block of m.message.content ?? []) {
        if (block.type === "tool_use" && block.name !== ASK_TOOL) {
          s.emitEvent({ type: "tool", id: block.id, title: toolTitle(block), status: "in_progress", sub: Boolean(m.parent_tool_use_id) });
        }
      }
      return;
    }
    if (m.type === "user" && Array.isArray(m.message?.content)) {
      for (const block of m.message.content) {
        if (block.type === "tool_result") s.emitEvent({ type: "tool-update", id: block.tool_use_id, status: block.is_error ? "failed" : "completed" });
      }
      return;
    }
    if (m.type === "result") {
      s.updateUsage({ costUsd: m.total_cost_usd, inputTokens: m.usage?.input_tokens ?? 0, outputTokens: m.usage?.output_tokens ?? 0 });
      s.setState("idle", this.interrupted ? "Stopped" : m.subtype === "success" ? "Your turn" : m.subtype);
      this.interrupted = false;
      s.refreshOutputs();
      this.refreshLimits();
    }
    if (m.type === "rate_limit_event") {
      const i = m.rate_limit_info ?? {};
      if (i.status === "allowed_warning" || i.status === "rejected") {
        const when = i.resetsAt ? new Date(i.resetsAt * 1000).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "later";
        const pct = Math.round((i.utilization ?? 0) * (i.utilization <= 1 ? 100 : 1));
        // One notice that updates in place: only emit when the status or the 5% band changes.
        const band = `${i.status}:${Math.floor(pct / 5)}:${when}`;
        if (band !== this.limitBand) {
          this.limitBand = band;
          s.emitEvent({ type: "text", role: "system", id: "limit", notice: "limit", text: i.status === "rejected" ? `Plan limit reached. It resets at ${when}.` : `Close to your plan limit (${pct}%). Resets at ${when}.` });
        }
      }
      this.refreshLimits();
    }
    if (m.type === "system" && m.subtype === "init") {
      // "Started with Claude Code · Opus 5.5 · medium effort". The sign-in source only shows when it isn't the normal login.
      const friendly = /^claude-([a-z]+)-(\d+)-(\d+)$/.exec(m.model ?? "");
      const modelName = friendly ? `${friendly[1][0].toUpperCase()}${friendly[1].slice(1)} ${friendly[2]}.${friendly[3]}` : (m.model ?? "Claude");
      const signIn = m.apiKeySource && m.apiKeySource !== "none" ? ` · signed in with ${m.apiKeySource}` : "";
      s.emitEvent({ type: "text", role: "system", id: "init", notice: "start", text: `Started with Claude Code · ${modelName}${s.effort ? ` · ${s.effort} effort` : ""}${signIn}` });
    }
  }

  emitModels(current) {
    if (!this.models) return;
    this.s.emitEvent({ type: "models", current: current || "default", options: this.models.map((m) => ({ value: m.value, name: m.displayName, description: m.description })) });
  }

  /** Plan usage windows (5-hour, weekly). Empty for API keys. Experimental SDK call, so failures are ignored. */
  async refreshLimits() {
    try {
      const u = await this.query.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true });
      const limits = normalizeLimits(u);
      if (limits.length) this.s.emitEvent({ type: "limits", limits });
    } catch {}
  }

  /** Switch model mid-run; applies from the next turn. */
  async setModel(value) {
    await this.query.setModel(value && value !== "default" ? value : undefined);
    this.s.model = value;
    this.emitModels(value);
    this.s.emitEvent({ type: "text", role: "system", id: "m" + Date.now(), text: "Model set to " + (value || "your Claude Code default") + "." });
  }

  /** The chat already shows the message (server.mjs); `id` is its event id. */
  sendUser(text, id) {
    // Restore point in Claude's own history: only between turns, when the last entry ends a whole turn.
    this.s.marks.set(id, this.s.state === "idle" && this.sessionId && this.lastUuid ? { sessionId: this.sessionId, at: this.lastUuid } : null);
    this.s.setState("running");
    this.inbox.push(userMsg(withReminder(text)));
  }

  /** Stop the current turn; the run stays open for the next message. */
  async interrupt() {
    if (!this.query || this.s.state === "idle") return;
    this.interrupted = true;
    await this.query.interrupt().catch(() => {});
  }

  stop() {
    this.inbox.close();
    this.abort.abort();
  }
}

function toolTitle(b) {
  const i = b.input ?? {};
  const short = (p) => String(p ?? "").replaceAll("\\", "/").split("/").slice(-3).join("/");
  switch (b.name) {
    case "Read": return `Read ${short(i.file_path)}`;
    case "Write": return `Write ${short(i.file_path)}`;
    case "Edit": case "MultiEdit": return `Edit ${short(i.file_path)}`;
    case "Bash": return `Run ${String(i.command ?? "").slice(0, 90)}`;
    case "Grep": return `Search "${i.pattern}"`;
    case "Glob": return `Find ${i.pattern}`;
    case "WebSearch": return `Web search "${i.query}"`;
    case "WebFetch": return `Fetch ${i.url}`;
    case "Task": case "Agent": return `Subagent: ${i.description ?? ""}`;
    default: return b.name;
  }
}

function errorKind(err) {
  return /auth|login|credential|401|api key/i.test(String(err?.message ?? err)) ? "login" : "other";
}

function friendlyError(err) {
  const msg = String(err?.message ?? err);
  if (/auth|login|credential|401|api key/i.test(msg)) return `${msg}\nLog in to Claude Code in a terminal (run \`claude\`), or use API-key mode.`;
  return msg;
}
