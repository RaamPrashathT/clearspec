// One clearspec run: the event log the UI replays, pending questions/approvals, and output discovery.
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const ATTACH_EXT = /\.(png|jpe?g|pdf|md|txt|csv)$/i;
const ATTACH_MAX_BYTES = 10 * 1024 * 1024;
const ATTACH_MAX_FILES = 5;
// Words that say nothing about the feature, left out of the slug.
const FILLER = new Set("a an the and or for to of in on at with by from our my your their we i you they it this that is are be want need needs would like please build make create small simple new app web".split(" "));

export class Session extends EventEmitter {
  constructor({ agent, authMode, projectDir, idea, model, effort, budgetUsd }) {
    super();
    this.id = randomUUID().slice(0, 8);
    this.agent = agent;
    this.authMode = authMode;
    this.projectDir = projectDir;
    this.idea = idea;
    this.model = model || "";
    this.effort = effort || "";
    this.budgetUsd = budgetUsd > 0 ? budgetUsd : null;
    this.slots = null; // { interview, spec, addons: [{ skill, phase }] }, set by server.mjs
    this.createdAt = new Date().toISOString();
    this.events = [];
    this.state = "starting";
    this.pending = new Map(); // id -> { kind, resolve, payload }
    this.adapter = null;
    this.usage = { costUsd: 0, inputTokens: 0, outputTokens: 0 };
    this.outputsKey = "";
    this.startedAt = Date.now();
    this.slug = this.pickSlug();
    try { fs.mkdirSync(this.featureDir, { recursive: true }); } catch {} // reserves the slug
    this.setupState = "needed";
    this.watcher = null;
  }

  /** Append an event, broadcast it, keep it for replay. */
  emitEvent(ev) {
    const e = { seq: this.events.length, at: Date.now(), ...ev };
    // Merge streaming text deltas into the previous text event so replay stays small.
    const last = this.events[this.events.length - 1];
    const merged = { "text-delta": "text", "thought-delta": "thought" }[ev.type];
    if (merged && last && last.type === merged && last.id === ev.id) {
      last.text += ev.text;
    } else if (merged) {
      this.events.push({ ...e, type: merged, role: "agent" });
    } else {
      this.events.push(e);
    }
    this.emit("event", e);
  }

  setState(state, detail) {
    if (this.closed && state !== "stopped") return; // ignore late events after Stop
    this.state = state;
    this.emitEvent({ type: "status", state, detail });
  }

  /** Show questions in the UI. Resolves with { [questionText]: answer } when the developer answers. */
  ask(questions) {
    const id = randomUUID().slice(0, 8);
    return new Promise((resolve) => {
      this.pending.set(id, { kind: "question", resolve });
      this.emitEvent({ type: "question", id, questions });
      this.setState("waiting", "Waiting for your answer");
    });
  }

  /** Show an approval card. Resolves with the chosen option id (or null if cancelled). */
  approve({ title, detail, options }) {
    const id = randomUUID().slice(0, 8);
    return new Promise((resolve) => {
      this.pending.set(id, { kind: "approval", resolve });
      this.emitEvent({ type: "approval", id, title, detail, options });
      this.setState("waiting", "Waiting for your approval");
    });
  }

  resolvePending(id, value) {
    const p = this.pending.get(id);
    if (!p) return false;
    this.pending.delete(id);
    this.emitEvent({ type: p.kind === "question" ? "question-answered" : "approval-resolved", id, value });
    if (this.state === "waiting" && this.pending.size === 0) this.setState("running");
    p.resolve(value);
    return true;
  }

  cancelPending() {
    for (const [id, p] of this.pending) {
      this.emitEvent({ type: p.kind === "question" ? "question-answered" : "approval-resolved", id, value: null, cancelled: true });
      p.resolve(null);
    }
    this.pending.clear();
  }

