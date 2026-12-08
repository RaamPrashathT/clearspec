// One per GitHub user: their paired computers (live connector WebSockets), requests to those computers,
// and their list of runs.
import { DurableObject } from "cloudflare:workers"
import type { Env } from "./env"
import type { RunSummary } from "./run"
import { REAUTH_ANSWER_MS, reauthIntervalMs, signedMessage, type SignPurpose } from "./device-input"
import { fromB64url, randomId, randomToken, sha256 } from "./util"
import { STALE_MS, checkRow, hitRow, linkUserKey, type LimitRow } from "./limits"
import { deviceState, type DeviceState } from "./device-state.ts"

export type Connector = {
  id: string
  name: string
  platform: string
  version: string
  cwd: string
  /** Socket open right now. */
  online: boolean
  /** What the web app shows: online, reconnecting, offline or needs-update (device-state.ts). */
  state: DeviceState
  lastSeen: number
  createdAt: number
  /** Folders of this computer's environments that the computer reported missing. */
  missingFolders: string[]
}

/** The folders the environments use on one computer, each once. */
export function foldersOf(envs: Environment[], deviceId: string): string[] {
  return [...new Set(envs.map((e) => e.targets?.[deviceId]).filter((f): f is string => !!f))]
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
    this.sql.exec(`DROP TABLE IF EXISTS connectors`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, name TEXT, platform TEXT, version TEXT, cwd TEXT, alg TEXT, public_key TEXT, fp_hash TEXT, created REAL, last_seen REAL, revoked_at REAL)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS nonces (nonce TEXT PRIMARY KEY, device_id TEXT, exp REAL)`)
    // 'challenge' nonces come from challenge(); 'reauth' nonces are sent by the alarm on an open connection.
    this.addColumn("nonces", "purpose", "TEXT DEFAULT 'challenge'")
    // The next time the alarm asks this device for a reauth nonce (ms since epoch); NULL until its first connection.
    this.addColumn("devices", "reauth_at", "REAL")
    // Folders of this computer's environments that it reported missing on its last answer (JSON array of paths).
    this.addColumn("devices", "missing_folders", "TEXT DEFAULT '[]'")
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

  /** The computer this sign-in is (spec: "Device identity and re-adding"): a device of this user with the same public key,
   *  else the same fingerprint hash. Removed (revoked) rows count. The most recently seen match wins. Null when none. */
  matchDevice(pub: string, fpHash: string): { id: string; name: string; revokedAt: number | null } | null {
    const r = this.sql.exec(
      `SELECT id, name, revoked_at FROM devices
       WHERE public_key = ? OR fp_hash = ?
       ORDER BY (public_key = ?) DESC, last_seen DESC LIMIT 1`,
      pub, fpHash, pub,
    ).toArray()[0]
    return r ? { id: r.id as string, name: r.name as string, revokedAt: (r.revoked_at as number | null) ?? null } : null
  }

  /** A device signs in: a match (see matchDevice) is reused under the same id, with its new key and details, and is
   *  active again. Otherwise a new device is created. */
  registerDevice(d: { pub: string; name: string; platform: string; version: string }, fpHash: string): { deviceId: string } {
    const now = Date.now()
    const name = d.name.slice(0, 80)
    const match = this.matchDevice(d.pub, fpHash)
    if (match) {
      this.sql.exec(
        `UPDATE devices SET name = ?, platform = ?, version = ?, public_key = ?, fp_hash = ?, revoked_at = NULL, reauth_at = NULL, last_seen = ? WHERE id = ?`,
        name, d.platform, d.version, d.pub, fpHash, now, match.id,
      )
      this.sql.exec(`DELETE FROM nonces WHERE device_id = ?`, match.id)
      return { deviceId: match.id }
    }
    const id = randomId(5)
    this.sql.exec(
      `INSERT INTO devices (id, name, platform, version, cwd, alg, public_key, fp_hash, created, last_seen, revoked_at) VALUES (?, ?, ?, ?, '', 'ed25519', ?, ?, ?, ?, NULL)`,
      id, name, d.platform, d.version, d.pub, fpHash, now, now,
    )
    return { deviceId: id }
  }

  /** A removed computer's row, for the Allow page: its name and when it was removed. Null for an active or unknown id. */
  revokedDevice(id: string): { id: string; name: string; revokedAt: number } | null {
    const r = this.sql.exec(`SELECT id, name, revoked_at FROM devices WHERE id = ? AND revoked_at IS NOT NULL`, id).toArray()[0]
    return r ? { id: r.id as string, name: r.name as string, revokedAt: r.revoked_at as number } : null
  }

  /** Deletes a removed computer for good, with its capability rows. Environments and chats keep their (now dangling) ids.
   *  False when the device is missing or not removed. */
  deleteRevokedDevice(id: string): boolean {
    const r = this.sql.exec(`SELECT revoked_at FROM devices WHERE id = ?`, id).toArray()[0]
    if (!r || r.revoked_at == null) return false
    this.sql.exec(`DELETE FROM devices WHERE id = ?`, id)
    this.sql.exec(`DELETE FROM caps WHERE device_id = ?`, id)
    this.sql.exec(`DELETE FROM nonces WHERE device_id = ?`, id)
    return true
  }

  isActive(deviceId: string): boolean {
    return this.sql.exec(`SELECT 1 FROM devices WHERE id = ? AND revoked_at IS NULL`, deviceId).toArray().length > 0
  }

  /** A single-use nonce for one device, valid 60 s. Null when the device is unknown or revoked. */
  challenge(deviceId: string): { nonce: string; exp: number } | null {
    const now = Date.now()
    this.sql.exec(`DELETE FROM nonces WHERE exp < ? AND purpose = 'challenge'`, now)
    if (!this.isActive(deviceId)) return null
    const nonce = randomToken(32)
    const exp = now + 60_000
    this.sql.exec(`INSERT INTO nonces (nonce, device_id, exp, purpose) VALUES (?, ?, ?, 'challenge')`, nonce, deviceId, exp)
    return { nonce, exp }
  }

  /** True when the nonce was issued to this device for this purpose (reauth nonces come from the alarm, the rest from
   *  challenge()), hasn't expired, the device isn't revoked, and the Ed25519 signature over signedMessage(kind, ...)
   *  verifies with the device's public key. The nonce is spent once found. */
  async verifySigned(kind: SignPurpose, deviceId: string, nonce: string, sig: string, origin: string): Promise<boolean> {
    try {
      const purpose = kind === "reauth" ? "reauth" : "challenge"
      const row = this.sql.exec(`SELECT exp FROM nonces WHERE nonce = ? AND device_id = ? AND purpose = ?`, nonce, deviceId, purpose).toArray()[0]
      if (!row) return false
      this.sql.exec(`DELETE FROM nonces WHERE nonce = ?`, nonce)
      if ((row.exp as number) < Date.now()) return false
      const dev = this.sql.exec(`SELECT public_key FROM devices WHERE id = ? AND revoked_at IS NULL`, deviceId).toArray()[0]
      if (!dev) return false
      const key = await crypto.subtle.importKey("raw", fromB64url(dev.public_key as string), { name: "Ed25519" }, false, ["verify"])
      const message = signedMessage(kind, origin, deviceId, nonce)
      return await crypto.subtle.verify({ name: "Ed25519" }, key, fromB64url(sig), new TextEncoder().encode(message))
    } catch {
      return false
    }
  }

  listConnectors(): Connector[] {
    const now = Date.now()
    const minVersion = this.env.MIN_HELPER_VERSION || null
    const envs = this.listEnvironments()
    return this.sql.exec(`SELECT * FROM devices WHERE revoked_at IS NULL ORDER BY created`).toArray().map((r) => {
      const id = r.id as string
      const online = this.ctx.getWebSockets(id).length > 0
      const version = r.version as string
      const lastSeen = r.last_seen as number
      // Only folders the environments still use: a folder that was changed away from is no longer reported.
      const wanted = foldersOf(envs, id)
      const missingFolders = (JSON.parse((r.missing_folders as string) || "[]") as string[]).filter((p) => wanted.includes(p))
      return {
        id, name: r.name as string, platform: r.platform as string, version, cwd: r.cwd as string,
        online, state: deviceState({ online, lastSeen, version, now, minVersion }), lastSeen, createdAt: r.created as number,
        missingFolders,
      }
    })
  }

  /** Stores a computer's folder answer: the folders it doesn't have. */
  private storeFolders(deviceId: string, folders: unknown) {
    const missing = (Array.isArray(folders) ? folders : [])
      .filter((f: any) => f && typeof f.path === "string" && !f.exists)
      .map((f: any) => String(f.path).slice(0, 500))
    this.sql.exec(`UPDATE devices SET missing_folders = ? WHERE id = ?`, JSON.stringify(missing), deviceId)
  }

  /** Asks a connected computer to check its folders again, after an environment's folder changed. Nothing if offline. */
  askFolders(deviceId: string) {
    const ws = this.ctx.getWebSockets(deviceId).at(-1)
    if (!ws) return
    try { ws.send(JSON.stringify({ t: "folders?", folders: foldersOf(this.listEnvironments(), deviceId) })) } catch { /* gone */ }
  }

  /** Removed computers, newest removal first. Their rows, ids and fingerprint hashes stay, so signing in again finds them. */
  listRevoked(): { id: string; name: string; platform: string; revokedAt: number }[] {
    return this.sql.exec(`SELECT id, name, platform, revoked_at FROM devices WHERE revoked_at IS NOT NULL ORDER BY revoked_at DESC`).toArray().map((r) => ({
      id: r.id as string, name: r.name as string, platform: r.platform as string, revokedAt: r.revoked_at as number,
    }))
  }

  /** Removes a computer: its key goes, so no new challenge or signature works; its open connection is told and closed; its
   *  live runs end as "Computer removed". The row, environments and chats stay. */
  async revokeDevice(id: string): Promise<void> {
    this.sql.exec(`UPDATE devices SET revoked_at = COALESCE(revoked_at, ?), public_key = NULL WHERE id = ?`, Date.now(), id)
    this.sql.exec(`DELETE FROM nonces WHERE device_id = ?`, id)
    for (const ws of this.ctx.getWebSockets(id)) {
      try { ws.send(JSON.stringify({ t: "revoked" })); ws.close(4401, "revoked") } catch { /* gone */ }
    }
    // Only the latest run of a chat can be live, and the chat's status says so (see touchChat).
    const live = this.sql.exec(
      `SELECT run_ids FROM chats WHERE deleted = 0 AND device_id = ? AND status IN ('starting','running','waiting')`, id,
    ).toArray()
    const runIds = live.map((r) => (JSON.parse(r.run_ids as string) as string[]).at(-1)).filter((x): x is string => !!x)
    await Promise.all(runIds.map((rid) =>
      (this.env.RUN.get(this.env.RUN.idFromName(rid)) as any).revokeRunner(id).catch(() => { /* run gone */ }),
    ))
  }

  private socket(id: string) {
    const ws = this.ctx.getWebSockets(id).at(-1) // newest: a replaced socket can linger, closing, until its dead peer times out
    if (!ws) throw new Error("That computer is offline. It reconnects by itself when the computer is on and you're logged in. If it doesn't, run `clearspec status` on it.")
    return ws
  }

  startRun(connectorId: string, msg: { runId: string; body: unknown }) {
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

  /** rpc() that never throws, so the helper's error code survives the trip back over Durable Object RPC. */
  async rpcResult(connectorId: string, method: string, body: unknown, timeoutMs: number): Promise<{ ok: true; data: unknown } | { ok: false; error: string; code: string }> {
    try { return { ok: true, data: await this.rpc(connectorId, method, body, timeoutMs) } }
    catch (e: any) {
      const msg = String(e?.message ?? "failed")
      const code = e?.code ?? (/offline/.test(msg) ? "offline" : /in time/.test(msg) ? "timeout" : /^Unknown request/.test(msg) ? "unsupported" : "git")
      return { ok: false, error: code === "unsupported" ? "Update clearspec on that computer (npm i -g clearspec) to use git here." : msg, code }
    }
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
    const before = this.getEnvironment(env.id)?.targets ?? {}
    this.sql.exec(
      `INSERT OR REPLACE INTO environments (id, name, json, created) VALUES (?, ?, ?, ?)`,
      env.id, env.name, JSON.stringify(env), Date.parse(env.createdAt) || Date.now(),
    )
    // A changed folder: the computers it was or is on check their folders again.
    const next = env.targets ?? {}
    if (JSON.stringify(before) !== JSON.stringify(next)) {
      for (const d of new Set([...Object.keys(before), ...Object.keys(next)])) this.askFolders(d)
    }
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

  /** The Worker has verified the device's access token and passes the device id in x-clearspec-device, and the origin
   *  the device signs against in x-clearspec-origin. */
  async fetch(req: Request) {
    const url = new URL(req.url)
    if (url.pathname !== "/device" || req.headers.get("upgrade") !== "websocket") return new Response("not found", { status: 404 })
    const id = req.headers.get("x-clearspec-device") ?? ""
    const pair = new WebSocketPair()
    const [client, server] = Object.values(pair)
    if (!id || !this.isActive(id)) {
      server.accept()
      server.close(4401, "unknown device")
      return new Response(null, { status: 101, webSocket: client })
    }
    for (const old of this.ctx.getWebSockets(id)) old.close(4000, "replaced")
    this.ctx.acceptWebSocket(server, [id])
    server.serializeAttachment({ origin: req.headers.get("x-clearspec-origin") ?? "" })
    this.sql.exec(`UPDATE devices SET last_seen = ? WHERE id = ?`, Date.now(), id)
    // A new connection starts with no reauth outstanding; the alarm is set for its check if it isn't already.
    this.sql.exec(`DELETE FROM nonces WHERE device_id = ? AND purpose = 'reauth'`, id)
    await this.armReauth(id)
    return new Response(null, { status: 101, webSocket: client })
  }

  /** Makes sure the alarm will run no later than this device's next reauth. Keeps an earlier alarm that is already set. */
  private async armReauth(id: string) {
    const now = Date.now()
    let due = Number(this.sql.exec(`SELECT reauth_at FROM devices WHERE id = ?`, id).toArray()[0]?.reauth_at) || 0
    if (due <= now) {
      due = now + reauthIntervalMs(this.env.REAUTH_INTERVAL_MS)
      this.sql.exec(`UPDATE devices SET reauth_at = ? WHERE id = ?`, due, id)
    }
    const current = await this.ctx.storage.getAlarm()
    if (current === null || current > due) await this.ctx.storage.setAlarm(due)
  }

  /** Re-check of open device connections (spec: "Re-check on open connections"). For each device with a socket: if its
   *  last reauth nonce has passed unanswered, the sockets close 4401; if a nonce is still open, wait for it; otherwise,
   *  when the device's reauth is due, send a new nonce. The nonce is in SQL, so it survives hibernation. */
  async alarm() {
    const now = Date.now()
    const byDevice = new Map<string, WebSocket[]>()
    for (const ws of this.ctx.getWebSockets()) {
      const id = this.ctx.getTags(ws)[0]
      if (id) byDevice.set(id, [...(byDevice.get(id) ?? []), ws])
    }
    let next = Infinity
    for (const [id, sockets] of byDevice) {
      const pending = this.sql.exec(`SELECT exp FROM nonces WHERE device_id = ? AND purpose = 'reauth' ORDER BY exp DESC LIMIT 1`, id).toArray()[0]
      if (pending) {
        const exp = Number(pending.exp)
        if (exp > now) { next = Math.min(next, exp); continue }
        this.sql.exec(`DELETE FROM nonces WHERE device_id = ? AND purpose = 'reauth'`, id)
        for (const ws of sockets) { try { ws.close(4401, "no reauth answer") } catch { /* gone */ } }
        continue
      }
      const due = Number(this.sql.exec(`SELECT reauth_at FROM devices WHERE id = ?`, id).toArray()[0]?.reauth_at) || 0
      if (due > now) { next = Math.min(next, due); continue }
      const nonce = randomToken(32)
      const exp = now + REAUTH_ANSWER_MS
      this.sql.exec(`INSERT INTO nonces (nonce, device_id, exp, purpose) VALUES (?, ?, ?, 'reauth')`, nonce, id, exp)
      this.sql.exec(`UPDATE devices SET reauth_at = ? WHERE id = ?`, now + reauthIntervalMs(this.env.REAUTH_INTERVAL_MS), id)
      for (const ws of sockets) { try { ws.send(JSON.stringify({ t: "reauth", nonce })) } catch { /* gone */ } }
      next = Math.min(next, exp)
    }
    if (next !== Infinity) await this.ctx.storage.setAlarm(next)
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const id = this.ctx.getTags(ws)[0]
    const m = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw))
    if (m.t === "reauth") {
      // The answer is for the device's one open reauth nonce; no answer, a late one or a bad one closes the socket.
      const origin = (ws.deserializeAttachment() as { origin?: string } | null)?.origin ?? ""
      const pending = this.sql.exec(`SELECT nonce FROM nonces WHERE device_id = ? AND purpose = 'reauth' ORDER BY exp DESC LIMIT 1`, id).toArray()[0]
      const good = !!pending && await this.verifySigned("reauth", id, pending.nonce as string, String(m.sig ?? ""), origin)
      if (!good) { try { ws.close(4401, "bad reauth") } catch { /* gone */ } }
    } else if (m.t === "hello") {
      this.sql.exec(`UPDATE devices SET name = ?, platform = ?, version = ?, cwd = ?, last_seen = ? WHERE id = ?`,
        String(m.name ?? "").slice(0, 80), String(m.platform ?? ""), String(m.version ?? ""), String(m.cwd ?? ""), Date.now(), id)
      // The folders this computer's environments use; it answers with which of them it doesn't have ("folders").
      ws.send(JSON.stringify({ t: "ready", folders: foldersOf(this.listEnvironments(), id) }))
      // Helpers from before this field existed don't send `runs`; then there is nothing to reconcile.
      if (Array.isArray(m.runs)) this.reconcileLive(id, m.runs.map(String))
    } else if (m.t === "rpc-result") {
      const p = this.pending.get(m.id)
      if (!p) return
      this.pending.delete(m.id)
      clearTimeout(p.timer)
      if (m.ok) p.resolve(m.data); else p.reject(Object.assign(new Error(m.error ?? "failed"), { code: typeof m.code === "string" ? m.code : undefined }))
    } else if (m.t === "folders") {
      this.storeFolders(id, m.folders)
    } else if (m.t === "ping") {
      this.sql.exec(`UPDATE devices SET last_seen = ? WHERE id = ?`, Date.now(), id)
    }
  }

  async webSocketClose(ws: WebSocket) {
    const id = this.ctx.getTags(ws)[0]
    this.sql.exec(`UPDATE devices SET last_seen = ? WHERE id = ?`, Date.now(), id)
    // No connection left for this device: an unanswered reauth no longer applies.
    if (!this.ctx.getWebSockets(id).some((s) => s !== ws)) this.sql.exec(`DELETE FROM nonces WHERE device_id = ? AND purpose = 'reauth'`, id)
  }
}

/** Singleton: device sign-in codes (link and code) until a computer is approved, then the new device's details. */
export class DeviceAuth extends DurableObject<Env> {
  sql: SqlStorage
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env)
    this.sql = ctx.storage.sql
    this.sql.exec(`DROP TABLE IF EXISTS codes`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS device_codes (user_code TEXT PRIMARY KEY, device_code_hash TEXT UNIQUE, pub TEXT, name TEXT, platform TEXT, fp TEXT, version TEXT, city TEXT, country TEXT, status TEXT, uid TEXT, login TEXT, created REAL, expires REAL, last_poll REAL)`)
    this.sql.exec(`CREATE TABLE IF NOT EXISTS auth_codes (code_hash TEXT PRIMARY KEY, uid TEXT, login TEXT, challenge TEXT, pub TEXT, name TEXT, platform TEXT, fp TEXT, version TEXT, expires REAL)`)
    // Fixed-window rate limits (see limits.ts). One row per key.
    this.sql.exec(`CREATE TABLE IF NOT EXISTS limits (key TEXT PRIMARY KEY, count INTEGER, window_start REAL, locked_until REAL)`)
  }

  private cleanup(now: number) {
    this.sql.exec(`DELETE FROM device_codes WHERE expires < ?`, now)
    this.sql.exec(`DELETE FROM auth_codes WHERE expires < ?`, now)
  }

  private readLimit(key: string): LimitRow | null {
    const r = this.sql.exec(`SELECT count, window_start, locked_until FROM limits WHERE key = ?`, key).toArray()[0]
    return r ? { count: Number(r.count), windowStart: Number(r.window_start), lockedUntil: Number(r.locked_until ?? 0) } : null
  }

  /** Deletes a few rows whose window ended long ago and that aren't locked. The small LIMIT keeps each call cheap. */
  private pruneLimits(now: number) {
    this.sql.exec(
      `DELETE FROM limits WHERE key IN (SELECT key FROM limits WHERE window_start < ? AND COALESCE(locked_until, 0) < ? LIMIT 50)`,
      now - STALE_MS, now,
    )
  }

  /** One hit on a fixed-window limit (limits.ts). `lockMs`: reaching `max` also locks the key for that long. */
  hit(key: string, max: number, windowMs: number, lockMs = 0): { ok: boolean; retryAfterSec: number } {
    const now = Date.now()
    this.pruneLimits(now)
    const step = hitRow(this.readLimit(key), now, max, windowMs, lockMs)
    this.sql.exec(
      `INSERT OR REPLACE INTO limits (key, count, window_start, locked_until) VALUES (?, ?, ?, ?)`,
      key, step.row.count, step.row.windowStart, step.row.lockedUntil,
    )
    return { ok: step.ok, retryAfterSec: step.retryAfterSec }
  }

  /** Read only: whether the key is locked now. Counts nothing. */
  check(key: string): { ok: boolean; retryAfterSec: number } {
    const step = checkRow(this.readLimit(key), Date.now())
    return { ok: step.ok, retryAfterSec: step.retryAfterSec }
  }

  /** Dev reset: clears one user's code-entry lock and their challenge counters. */
  resetLimits(uid: string) {
    this.sql.exec(`DELETE FROM limits WHERE key = ? OR substr(key, 1, ?) = ?`, linkUserKey(uid), `challenge:${uid}:`.length, `challenge:${uid}:`)
  }

  /** Stores a one-time authorization code (localhost return) by its sha256, for 2 minutes. The raw code is never stored. */
  issueAuthCode(codeHash: string, a: { uid: string; login: string; challenge: string; pub: string; name: string; platform: string; fp: string; version: string }) {
    const now = Date.now()
    this.cleanup(now)
    this.sql.exec(
      `INSERT INTO auth_codes (code_hash, uid, login, challenge, pub, name, platform, fp, version, expires) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      codeHash, a.uid, a.login, a.challenge, a.pub, a.name, a.platform, a.fp, a.version, now + 120_000,
    )
  }

  /** Uses up an authorization code: the row is deleted on this first use, whatever the caller's next check says. Null when unknown or expired. */
  takeAuthCode(codeHash: string) {
    const now = Date.now()
    this.cleanup(now)
    const r = this.sql.exec(`SELECT * FROM auth_codes WHERE code_hash = ?`, codeHash).toArray()[0]
    if (!r) return null
    this.sql.exec(`DELETE FROM auth_codes WHERE code_hash = ?`, codeHash)
    return {
      uid: r.uid as string, login: r.login as string, challenge: r.challenge as string, pub: r.pub as string,
      name: r.name as string, platform: r.platform as string, fp: r.fp as string, version: r.version as string,
    }
  }

  /** A new sign-in: the device_code (returned once; only its hash is stored) and the 8-character user_code, no dash. */
  async start(input: { pub: string; name: string; platform: string; fp: string; version: string; city: string; country: string }) {
    const now = Date.now()
    this.cleanup(now)
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // no 0/O/1/I; 32 characters, so one byte maps evenly
    let userCode = ""
    do {
      userCode = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => alphabet[b % alphabet.length]).join("")
    } while (this.sql.exec(`SELECT 1 FROM device_codes WHERE user_code = ?`, userCode).toArray().length > 0)
    const deviceCode = randomToken(32)
    this.sql.exec(
      `INSERT INTO device_codes (user_code, device_code_hash, pub, name, platform, fp, version, city, country, status, uid, login, created, expires, last_poll)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', NULL, NULL, ?, ?, NULL)`,
      userCode, await sha256(deviceCode), input.pub, input.name, input.platform, input.fp, input.version, input.city, input.country,
      now, now + 600_000,
    )
    return { device_code: deviceCode, user_code: userCode }
  }

  /** The pending, unexpired code the person is approving, for the Allow page. Null otherwise. */
  lookup(userCode: string) {
    const now = Date.now()
    this.cleanup(now)
    const r = this.sql.exec(
      `SELECT name, platform, city, country, created, pub, fp FROM device_codes WHERE user_code = ? AND status = 'pending' AND expires > ?`, userCode, now,
    ).toArray()[0]
    if (!r) return null
    return {
      name: r.name as string, platform: r.platform as string, city: r.city as string, country: r.country as string, created: r.created as number,
      pub: r.pub as string, fp: r.fp as string,
    }
  }

  /** Records the signed-in person's Allow or Deny. False when the code is unknown, decided or expired. */
  decide(userCode: string, uid: string, login: string, allow: boolean): boolean {
    const now = Date.now()
    this.cleanup(now)
    const cur = this.sql.exec(`UPDATE device_codes SET status = ?, uid = ?, login = ? WHERE user_code = ? AND status = 'pending' AND expires > ?`,
      allow ? "allowed" : "denied", uid, login, userCode, now)
    return cur.rowsWritten > 0
  }

  /** One poll from the computer. Errors use RFC 8628 names; an approved or denied code is deleted once answered. */
  async poll(deviceCode: string): Promise<
    | { error: "authorization_pending" | "slow_down" | "access_denied" | "expired_token" }
    | { ok: true; uid: string; login: string; pub: string; name: string; platform: string; fp: string; version: string }
  > {
    const now = Date.now()
    this.cleanup(now)
    const hash = await sha256(deviceCode)
    const r = this.sql.exec(`SELECT * FROM device_codes WHERE device_code_hash = ?`, hash).toArray()[0]
    if (!r || (r.expires as number) < now) {
      if (r) this.sql.exec(`DELETE FROM device_codes WHERE device_code_hash = ?`, hash)
      return { error: "expired_token" }
    }
    const tooSoon = r.last_poll != null && now - (r.last_poll as number) < 5000
    this.sql.exec(`UPDATE device_codes SET last_poll = ? WHERE device_code_hash = ?`, now, hash)
    if (tooSoon) return { error: "slow_down" }
    if (r.status === "pending") return { error: "authorization_pending" }
    this.sql.exec(`DELETE FROM device_codes WHERE device_code_hash = ?`, hash)
    if (r.status === "denied") return { error: "access_denied" }
    return {
      ok: true, uid: r.uid as string, login: r.login as string, pub: r.pub as string, name: r.name as string,
      platform: r.platform as string, fp: r.fp as string, version: r.version as string,
    }
  }
}
