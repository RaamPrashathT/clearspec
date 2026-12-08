// One clearspec run. Holds the event log (replayed to browsers on connect), the spec and mockup files the runner
// uploads, and relays between browsers and the runner (the user's computer, or a cloud sandbox).
import { DurableObject } from "cloudflare:workers"
import type { Env } from "./env"

export type RunSummary = {
  id: string
  agent: string
  agentName: string
  projectDir: string
  idea: string
  model: string
  budgetUsd: number | null
  state: string
  createdAt: string
  where: string // "Your computer: <name>"
  /** The computer the run is on, so the run screen can list and install that project's skills. */
  connectorId?: string
  /** The device (computer) the run runs on. The runner's connections must come from this device. */
  deviceId?: string
  /** The skills that run each step; add-ons can be added while the run goes. */
  slots?: Slots | null
  /** The chat this run belongs to (the chat's id is its first run's id). */
  chatId?: string
}

/** starting|running|waiting|idle|done|stopped|error|interrupted */
const LIVE_STATES = ["starting", "running", "waiting"]

export type SlotPhase = "interview" | "spec" | "mockups"
export type Slots = { interview: string; spec: string; addons: { skill: string; phase: SlotPhase }[] }
const PHASES: SlotPhase[] = ["interview", "spec", "mockups"]
const PHASE_WORD: Record<SlotPhase, string> = { interview: "the interview", spec: "writing the spec", mockups: "the mockups" }

const MIME: Record<string, string> = {
  html: "text/html; charset=utf-8", css: "text/css; charset=utf-8", js: "text/javascript; charset=utf-8",
  json: "application/json", md: "text/markdown; charset=utf-8", yaml: "text/yaml; charset=utf-8", yml: "text/yaml; charset=utf-8",
  svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8", pdf: "application/pdf",
}

/** Uploaded attachments live here until the runner fetches them. Never served through /files. */
export const ATTACH_DIR = ".attachments-in/"

const mimeOf = (path: string) => MIME[path.split(".").pop()?.toLowerCase() ?? ""] ?? "application/octet-stream"