  /** costUsd is a running total (both Claude and ACP report it that way); tokens add up per turn. */
  updateUsage({ costUsd, inputTokens = 0, outputTokens = 0, contextUsed, contextSize }) {
    if (costUsd != null) this.usage.costUsd = Math.max(this.usage.costUsd, costUsd);
    this.usage.inputTokens += inputTokens;
    this.usage.outputTokens += outputTokens;
    if (contextUsed != null) { this.usage.contextUsed = contextUsed; this.usage.contextSize = contextSize; }
    this.emitEvent({ type: "usage", ...this.usage, budgetUsd: this.budgetUsd });
    if (this.budgetUsd && this.usage.costUsd >= this.budgetUsd && !this.closed) {
      this.emitEvent({ type: "error", kind: "budget", message: "Budget reached: $" + this.usage.costUsd.toFixed(2) + " of $" + this.budgetUsd.toFixed(2) + ". The run was stopped. Start a new run with a higher budget, or with no limit." });
      this.dispose();
      this.setState("stopped", "Budget reached");
    }
  }

  // ---------- slug, setup, attachments ----------

  /** 2–4 words from the idea's first line, filler words dropped ("Meeting room booking" → meeting-room-booking);
   *  -2, -3… while .scratch/<slug>/ exists. */
  pickSlug() {
    const words = this.idea.trim().split(/\r?\n/)[0].toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    const kept = words.filter((w) => !FILLER.has(w));
    let base = (kept.length >= 2 ? kept : words).slice(0, 4).join("-").slice(0, 40).replace(/-+$/, "") || "idea";
    let slug = base;
    for (let n = 2; fs.existsSync(path.join(this.projectDir, ".scratch", slug)); n++) slug = `${base.slice(0, 40 - String(n).length - 1)}-${n}`;
    return slug;
  }

  get featureDir() { return path.join(this.projectDir, ".scratch", this.slug); }
  get attachDir() { return path.join(this.featureDir, "attachments"); }
  get issueTracker() { return path.join(this.projectDir, "docs", "agents", "issue-tracker.md"); }

  /** Emit the setup state once at start; while it is "needed", refreshOutputs() notices the file appearing. */
  startSetup() {
    this.setupState = fs.existsSync(this.issueTracker) ? "done" : "needed";
    this.emitEvent({ type: "setup", state: this.setupState });
  }

  checkSetup() {
    if (this.setupState !== "needed" || !fs.existsSync(this.issueTracker)) return;
    this.setupState = "done";
    const files = ["CLAUDE.md", "AGENTS.md"].filter((f) => fs.existsSync(path.join(this.projectDir, f)));
    try { for (const f of fs.readdirSync(path.join(this.projectDir, "docs", "agents")).sort()) if (f.endsWith(".md")) files.push(`docs/agents/${f}`); } catch {}
    this.emitEvent({ type: "setup", state: "done", files });
  }

  rel(p) { return path.relative(this.projectDir, p).split(path.sep).join("/"); }

  /** Attachment paths saved so far, relative to projectDir. */
  attachmentPaths() {
    try { return fs.readdirSync(this.attachDir).filter((f) => fs.statSync(path.join(this.attachDir, f)).isFile()).sort().map((f) => this.rel(path.join(this.attachDir, f))); }
    catch { return []; }
  }

