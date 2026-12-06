// One per GitHub user: their paired computers (live connector WebSockets), requests to those computers,
// and their list of runs.
import { DurableObject } from "cloudflare:workers"
import type { Env } from "./env"
import type { RunSummary } from "./run"
import { randomId, randomToken, safeEqual, sha256 } from "./util"

export type Connector = {
  id: string
  name: string
  platform: string
  version: string
  cwd: string
  online: boolean
  lastSeen: number
  createdAt: number
}

/** A named place to start chats: an agent, model and effort, and the folder each computer uses for it. */
export type Environment = {
  id: string
  name: string
  agentId: string
  model: string
  effort: string
  targets: Record<string, string>
  /** Icon name picked for the sidebar section; "" or missing = the default folder. */
  icon?: string
  createdAt: string
}

/** A conversation: one or more runs. `id` is the first run's id. `status` is the latest run's state. */
export type Chat = {
  id: string
  title: string
  envId: string | null
  deviceId: string
  agentId: string
  agentName: string
  model: string
  projectDir: string
  status: string
  lastActivity: number
  archived: boolean
  /** Listed under Pinned instead of its environment or Recent. */
  pinned: boolean
  /** Icon name picked for the sidebar row; "" = none. */
  icon: string
  /** The agent finished and the chat hasn't been opened since. */
  unread: boolean
  runIds: string[]
}

/** A run that has said nothing for this long is treated as lost. Agents go quiet while a long command runs,
 *  so this is generous. */
const STALE_AFTER_MS = 30 * 60_000

/** First line of the idea, max 80 characters. */
export function chatTitle(idea: string) {
  return idea.split("\n")[0].trim().slice(0, 80) || "Untitled chat"
}

const FILLER = /^(i have got|i have|i've got|i'd like to|i want to|we need to|we need|we want to|please|can you|could you|help me( to)?|let's|lets)\s+/i

/** A short name for a chat the agent never named: the idea's first line without filler, at most 40 characters on a word. */
export function fallbackTitle(idea: string) {
  const first = chatTitle(idea)
  let s = first
  for (let i = 0; i < 2; i++) s = s.replace(FILLER, "")
  if (s.length < 8) return first.slice(0, 40)
  let out = s.length <= 40 ? s : s.slice(0, 41).replace(/\s+\S*$/, "")
  out = out.replace(/[\s,;:.-]+$/, "")
  return out.charAt(0).toUpperCase() + out.slice(1)
}

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }

export class UserHub extends DurableObject<Env> {
  sql: SqlStorage
  pending = new Map<string, Pending>()

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS connectors (id TEXT PRIMARY KEY, name TEXT, platform TEXT, version TEXT, cwd TEXT, secret_hash TEXT, created REAL, last_seen REAL)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, created REAL, json TEXT)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS environments (id TEXT PRIMARY KEY, name TEXT, json TEXT, created REAL)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, title TEXT, env_id TEXT, device_id TEXT, agent_id TEXT, agent_name TEXT, model TEXT, project_dir TEXT, status TEXT, last_activity REAL, archived INTEGER DEFAULT 0, run_ids TEXT, deleted INTEGER DEFAULT 0)`)
    this.addColumn("chats", "pinned", "INTEGER DEFAULT 0")
    this.addColumn("chats", "icon", "TEXT DEFAULT ''")
    this.addColumn("chats", "unread", "INTEGER DEFAULT 0")
    this.sql.exec(`CREATE TABLE IF NOT EXISTS caps (device_id TEXT, agent_id TEXT, json TEXT, at REAL, PRIMARY KEY (device_id, agent_id))`)
  }

  /** Adds a column to a table that older deploys created without it. */
  private addColumn(table: string, column: string, type: string) {
    const have = this.sql.exec(`SELECT 1 FROM pragma_table_info(?) WHERE name = ?`, table, column).toArray().length > 0
    if (!have) this.sql.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`)
  }

  // ---------- computers ----------

  async addConnector(uid: string, info: { name?: string; platform?: string; version?: string }) {
    const id = randomId(5)
    const secret = randomToken(24)
    this.sql.exec(
      `INSERT INTO connectors (id, name, platform, version, cwd, secret_hash, created, last_seen) VALUES (?, ?, ?, ?, '', ?, ?, ?)`,
      id, String(info.name ?? "Computer").slice(0, 80), String(info.platform ?? ""), String(info.version ?? ""), await sha256(secret), Date.now(), Date.now(),
    )
    return { id, token: `${uid}.${id}.${secret}` }
  }

  listConnectors(): Connector[] {
    return this.sql.exec(`SELECT * FROM connectors ORDER BY created`).toArray().map((r) => ({
      id: r.id as string, name: r.name as string, platform: r.platform as string, version: r.version as string, cwd: r.cwd as string,
      online: this.ctx.getWebSockets(r.id as string).length > 0, lastSeen: r.last_seen as number, createdAt: r.created as number,
    }))
  }

  removeConnector(id: string) {
    for (const ws of this.ctx.getWebSockets(id)) {
      try { ws.send(JSON.stringify({ t: "revoked" })); ws.close(4401, "revoked") } catch { /* gone */ }
    }
    this.sql.exec(`DELETE FROM connectors WHERE id = ?`, id)
  }

  private socket(id: string) {
    const ws = this.ctx.getWebSockets(id).at(-1) // newest: a replaced socket can linger, closing, until its dead peer times out
    if (!ws) throw new Error("That computer is offline. Run `clearspec connect` on it.")
    return ws
  }

  startRun(connectorId: string, msg: { runId: string; runToken: string; body: unknown }) {
    this.socket(connectorId).send(JSON.stringify({ t: "start", ...msg }))
  }

  /** Ask a computer something (its agents, models, a folder dialog) and wait for the answer. */
  rpc(connectorId: string, method: string, body: unknown, timeoutMs = 60_000): Promise<unknown> {
    const ws = this.socket(connectorId)
    const id = randomId(6)
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(id); reject(new Error("The computer didn't answer in time.")) }, timeoutMs)
      this.pending.set(id, { resolve, reject, timer })
      ws.send(JSON.stringify({ t: "rpc", id, method, body }))
    })
  }

  // ---------- runs ----------

  addRun(summary: RunSummary) {
    this.sql.exec(`INSERT INTO runs (id, created, json) VALUES (?, ?, ?)`, summary.id, Date.now(), JSON.stringify(summary))
  }

  listRuns(limit = 30): RunSummary[] {
    return this.sql.exec(`SELECT json FROM runs ORDER BY created DESC LIMIT ?`, limit).toArray().map((r) => JSON.parse(r.json as string))
  }

  // ---------- environments ----------

  listEnvironments(): Environment[] {
    return this.sql.exec(`SELECT json FROM environments ORDER BY created`).toArray().map((r) => JSON.parse(r.json as string))
  }

  getEnvironment(id: string): Environment | null {
    const r = this.sql.exec(`SELECT json FROM environments WHERE id = ?`, id).toArray()[0]
    return r ? JSON.parse(r.json as string) : null
  }

  saveEnvironment(env: Environment) {
    this.sql.exec(
      `INSERT OR REPLACE INTO environments (id, name, json, created) VALUES (?, ?, ?, ?)`,
      env.id, env.name, JSON.stringify(env), Date.parse(env.createdAt) || Date.now(),
    )
  }

  /** Chats keep their envId; they just show under Recent once the environment is gone. */
  deleteEnvironment(id: string) {
    this.sql.exec(`DELETE FROM environments WHERE id = ?`, id)
  }

  // ---------- chats ----------

  /** Every run without a chat gets one (id = the run's id). Tombstoned chats keep their run ids, so INSERT OR IGNORE
   *  plus the "known" check keeps deleted chats from coming back. */
  private backfillChats() {
    const known = new Set<string>()
    const rows = this.sql.exec(`SELECT id, run_ids FROM chats`).toArray()
    const continued = new Set<string>() // runs that continue another chat (not its first run)
    for (const r of rows) {
      known.add(r.id as string)
      for (const x of JSON.parse(r.run_ids as string) as string[]) { known.add(x); if (x !== r.id) continued.add(x) }
    }
    // An older build gave a continued run its own chat too; drop those duplicates (the run stays in its real chat).
    for (const r of rows) if (continued.has(r.id as string)) this.sql.exec(`DELETE FROM chats WHERE id = ?`, r.id)
    for (const r of this.sql.exec(`SELECT json, created FROM runs ORDER BY created`).toArray()) {
      const s = JSON.parse(r.json as string) as RunSummary
      if (known.has(s.id)) continue
      this.sql.exec(
        `INSERT OR IGNORE INTO chats (id, title, env_id, device_id, agent_id, agent_name, model, project_dir, status, last_activity, archived, run_ids, deleted)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0)`,
        s.id, chatTitle(s.idea ?? ""), s.connectorId ?? "", s.agent, s.agentName, s.model ?? "", s.projectDir ?? "",
        s.state ?? "done", r.created as number, JSON.stringify([s.id]),
      )
    }
  }

  private toChat(r: Record<string, any>): Chat {
    return {
      id: r.id, title: r.title, envId: r.env_id ?? null, deviceId: r.device_id, agentId: r.agent_id, agentName: r.agent_name,
      model: r.model, projectDir: r.project_dir, status: r.status, lastActivity: Number(r.last_activity), archived: !!r.archived,
      pinned: !!r.pinned, icon: r.icon ?? "", unread: !!r.unread,
      runIds: JSON.parse(r.run_ids as string),
    }
  }

  /** A chat still marked running but silent for a long time has lost its helper: end it rather than show "Working" forever.
   *  The run is asked in the background, so the list stays fast and the next read shows the result. */
  private reapStale() {
    const cutoff = Date.now() - STALE_AFTER_MS
    const rows = this.sql.exec(
      `SELECT id, run_ids FROM chats WHERE deleted = 0 AND status IN ('starting','running') AND last_activity < ?`, cutoff,
    ).toArray()
    for (const r of rows) {
      const latest = (JSON.parse(r.run_ids as string) as string[]).at(-1)
      if (!latest) continue
      const stub = this.env.RUN.get(this.env.RUN.idFromName(latest)) as any
      this.ctx.waitUntil(
        Promise.resolve(stub.interrupt())
          .then((state: string | undefined) => { if (state) this.touchChat(latest, { status: state }) })
          .catch(() => { this.sql.exec(`UPDATE chats SET status = 'interrupted' WHERE id = ?`, r.id) }),
      )
    }
  }

  listChats(o: { q?: string; env?: string; archived?: boolean; pinned?: boolean; needs?: boolean; cursor?: string; limit: number }): { items: Chat[]; next: string | null } {
    this.backfillChats()
    this.reapStale()
    const where = ["deleted = 0", o.archived ? "archived = 1" : "archived = 0"]
    const args: unknown[] = []
    if (o.needs) where.push(`status = 'waiting'`)
    if (o.pinned !== undefined) where.push(o.pinned ? "pinned = 1" : "pinned = 0")
    if (o.env) { where.push(`env_id = ?`); args.push(o.env) }
    const q = o.q?.trim().toLowerCase()
    if (q) {
      const like = `%${q.replace(/[!%_]/g, (c) => "!" + c)}%`
      where.push(`(lower(title) LIKE ? ESCAPE '!' OR env_id IN (SELECT id FROM environments WHERE lower(name) LIKE ? ESCAPE '!'))`)
      args.push(like, like)
    }
    const cur = o.cursor ? /^(\d+(?:\.\d+)?):([a-f0-9]+)$/.exec(o.cursor) : null
    if (cur) {
      where.push(`(last_activity < ? OR (last_activity = ? AND id < ?))`)
      args.push(Number(cur[1]), Number(cur[1]), cur[2])
    }
    const rows = this.sql.exec(
      `SELECT * FROM chats WHERE ${where.join(" AND ")} ORDER BY last_activity DESC, id DESC LIMIT ?`, ...args, o.limit + 1,
    ).toArray()
    const items = rows.slice(0, o.limit).map((r) => this.toChat(r))
    const last = items.at(-1)
    return { items, next: rows.length > o.limit && last ? `${last.lastActivity}:${last.id}` : null }
  }

  getChat(id: string): Chat | null {
    this.backfillChats()
    const r = this.sql.exec(`SELECT * FROM chats WHERE id = ? AND deleted = 0`, id).toArray()[0]
    return r ? this.toChat(r) : null
  }

  updateChat(id: string, patch: { title?: string; archived?: boolean; pinned?: boolean; icon?: string; envId?: string | null }): Chat | null {
    const c = this.getChat(id)
    if (!c) return null
    const title = patch.title?.trim().slice(0, 80) || c.title
    const archived = patch.archived ?? c.archived
    const envId = patch.envId !== undefined ? patch.envId : c.envId
    const pinned = !archived && (patch.pinned ?? c.pinned) // archiving unpins
    const icon = patch.icon ?? c.icon
    this.sql.exec(`UPDATE chats SET title = ?, archived = ?, pinned = ?, icon = ?, env_id = ? WHERE id = ?`, title, archived ? 1 : 0, pinned ? 1 : 0, icon, envId, id)
    return this.getChat(id)
  }

  /** The agent's name for a new chat. Only replaces the automatic title, never one the developer typed. */
  nameChat(firstRunId: string, idea: string, title: string) {
    const next = title.trim().slice(0, 80)
    if (next) this.sql.exec(`UPDATE chats SET title = ? WHERE id = ? AND title IN (?, ?)`, next, firstRunId, chatTitle(idea), fallbackTitle(idea))
  }

  /** The first turn has ended and the agent hasn't named the chat: use the short fallback name. Never replaces a developer's title. */
  nameFallback(firstRunId: string, idea: string) {
    this.sql.exec(`UPDATE chats SET title = ? WHERE id = ? AND title = ?`, fallbackTitle(idea), firstRunId, chatTitle(idea))
  }

  markChatRead(id: string) {
    this.sql.exec(`UPDATE chats SET unread = 0 WHERE id = ?`, id)
  }

  addChat(s: RunSummary, envId: string | null) {
    this.sql.exec(
      `INSERT INTO chats (id, title, env_id, device_id, agent_id, agent_name, model, project_dir, status, last_activity, archived, run_ids, deleted)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0)`,
      s.id, chatTitle(s.idea), envId, s.connectorId ?? "", s.agent, s.agentName, s.model ?? "", s.projectDir ?? "",
      s.state, Date.now(), JSON.stringify([s.id]),
    )
  }

  /** A new run continues the chat: it becomes the latest run, and the chat takes its agent and folder. */
  appendRun(chatId: string, s: RunSummary) {
    const c = this.getChat(chatId)
    if (!c) return
    this.sql.exec(
      `UPDATE chats SET run_ids = ?, device_id = ?, agent_id = ?, agent_name = ?, model = ?, project_dir = ?, status = ?, last_activity = ? WHERE id = ?`,
      JSON.stringify([...c.runIds, s.id]), s.connectorId ?? "", s.agent, s.agentName, s.model ?? "", s.projectDir ?? "", s.state, Date.now(), chatId,
    )
  }

  /** Run state changes. Only the chat's latest run sets the chat's status. Finishing marks the chat unread. */
  touchChat(runId: string, patch: { status?: string; lastActivity?: number }) {
    const r = this.sql.exec(
      `SELECT id, run_ids, status, last_activity FROM chats WHERE deleted = 0 AND EXISTS (SELECT 1 FROM json_each(chats.run_ids) WHERE value = ?)`, runId,
    ).toArray()[0]
    if (!r) return
    const latest = (JSON.parse(r.run_ids as string) as string[]).at(-1) === runId
    const status = latest && patch.status ? patch.status : (r.status as string)
    const last = Math.max(Number(r.last_activity) || 0, patch.lastActivity ?? 0)
    const finished = (s: string) => s === "idle" || s === "done"
    const justFinished = finished(status) && !finished(r.status as string)
    this.sql.exec(`UPDATE chats SET status = ?, last_activity = ?, unread = CASE WHEN ? THEN 1 ELSE unread END WHERE id = ?`, status, last, justFinished ? 1 : 0, r.id)
  }

  /** Deletes the chat's run index rows; the row stays with deleted=1 as a tombstone. */
  tombstoneChat(id: string) {
    const r = this.sql.exec(`SELECT run_ids FROM chats WHERE id = ?`, id).toArray()[0]
    if (!r) return
    for (const rid of JSON.parse(r.run_ids as string) as string[]) this.sql.exec(`DELETE FROM runs WHERE id = ?`, rid)
    this.sql.exec(`UPDATE chats SET deleted = 1 WHERE id = ?`, id)
  }

  runSummary(id: string): RunSummary | null {
    const r = this.sql.exec(`SELECT json FROM runs WHERE id = ?`, id).toArray()[0]
    return r ? JSON.parse(r.json as string) : null
  }

  // ---------- capabilities (agents and models per computer, from the last agent-info answer) ----------

  saveCaps(deviceId: string, agentId: string, data: unknown) {
    this.sql.exec(`INSERT OR REPLACE INTO caps (device_id, agent_id, json, at) VALUES (?, ?, ?, ?)`, deviceId, agentId, JSON.stringify(data ?? {}), Date.now())
  }

  capabilities(deviceId: string): { agents: Record<string, unknown>[]; at: number } {
    const rows = this.sql.exec(`SELECT agent_id, json, at FROM caps WHERE device_id = ?`, deviceId).toArray()
    const agents = rows.map((r) => {
      const info = (JSON.parse((r.json as string) ?? "{}") ?? {}) as Record<string, any>
      const models = Array.isArray(info.models)
        ? info.models.map((m: any) => ({
          id: String(m.id ?? m.value ?? ""),
          label: String(m.label ?? m.name ?? m.id ?? m.value ?? ""),
          ...(Array.isArray(m.efforts) ? { efforts: m.efforts } : {}),
        }))
        : []
      return {
        id: r.agent_id as string,
        name: r.agent_id as string,
        available: !info.error,
        ...(info.signedIn !== undefined ? { signedIn: !!info.signedIn } : {}),
        models,
        ...(info.defaultModel ? { defaultModel: String(info.defaultModel) } : {}),
      }
    })
    return { agents, at: rows.reduce((m, r) => Math.max(m, Number(r.at) || 0), 0) }
  }

  /** A computer said hello with the runs it still holds. Its live chats whose latest run isn't among them have ended. */
  private reconcileLive(deviceId: string, live: string[]) {
    const rows = this.sql.exec(
      `SELECT run_ids FROM chats WHERE deleted = 0 AND device_id = ? AND status IN ('starting','running','waiting')`, deviceId,
    ).toArray()
    for (const r of rows) {
      const latest = (JSON.parse(r.run_ids as string) as string[]).at(-1)
      if (!latest || live.includes(latest)) continue
      const stub = this.env.RUN.get(this.env.RUN.idFromName(latest)) as any
      this.ctx.waitUntil(
        Promise.resolve(stub.interrupt())
          .then((state: string | undefined) => { if (state) this.touchChat(latest, { status: state }) })
          .catch(() => { /* run gone; the chat keeps its last status */ }),
      )
    }
  }

  // ---------- connector WebSocket ----------

  async fetch(req: Request) {
    const url = new URL(req.url)
    if (url.pathname !== "/connector" || req.headers.get("upgrade") !== "websocket") return new Response("not found", { status: 404 })
    const [, id, secret] = (url.searchParams.get("token") ?? "").split(".")
    const row = id ? this.sql.exec(`SELECT secret_hash FROM connectors WHERE id = ?`, id).toArray()[0] : undefined
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    if (!row || !secret || !safeEqual(await sha256(secret), row.secret_hash as string)) {
      server.accept()
      server.close(4401, "unknown computer")
      return new Response(null, { status: 101, webSocket: client })
    }
    for (const old of this.ctx.getWebSockets(id)) old.close(4000, "replaced")
    this.ctx.acceptWebSocket(server, [id])
    this.sql.exec(`UPDATE connectors SET last_seen = ? WHERE id = ?`, Date.now(), id)
    return new Response(null, { status: 101, webSocket: client })
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const id = this.ctx.getTags(ws)[0]
    const m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw))
    if (m.t === "hello") {
      this.sql.exec(`UPDATE connectors SET name = ?, platform = ?, version = ?, cwd = ?, last_seen = ? WHERE id = ?`,
        String(m.name ?? "").slice(0, 80), String(m.platform ?? ""), String(m.version ?? ""), String(m.cwd ?? ""), Date.now(), id)
      ws.send(JSON.stringify({ t: "ready" }))
      // Helpers from before this field existed don't send `runs`; then there is nothing to reconcile.
      if (Array.isArray(m.runs)) this.reconcileLive(id, m.runs.map(String))
    } else if (m.t === "rpc-result") {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      clearTimeout(p.timer)
      if (m.ok) p.resolve(m.data); else p.reject(new Error(m.error ?? "failed"))
    } else if (m.t === "ping") {
      this.sql.exec(`UPDATE connectors SET last_seen = ? WHERE id = ?`, Date.now(), id)
    }
  }

  async webSocketClose(ws: WebSocket) {
    const id = this.ctx.getTags(ws)[0]
    this.sql.exec(`UPDATE connectors SET last_seen = ? WHERE id = ?`, Date.now(), id)
  }
}

/** Singleton: short pairing codes → the user who asked for them. */
export class Pairing extends DurableObject<Env> {
  sql: SqlStorage
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`CREATE TABLE IF NOT EXISTS codes (code TEXT PRIMARY KEY, uid TEXT, login TEXT, expires REAL)`)
  }

  create(uid: string, login: string) {
    this.sql.exec(`DELETE FROM codes WHERE expires < ? OR uid = ?`, Date.now(), uid)
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I
    const pick = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => alphabet[b % alphabet.length]).join("")
    const code = `${pick()}-${pick()}`
    const expires = Date.now() + 15 * 60_000
    this.sql.exec(`INSERT INTO codes (code, uid, login, expires) VALUES (?, ?, ?, ?)`, code, uid, login, expires)
    return { code, expires }
  }

  claim(code: string): { uid: string; login: string } | null {
    const row = this.sql.exec(`SELECT uid, login, expires FROM codes WHERE code = ?`, code).toArray()[0]
    this.sql.exec(`DELETE FROM codes WHERE code = ?`, code)
    if (!row || (row.expires as number) < Date.now()) return null
    return { uid: row.uid as string, login: row.login as string }
  }
}