export class Run extends DurableObject<Env> {
  sql: SqlStorage
  private lastTouch = 0

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS events (i INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT, eid TEXT, json TEXT)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, data BLOB, mtime REAL)`)
    // Browsers can't send WebSocket protocol pings, so they send the text "ping" every 20 s and treat silence as a
    // dead connection. The runtime answers without waking this object. (The runner uses protocol pings, which the
    // runtime answers on its own.)
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"))
  }

  private deleted = false
  private get(k: string): any {
    const row = this.sql.exec(`SELECT v FROM meta WHERE k = ?`, k).toArray()[0]
    return row ? JSON.parse(row.v as string) : undefined
  }
  private set(k: string, v: unknown) {
    this.sql.exec(`INSERT INTO meta (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v`, k, JSON.stringify(v))
  }

  async init(args: { owner: string; summary: RunSummary; body: Record<string, unknown> }) {
    this.set("owner", args.owner)
    this.set("summary", args.summary)
    this.set("body", args.body)
    this.set("received", 0)
  }

  summary(): RunSummary | undefined {
    return this.get("summary")
  }

  owns(uid: string) {
    return this.get("owner") === uid
  }

  /** answer / message / stop / model from the browser, forwarded to the runner. */
  command(uid: string, cmd: string, body: unknown): { ok: boolean; error?: string } {
    if (!this.owns(uid)) return { ok: false, error: "not found" }
    this.touch()
    // Adding a skill mid-run: record it on the run, then tell the agent in a message, which every agent understands.
    if (cmd === "skill") {
      const b = (body ?? {}) as { skill?: unknown; phase?: unknown }
      const skill = String(b.skill ?? "").trim()
      const phase = PHASES.includes(b.phase as SlotPhase) ? (b.phase as SlotPhase) : "mockups"
      if (!/^[A-Za-z0-9._-]{1,80}$/.test(skill)) return { ok: false, error: "Pick a skill." }
      const r = this.command(uid, "message", {
        text: `Also use the \`${skill}\` skill from now on, for ${PHASE_WORD[phase]}: read .claude/skills/${skill}/SKILL.md (or .agents/skills/${skill}/SKILL.md) and follow it. Carry on from where you are.`,
      })
      if (!r.ok) return r
      const s = this.summary()
      const slots: Slots = s?.slots ?? { interview: "", spec: "", addons: [] }
      if (!slots.addons.some((a) => a.skill === skill)) slots.addons = [...slots.addons, { skill, phase }]
      if (s) this.set("summary", { ...s, slots })
      this.emit({ type: "slots", ...slots })
      return { ok: true }
    }
    // Newest first: after a reconnect the replaced socket can linger, closing, until its dead peer times out.
    let delivered = false
    for (const runner of this.ctx.getWebSockets("runner").reverse()) {
      try { runner.send(JSON.stringify({ t: "cmd", cmd, body })); delivered = true; break } catch { /* closing; try the next */ }
    }
    if (!delivered) {
      if (cmd === "stop") { this.markEnded("stopped", "Stopped"); return { ok: true } }
      return { ok: false, error: "The runner isn't connected right now. If this run uses your computer, it reconnects by itself when the computer is on and you're logged in." }
    }
    return { ok: true }
  }

  private blob(path: string): { data: ArrayBuffer; type: string } | null {
    const row = this.sql.exec(`SELECT data FROM files WHERE path = ?`, path).toArray()[0]
    return row ? { data: row.data as ArrayBuffer, type: mimeOf(path) } : null
  }

  file(uid: string, path: string): { data: ArrayBuffer; type: string } | null {
    if (!this.owns(uid) || path.startsWith(ATTACH_DIR)) return null
    return this.blob(path)
  }

  /** Keep uploaded attachments until the runner has fetched them. False if the user doesn't own the run. */
  storeAttachments(uid: string, files: { name: string; data: ArrayBuffer }[]): boolean {
    if (!this.owns(uid)) return false
    for (const f of files) {
      this.sql.exec(
        `INSERT INTO files (path, data, mtime) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, mtime = excluded.mtime`,
        ATTACH_DIR + f.name, f.data, Date.now(),
      )
    }
    return true
  }

  /** The device the run is on. Runs from before deviceId was stored only have connectorId, which was the same id. */
  private runDevice(): string | undefined {
    const s = this.summary()
    return s?.deviceId || s?.connectorId || undefined
  }

  /** True when the Worker-verified user owns this run and the device is the run's device. */
  allows(uid: string, deviceId: string): boolean {
    return !!deviceId && this.owns(uid) && this.runDevice() === deviceId
  }

  /** An attachment's bytes, for the runner. Caller checks allows() first. */
  attachment(name: string): { data: ArrayBuffer; type: string } | null {
    return this.blob(ATTACH_DIR + name)
  }

  private events(): unknown[] {
    return this.sql.exec(`SELECT json FROM events ORDER BY i`).toArray().map((r) => JSON.parse(r.json as string))
  }

  /** Store an event, merging streamed text/thought deltas into one row, like the local server does. */
  private store(e: any) {
    const merged = ({ "text-delta": "text", "thought-delta": "thought" } as Record<string, string>)[e.type]
    if (merged) {
      const last = this.sql.exec(`SELECT i, json FROM events ORDER BY i DESC LIMIT 1`).toArray()[0]
      if (last) {
        const prev = JSON.parse(last.json as string)
        if (prev.type === merged && prev.id === e.id) {
          prev.text += e.text
          this.sql.exec(`UPDATE events SET json = ? WHERE i = ?`, JSON.stringify(prev), last.i)
          return
        }
      }
      this.sql.exec(`INSERT INTO events (type, eid, json) VALUES (?, ?, ?)`, merged, e.id ?? null, JSON.stringify({ ...e, type: merged, role: "agent" }))
      return
    }
    this.sql.exec(`INSERT INTO events (type, eid, json) VALUES (?, ?, ?)`, e.type, e.id ?? null, JSON.stringify(e))
  }

  private broadcast(e: unknown) {
    const msg = JSON.stringify(e)
    for (const ws of this.ctx.getWebSockets("browser")) {
      try { ws.send(msg) } catch { /* closed */ }
    }
  }

  private emit(e: any) {
    const ev = { seq: 1_000_000 + Date.now() % 1_000_000, at: Date.now(), ...e }
    this.store(ev)
    this.broadcast(ev)
  }

  private markEnded(state: string, detail: string) {
    const s = this.summary()
    if (s && !["done", "stopped", "error"].includes(s.state)) {
      this.set("summary", { ...s, state })
      this.emit({ type: "status", state, detail })
      this.touch()
    }
  }

  /** Tell the owner's UserHub that this run's state or activity changed, so its chat row follows. */
  private touch() {
    const s = this.summary()
    const owner = this.get("owner")
    if (!s || !owner) return
    this.lastTouch = Date.now()
    const hub = this.env.USER_HUB.get(this.env.USER_HUB.idFromName(owner)) as any
    this.ctx.waitUntil(Promise.resolve(hub.touchChat(s.id, { status: s.state, lastActivity: this.lastTouch })).catch(() => {}))
    // Once the first turn is done, a chat the agent hasn't named gets its short fallback name.
    if (s.state === "idle" && s.idea) this.ctx.waitUntil(Promise.resolve(hub.nameFallback(s.id, s.idea)).catch(() => {}))
  }

  /** The computer went away while this run was live: it ends as "interrupted" and the transcript stays. */
  interrupt(): string | undefined {
    const s = this.summary()
    if (!s) return undefined
    if (LIVE_STATES.includes(s.state)) {
      this.markEnded("interrupted", "The run stopped because its computer went offline. The conversation is kept.")
    }
    return this.summary()?.state
  }

  /** Its computer was removed: a live run on that device ends as "stopped" (the same path Stop uses, so watchers see it),
   *  and the runner connections close 4401. Ended before the sockets close, so no "disconnected" notice follows. */
  revokeRunner(deviceId: string): boolean {
    const s = this.summary()
    if (!s || this.runDevice() !== deviceId || !LIVE_STATES.includes(s.state)) return false
    this.markEnded("stopped", "Computer removed")
    for (const runner of this.ctx.getWebSockets("runner")) {
      try { runner.close(4401, "revoked") } catch { /* gone */ }
    }
    return true
  }

  /** Plain text of the conversation so far, for the next agent in a chat. Null if the user doesn't own the run. */
  transcript(uid: string): string | null {
    if (!this.owns(uid)) return null
    // Rewinds drop the messages after the one they name, like the helper does.
    const live: any[] = []
    for (const e of this.events() as any[]) {
      if (e.type !== "rewind") { live.push(e); continue }
      const i = live.findIndex((x) => x.type === "text" && x.role === "user" && x.id === e.to)
      if (i >= 0) live.length = i
    }
    const asked = new Map<string, any[]>()
    const lines: string[] = []
    const say = (v: unknown) => (Array.isArray(v) ? v.join(", ") : v == null || v === "" ? "(no answer)" : String(v))
    for (const e of live) {
      if (e.type === "text" && e.role === "user") lines.push(`Developer: ${e.text}`)
      else if (e.type === "text" && e.role === "agent" && String(e.text ?? "").trim()) lines.push(`You: ${e.text.trim()}`)
      else if (e.type === "question") asked.set(e.id, e.questions ?? [])
      else if (e.type === "question-answered" && e.value && asked.has(e.id)) {
        const answers = asked.get(e.id)!.map((q: any) => `- ${q.question}\n  → ${say(e.value[q.question])}`)
        lines.push(`You asked (ask_user), and the developer answered:\n${answers.join("\n")}`)
      }
    }
    const text = lines.join("\n\n")
    return text.length > 60_000 ? `[earlier conversation cut]\n…${text.slice(-60_000)}` : text
  }

  /** First event of a run that continues another agent's conversation. */
  divider(label: string) {
    this.emit({ type: "divider", label })
  }

  /** Delete the run: stop it if it's live, then drop its event log and files. Only the owner. */
  async destroy(uid: string): Promise<boolean> {
    if (!this.owns(uid)) return false
    const s = this.summary()
    if (s && LIVE_STATES.includes(s.state)) this.command(uid, "stop", {})
    // Browsers and the runner both: a runner left attached would keep writing into tables deleteAll() just dropped.
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.close(4404, "deleted") } catch { /* gone */ }
    }
    this.deleted = true // this instance's tables are gone until it is rebuilt; socket callbacks must not touch them
    await this.ctx.storage.deleteAll()
    return true
  }

  async fetch(req: Request) {
    const url = new URL(req.url)
    if (req.headers.get("upgrade") !== "websocket") return new Response("expected websocket", { status: 426 })
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)

    if (url.pathname === "/browser") {
      if (!this.owns(url.searchParams.get("uid") ?? "")) return new Response("not found", { status: 404 })
      this.ctx.acceptWebSocket(server, ["browser"])
      server.send(JSON.stringify({ type: "hello", session: this.summary(), events: this.events() }))
      return new Response(null, { status: 101, webSocket: client })
    }

    if (url.pathname === "/runner") {
      // The Worker verified the device access token and set these headers (it strips any copy a client sent).
      if (!this.allows(req.headers.get("x-clearspec-uid") ?? "", req.headers.get("x-clearspec-device") ?? "")) {
        return new Response("forbidden", { status: 403 })
      }
      for (const old of this.ctx.getWebSockets("runner")) old.close(4000, "replaced")
      this.ctx.acceptWebSocket(server, ["runner"])
      // Tell the runner how many messages we already have, so it resends only what we missed.
      server.send(JSON.stringify({ t: "resume", received: this.get("received") ?? 0 }))
      return new Response(null, { status: 101, webSocket: client })
    }
    return new Response("not found", { status: 404 })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (this.deleted) return
    if (!this.ctx.getTags(ws).includes("runner")) return // browsers only listen; commands come over HTTP
    const m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw))
    this.set("received", (this.get("received") ?? 0) + 1)

    if (m.t === "started") {
      const s = this.summary()
      if (s) this.set("summary", { ...s, agentName: m.session.agentName ?? s.agentName, model: m.session.model ?? s.model, projectDir: m.session.projectDir ?? s.projectDir, state: m.session.state ?? s.state })
      this.touch()
    } else if (m.t === "event") {
      const e = m.e
      if (e.type === "status") {
        const s = this.summary()
        if (s) this.set("summary", { ...s, state: e.state })
        this.touch()
      } else if (Date.now() - this.lastTouch > 5_000) {
        this.touch() // activity, at most every 5 s, so the chat list's "last activity" stays current
      }
      if (e.type === "slots") {
        const s = this.summary()
        if (s) this.set("summary", { ...s, slots: { interview: e.interview, spec: e.spec, addons: e.addons ?? [] } })
      }
      if (e.type === "models") {
        const s = this.summary()
        if (s && e.current) this.set("summary", { ...s, model: e.current })
      }
      if (e.type === "title") {
        const s = this.summary()
        const owner = this.get("owner")
        if (s && owner) {
          const hub = this.env.USER_HUB.get(this.env.USER_HUB.idFromName(owner)) as any
          this.ctx.waitUntil(Promise.resolve(hub.nameChat(s.id, s.idea, String(e.title ?? ""))).catch(() => {}))
        }
      }
      this.store(e)
      this.broadcast(e)
    } else if (m.t === "file") {
      const bin = Uint8Array.from(atob(m.data), (c) => c.charCodeAt(0))
      this.sql.exec(
        `INSERT INTO files (path, data, mtime) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET data = excluded.data, mtime = excluded.mtime`,
        String(m.path), bin.buffer, Number(m.mtime) || Date.now(),
      )
    } else if (m.t === "done") {
      this.set("done", true)
    }
  }

  async webSocketClose(ws: WebSocket) {
    if (this.deleted) return
    if (!this.ctx.getTags(ws).includes("runner")) return
    if (this.get("done") || this.ctx.getWebSockets("runner").length) return
    const s = this.summary()
    if (s && !["done", "stopped", "error"].includes(s.state)) {
      this.emit({
        type: "notice", severity: "warning", kind: "stall",
        title: "Your computer disconnected",
        description: "The run continues when the computer reconnects. If you closed it, start clearspec on that computer again.",
      })
    }
  }

  async webSocketError(ws: WebSocket) {
    await this.webSocketClose(ws)
  }
}