  /** Save files [{ name, base64 }] into .scratch/<slug>/attachments/ (contract §5.4). Throws on a bad file. */
  saveAttachments(files) {
    if (!Array.isArray(files) || !files.length || files.length > ATTACH_MAX_FILES) throw new Error(`Attach 1–${ATTACH_MAX_FILES} files at a time.`);
    const decoded = files.map((f) => {
      const name = String(f?.name ?? "").replace(/[^a-zA-Z0-9._-]/g, "-").replace(/^\.+/, "");
      if (!name || !ATTACH_EXT.test(name)) throw new Error(`${name || "File"}: only png, jpg, pdf, md, txt and csv can be attached.`);
      if (typeof f.base64 !== "string") throw new Error(`${name}: no content.`);
      const data = Buffer.from(f.base64, "base64");
      if (data.length > ATTACH_MAX_BYTES) throw new Error(`${name} is larger than 10 MB.`);
      return { name, data };
    });
    fs.mkdirSync(this.attachDir, { recursive: true });
    const saved = decoded.map(({ name, data }) => {
      const ext = path.extname(name), stem = name.slice(0, name.length - ext.length);
      let target = path.join(this.attachDir, name);
      for (let n = 2; fs.existsSync(target); n++) target = path.join(this.attachDir, `${stem}-${n}${ext}`);
      fs.writeFileSync(target, data);
      return this.rel(target);
    });
    this.emitEvent({ type: "attachments", files: saved });
    this.refreshOutputs();
    this.attachedOnce?.();
    return saved;
  }

  // ---------- outputs on disk ----------

  /** Outputs per contract §3: this run's spec, the shared glossary and ADRs, and the saved attachments. */
  scanOutputs() {
    const stat = (abs) => {
      try { const st = fs.statSync(abs); return st.isFile() ? { path: this.rel(abs), mtime: st.mtimeMs } : null; } catch { return null; }
    };
    const adrDir = path.join(this.projectDir, "docs", "adr");
    let adrs = [];
    try { adrs = fs.readdirSync(adrDir).filter((f) => f.endsWith(".md")).map((f) => stat(path.join(adrDir, f))).filter(Boolean).sort((x, y) => x.path.localeCompare(y.path)); } catch {}
    const spec = stat(path.join(this.featureDir, "spec.md"));
    // generated mockup pages: .scratch/<slug>/mockups/index.html (screen list) + compare.html + SCR-*.html
    const mdir = path.join(this.featureDir, "mockups");
    let pages = [];
    try { pages = fs.readdirSync(mdir).filter((f) => f === "index.html" || f === "compare.html" || /^SCR-[a-z0-9-]+\.html$/.test(f)).sort().map((f) => stat(path.join(mdir, f))).filter(Boolean); } catch {}
    const index = pages.find((x) => x.path.endsWith("/index.html")) || null;
    return {
      spec: spec && spec.mtime >= this.startedAt - 1000 ? spec : null,
      glossary: stat(path.join(this.projectDir, "GLOSSARY.md")),
      adrs,
      attachments: this.attachmentPaths(),
      mockups: index ? { index: index.path, pages } : null,
    };
  }

  refreshOutputs() {
    this.checkSetup();
    const outputs = this.scanOutputs();
    const key = JSON.stringify(outputs);
    if (key !== this.outputsKey) {
      this.outputsKey = key;
      this.emitEvent({ type: "outputs", ...outputs });
    }
  }

  watchOutputs() {
    let timer = null;
    const kick = () => { clearTimeout(timer); timer = setTimeout(() => this.refreshOutputs(), 400); };
    try {
      fs.mkdirSync(this.featureDir, { recursive: true });
      this.watcher = fs.watch(this.featureDir, { recursive: true }, kick);
    } catch {
      this.watcher = null;
    }
    // Poll as a backstop (and for GLOSSARY.md, docs/): recursive watch is unreliable on some file systems.
    this.poll = setInterval(() => this.refreshOutputs(), 2000);
  }

  dispose() {
    this.closed = true;
    this.watcher?.close();
    clearInterval(this.poll);
    this.cancelPending();
    this.adapter?.stop?.();
  }

  summary() {
    return {
      id: this.id, agent: this.agent.id, agentName: this.agent.name, authMode: this.authMode,
      projectDir: this.projectDir, slug: this.slug, idea: this.idea, model: this.model, budgetUsd: this.budgetUsd, state: this.state, createdAt: this.createdAt, usage: this.usage, slots: this.slots,
    };
  }
}
