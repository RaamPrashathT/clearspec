// clearspec hosted web app: GitHub sign-in, the React UI (static assets), the API, and WebSocket relays.
// Runs execute on the user's computer (the clearspec helper there, their own agent logins). The computer talks to the
// run's Durable Object over an outbound WebSocket; browsers talk to the same Durable Object.
import type { Env, User } from "./env"
import { DEV_USER, callback, currentUser, isDev, login, logout, signSession } from "./auth"
import { AGENTS, CLAUDE_MODELS } from "./catalog"
import { configProblem, isLocalHost, sameOrigin } from "./config"
import { fpHash, signAccess, verifyAccess } from "./device-token"
import { KEY43, deviceFields, pkceMatches, validPub, VERIFIER } from "./device-input"
import { authorize, link } from "./link"
import { HOUR_MS, challengeKey, codeIpKey, codeLimitIp, limitsOn } from "./limits"
import type { RunSummary } from "./run"
import type { Chat, Environment } from "./user-hub"
import { err, json, randomId, readJson, sha256 } from "./util"

export { Run } from "./run"
export { UserHub, DeviceAuth } from "./user-hub"

const str = (v: unknown, max = 80) => String(v ?? "").trim().slice(0, max)
/** A sidebar icon name ("rocket", "shopping-cart"); anything else becomes "" (no icon). */
const iconName = (v: unknown) => (typeof v === "string" && /^[a-z0-9-]{1,32}$/.test(v) ? v : "")
const isAgent = (id: string) => AGENTS.some((a) => a.id === id)
/** Folder per computer: keys are computer ids (hex), values are folders. */
function targetsOf(v: unknown): Record<string, string> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return {}
  return Object.fromEntries(
    Object.entries(v as Record<string, unknown>)
      .filter(([k]) => /^[a-f0-9]{1,40}$/.test(k))
      .map(([k, folder]) => [k, str(folder, 500)]),
  )
}

const hub = (env: Env, uid: string) => env.USER_HUB.get(env.USER_HUB.idFromName(uid)) as any
const run = (env: Env, id: string) => env.RUN.get(env.RUN.idFromName(id)) as any
const deviceAuth = (env: Env) => env.DEVICE_AUTH.get(env.DEVICE_AUTH.idFromName("global")) as any
const validRunId = (id: string) => /^[a-f0-9]{8,24}$/.test(id)

/**
 * The device a runner connection speaks for: its bearer access token must verify, and the device must still be
 * active (a revoked device can't reconnect with a token it got before the revoke). Null otherwise.
 */
async function runnerAccess(env: Env, req: Request): Promise<{ uid: string; deviceId: string } | null> {
  const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim()
  const who = bearer ? await verifyAccess(env, bearer) : null
  if (!who || !(await hub(env, who.uid).isActive(who.deviceId))) return null
  return who
}

// ---------- device sign-in and connection: no cookie; these routes are not subject to the Origin check below ----------
const SIG86 = /^[A-Za-z0-9_-]{86}$/ // a 64-byte Ed25519 signature, b64url
const DEVICE_ID = /^[a-f0-9]{1,40}$/
const USER_ID = /^\d{1,20}$/
const badInput = () => json({ error: "invalid_request" }, 400)

/**
 * A computer's sign-in is recorded: a new device of this user, or none yet. Both sign-in paths (device code and
 * localhost return) end here, so a device is created the same way either way.
 */
async function enroll(env: Env, d: { uid: string; login: string; pub: string; name: string; platform: string; version: string; fp: string }) {
  const { deviceId } = await hub(env, d.uid).registerDevice({ pub: d.pub, name: d.name, platform: d.platform, version: d.version }, await fpHash(env, d.uid, d.fp))
  return json({ uid: d.uid, deviceId, login: d.login })
}

/** The device API (protocol.md sections 1, 3, 4, 5). Answers null when the path isn't one of them. */
async function deviceApi(req: Request, env: Env, url: URL): Promise<Response | null> {
  const p = url.pathname
  if (req.method !== "POST" || !p.startsWith("/api/device/")) return null // before reading the body: other routes need it
  const b: any = (await readJson<any>(req)) ?? {}

  if (p === "/api/device/code") {
    // 10 codes per IP per hour. codeLimitIp explains the local dev exemption.
    const ip = codeLimitIp(req, env, isLocalHost(url))
    if (ip !== null) {
      const hit = await deviceAuth(env).hit(codeIpKey(ip), 10, HOUR_MS)
      if (!hit.ok) return json({ error: "slow_down" }, 429, { "retry-after": String(hit.retryAfterSec) })
    }
    const fields = deviceFields(b)
    if (!fields) return badInput()
    const cf = (req as Request & { cf?: { city?: string; country?: string } }).cf
    const started = await deviceAuth(env).start({
      pub: fields.pub, name: fields.name, platform: fields.platform, fp: fields.fp, version: fields.version,
      city: String(cf?.city ?? "").slice(0, 80), country: String(cf?.country ?? "").slice(0, 8),
    })
    const userCode = `${started.user_code.slice(0, 4)}-${started.user_code.slice(4)}`
    return json({
      device_code: started.device_code, user_code: userCode,
      verification_uri: `${url.origin}/link`, verification_uri_complete: `${url.origin}/link?code=${userCode}`,
      interval: 5, expires_in: 600,
    })
  }

  if (p === "/api/device/token") {
    if (b.grant === "device_code") {
      if (typeof b.device_code !== "string" || !KEY43.test(b.device_code)) return badInput()
      const r: any = await deviceAuth(env).poll(b.device_code)
      if (r.error) return json({ error: r.error }, 400)
      return enroll(env, r)
    }
    // Localhost return: the code is used up on first try; a wrong verifier also uses it up.
    if (b.grant === "authorization_code") {
      if (typeof b.code !== "string" || !KEY43.test(b.code)) return badInput()
      if (typeof b.verifier !== "string" || !VERIFIER.test(b.verifier)) return badInput()
      const a: any = await deviceAuth(env).takeAuthCode(await sha256(b.code))
      if (!a || !(await pkceMatches(b.verifier, a.challenge))) return json({ error: "invalid_grant" }, 400)
      return enroll(env, a)
    }
    return badInput()
  }

  if (p === "/api/device/challenge") {
    if (typeof b.uid !== "string" || !USER_ID.test(b.uid) || typeof b.deviceId !== "string" || !DEVICE_ID.test(b.deviceId)) return badInput()
    // 60 challenges per computer per caller IP per hour. Every reconnect and token refresh is one (about 4 an hour
    // when idle); 60 leaves room for a flaky network.
    if (limitsOn(env)) {
      const ip = req.headers.get("cf-connecting-ip") ?? "local"
      const hit = await deviceAuth(env).hit(challengeKey(b.uid, b.deviceId, ip), 60, HOUR_MS)
      if (!hit.ok) return json({ error: "slow_down" }, 429, { "retry-after": String(hit.retryAfterSec) })
    }
    const c = await hub(env, b.uid).challenge(b.deviceId)
    return c ? json(c) : json({ error: "unknown device" }, 404)
  }

  if (p === "/api/device/session") {
    if (typeof b.uid !== "string" || !USER_ID.test(b.uid) || typeof b.deviceId !== "string" || !DEVICE_ID.test(b.deviceId)) return badInput()
    if (typeof b.nonce !== "string" || !KEY43.test(b.nonce) || typeof b.sig !== "string" || !SIG86.test(b.sig)) return badInput()
    const ok = await hub(env, b.uid).verifySigned("session", b.deviceId, b.nonce, b.sig, url.origin)
    if (!ok) return json({ error: "bad signature" }, 401)
    return json(await signAccess(env, { uid: b.uid, deviceId: b.deviceId }))
  }

  // `clearspec logout`: the same signed challenge, for the revoke purpose. A removed computer can't sign any more.
  if (p === "/api/device/revoke") {
    if (typeof b.uid !== "string" || !USER_ID.test(b.uid) || typeof b.deviceId !== "string" || !DEVICE_ID.test(b.deviceId)) return badInput()
    if (typeof b.nonce !== "string" || !KEY43.test(b.nonce) || typeof b.sig !== "string" || !SIG86.test(b.sig)) return badInput()
    const h = hub(env, b.uid)
    if (!(await h.verifySigned("revoke", b.deviceId, b.nonce, b.sig, url.origin))) return json({ error: "bad signature" }, 401)
    await h.revokeDevice(b.deviceId)
    return json({ ok: true })
  }

  return null
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    // The Worker sets x-clearspec-uid and x-clearspec-device itself, after verifying a token. Drop any copy a client
    // sent, on every request, so nothing can pass in a device or user id.
    if (req.headers.has("x-clearspec-uid") || req.headers.has("x-clearspec-device") || req.headers.has("x-clearspec-origin")) {
      const headers = new Headers(req.headers)
      headers.delete("x-clearspec-uid")
      headers.delete("x-clearspec-device")
      headers.delete("x-clearspec-origin")
      req = new Request(req, { headers })
    }
    const url = new URL(req.url)
    const p = url.pathname
    // A misconfigured Worker (MODE missing or wrong, prod without its secrets) answers nothing else.
    const problem = configProblem(env)
    if (problem) {
      console.error(problem)
      return err(problem, 500)
    }
    try {
      // Dev mode is for a local machine only: any other host is refused, whatever the route.
      if (isDev(env) && !isLocalHost(url)) return err("forbidden", 403)

      // ---------- sign-in ----------
      if (p === "/auth/login") return login(req, env)
      if (p === "/auth/callback") return callback(req, env)
      if (p === "/auth/logout") return logout()
      // Dev mode: no login needed; this route still sets a cookie for scripts like test/e2e.mjs.
      if (p === "/auth/dev-login" && isDev(env)) {
        const sid = await signSession(env, DEV_USER)
        return new Response(null, { status: 302, headers: { location: "/", "set-cookie": `sid=${encodeURIComponent(sid)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=86400` } })
      }

      // ---------- link and code sign-in (the browser pages are signed in; the device API is public) ----------
      if (p === "/link" || p === "/link/decide") return link(req, env, url, deviceAuth(env))
      if (p === "/device/authorize") return authorize(req, env, url, deviceAuth(env))
      const device = await deviceApi(req, env, url)
      if (device) return device

      // ---------- device connection: the access token (15 min) is the only proof ----------
      if (p === "/ws/device") {
        const bearer = /^Bearer\s+(.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1]?.trim()
        const who = bearer ? await verifyAccess(env, bearer) : null
        // A token is good until it expires, so a removed computer is refused here too.
        if (!who || !(await hub(env, who.uid).isActive(who.deviceId))) return new Response("unauthorized", { status: 401 })
        const inner = new URL(req.url)
        inner.pathname = "/device"
        inner.search = ""
        const headers = new Headers(req.headers)
        headers.set("x-clearspec-device", who.deviceId)
        headers.set("x-clearspec-origin", url.origin) // the origin the device signs its reauth answers against
        return hub(env, who.uid).fetch(new Request(inner, { method: req.method, headers }))
      }

      // ---------- runner endpoints (the device access token in the Authorization header; never in the URL) ----------
      let m = /^\/ws\/runner\/([a-f0-9]+)$/.exec(p)
      if (m && validRunId(m[1])) {
        const who = await runnerAccess(env, req)
        if (!who) return new Response("unauthorized", { status: 401 })
        const inner = new URL(req.url)
        inner.pathname = "/runner"
        inner.search = ""
        const headers = new Headers(req.headers)
        headers.set("x-clearspec-uid", who.uid)
        headers.set("x-clearspec-device", who.deviceId)
        return run(env, m[1]).fetch(new Request(inner, { method: req.method, headers }))
      }
      // The runner downloads uploaded attachments with the same device access token.
      m = /^\/runner\/([a-f0-9]+)\/attachment\/([a-zA-Z0-9._-]+)$/.exec(p)
      if (m && validRunId(m[1])) {
        const who = await runnerAccess(env, req)
        if (!who) return new Response("unauthorized", { status: 401 })
        const stub = run(env, m[1])
        if (!(await stub.allows(who.uid, who.deviceId))) return err("forbidden", 403)
        const f = await stub.attachment(m[2])
        return f ? new Response(f.data, { headers: { "content-type": f.type, "cache-control": "no-store" } }) : err("not found", 404)
      }

      // ---------- everything below needs a signed-in user ----------
      const needsUser = p.startsWith("/api/") || p === "/ws" || p.startsWith("/files/")
      if (!needsUser) return env.ASSETS.fetch(req)
      const user = await currentUser(req, env)
      if (!user) return err("unauthorized", 401)
      // CSRF: a cookie-authenticated change to the API must come from this app's own origin.
      if (req.method === "POST" && p.startsWith("/api/") && !sameOrigin(req, url)) return err("forbidden", 403)
      return await authed(req, env, user, url)
    } catch (e: any) {
      return err(e?.message ?? "Server error", 500)
    }
  },
} satisfies ExportedHandler<Env>

async function authed(req: Request, env: Env, user: User, url: URL): Promise<Response> {
  const p = url.pathname
  const h = hub(env, user.uid)

  if (p === "/api/me") return json(user)
  // Dev only, local host only: clears the signed-in user's code-entry lock and challenge counters, so e2e runs start clean.
  if (p === "/api/dev/reset-limits" && req.method === "POST") {
    if (!isDev(env) || !isLocalHost(url)) return err("not found", 404)
    await deviceAuth(env).resetLimits(user.uid)
    return json({ ok: true })
  }
  if (p === "/api/config") {
    return json({
      hosted: true,
      server: url.origin,
      skillDir: "",
      defaultProject: "",
      agents: AGENTS,
      claudeModels: CLAUDE_MODELS,
      // Dev only: the local CLI to show in "Add a computer" instead of the npm package.
      cli: isDev(env) && env.CLEARSPEC_CLI ? `node "${env.CLEARSPEC_CLI}"` : null,
      // The server "clearspec login" uses without --server. Null: the web app always names its origin.
      defaultServer: env.DEFAULT_SERVER || null,
    })
  }

  // ---------- computers (devices) ----------
  if (p === "/api/connectors" && req.method === "GET") return json(await h.listConnectors())
  let m = /^\/api\/connectors\/([a-f0-9]+)\/(remove|config|pick-folder|skills-list|skills-search|skills-preview|skills-install)$/.exec(p)
  if (m && req.method === "POST") {
    const [, id, action] = m
    if (action === "remove") { await h.revokeDevice(id); return json({ ok: true }) } // alias of POST /api/devices/:id/remove
    try {
      const body = await readJson(req)
      // A big skill (taste-skill: ~1,600 files) takes a while to download on the developer's computer.
      const timeout = action === "pick-folder" || action === "skills-install" ? 180_000 : action === "skills-preview" ? 60_000 : 30_000
      return json(await h.rpc(id, action, body, timeout))
    } catch (e: any) { return err(e.message, 409) }
  }

  // Removing a computer from the web app (the same revoke as `clearspec logout`).
  m = /^\/api\/devices\/([a-f0-9]+)\/remove$/.exec(p)
  if (m && req.method === "POST") { await h.revokeDevice(m[1]); return json({ ok: true }) }

  // Removed computers (listed under "Removed computers"), and deleting one of them for good.
  if (p === "/api/devices/removed" && req.method === "GET") {
    return json(((await h.listRevoked()) as { id: string; name: string; platform: string; revokedAt: number }[]).map((d) => ({
      id: d.id, name: d.name, platform: d.platform, removedAt: d.revokedAt,
    })))
  }
  m = /^\/api\/devices\/([a-f0-9]+)\/delete$/.exec(p)
  if (m && req.method === "POST") {
    if (!(await h.deleteRevokedDevice(m[1]))) return err("Remove this computer first, then delete it.", 409)
    return json({ ok: true })
  }

  // ---------- models, account and usage for the draft screen ----------
  if (p === "/api/agent-info" && req.method === "POST") {
    const b = await readJson<any>(req)
    try {
      const info = (await h.rpc(b.connectorId, "agent-info", { ...b, connectorId: undefined }, 160_000)) ?? {}
      if (b.agentId) await h.saveCaps(String(b.connectorId), String(b.agentId), info)
      return json(info)
    } catch (e: any) {
      return json({ models: [], limits: [], error: e.message })
    }
  }

  // What each computer's agents can do, from the last answer to agent-info (see saveCaps).
  m = /^\/api\/devices\/([a-f0-9]+)\/capabilities$/.exec(p)
  if (m && req.method === "GET") {
    const c = await h.capabilities(m[1])
    const agents = c.agents.map((a: any) => ({ ...a, name: AGENTS.find((x) => x.id === a.id)?.name ?? a.id }))
    return json({ agents, at: c.at })
  }

  // ---------- environments ----------
  if (p === "/api/environments" && req.method === "GET") return json(await h.listEnvironments())
  if (p === "/api/environments" && req.method === "POST") {
    const b = await readJson<any>(req)
    const name = str(b.name)
    if (!name) return err("Name the environment first.")
    const agentId = b.agentId ? String(b.agentId) : "claude"
    if (!isAgent(agentId)) return err("Choose an agent.")
    const created: Environment = {
      id: randomId(6), name, agentId, model: str(b.model, 120), effort: str(b.effort, 40),
      targets: targetsOf(b.targets), icon: iconName(b.icon), createdAt: new Date().toISOString(),
    }
    await h.saveEnvironment(created)
    return json(created)
  }
  // The git panel before a run: the environment's folder on one of the user's computers (docs/agents/git-panel-contract.md).
  m = /^\/api\/environments\/([a-f0-9]+)\/git$/.exec(p)
  if (m && req.method === "POST") return envGitPanel(req, env, user, m[1])
  m = /^\/api\/environments\/([a-f0-9]+)(\/delete)?$/.exec(p)
  if (m && req.method === "POST") {
    const [, id, del] = m
    const current: Environment | null = await h.getEnvironment(id)
    if (!current) return err("not found", 404)
    if (del) {
      await h.deleteEnvironment(id)
      return json({ ok: true })
    }
    const b = await readJson<any>(req)
    const next: Environment = { ...current }
    if (b.name !== undefined) {
      const name = str(b.name)
      if (!name) return err("Name the environment first.")
      next.name = name
    }
    if (b.agentId !== undefined) {
      if (!isAgent(String(b.agentId))) return err("Choose an agent.")
      next.agentId = String(b.agentId)
    }
    if (b.model !== undefined) next.model = str(b.model, 120)
    if (b.effort !== undefined) next.effort = str(b.effort, 40)
    if (b.targets !== undefined) next.targets = targetsOf(b.targets)
    if (b.icon !== undefined) next.icon = iconName(b.icon)
    await h.saveEnvironment(next)
    return json(next)
  }

  // ---------- chats ----------
  if (p === "/api/chats" && req.method === "GET") {
    const q = url.searchParams
    const limit = Math.min(200, Math.max(1, Number(q.get("limit")) || 50))
    return json(await h.listChats({
      q: q.get("q") ?? undefined,
      env: q.get("env") || undefined,
      archived: q.get("archived") === "1",
      pinned: q.has("pinned") ? q.get("pinned") === "1" : undefined,
      needs: q.get("needs") === "1",
      cursor: q.get("cursor") || undefined,
      limit,
    }))
  }
  m = /^\/api\/chats\/([a-f0-9]+)(\/delete)?$/.exec(p)
  if (m && validRunId(m[1])) {
    const [, id, del] = m
    if (del && req.method === "POST") {
      const chat: Chat | null = await h.getChat(id)
      if (!chat) return err("not found", 404)
      // Stops live runs, deletes each run's storage, then tombstones the chat so a replay can't recreate it.
      for (const rid of chat.runIds) await run(env, rid).destroy(user.uid)
      await h.tombstoneChat(id)
      return json({ ok: true })
    }
    if (!del && req.method === "GET") {
      const chat: Chat | null = await h.getChat(id)
      if (!chat) return err("not found", 404)
      const runs: RunSummary[] = []
      for (const rid of chat.runIds) {
        const stored = await h.runSummary(rid)
        if (!stored) continue
        runs.push({ ...stored, ...((await run(env, rid).summary()) ?? {}) })
      }
      await h.markChatRead(id) // opening a chat is reading it
      return json({ chat: { ...chat, unread: false }, runs })
    }
    if (!del && req.method === "POST") {
      const b = await readJson<any>(req)
      let envId: string | null | undefined
      if (b.envId !== undefined) {
        if (!b.envId) envId = null
        else {
          const en: Environment | null = await h.getEnvironment(String(b.envId))
          if (!en) return err("Choose an environment.")
          envId = en.id
        }
      }
      if (b.read === true) await h.markChatRead(id)
      const updated = await h.updateChat(id, {
        title: b.title !== undefined ? str(b.title) : undefined,
        archived: typeof b.archived === "boolean" ? b.archived : undefined,
        pinned: typeof b.pinned === "boolean" ? b.pinned : undefined,
        icon: b.icon !== undefined ? iconName(b.icon) : undefined,
        envId,
      })
      return updated ? json(updated) : err("not found", 404)
    }
  }

  // ---------- runs ----------
  if (p === "/api/sessions" && req.method === "GET") {
    const runs: RunSummary[] = await h.listRuns()
    // Refresh state from each run (cheap; the list is short).
    const fresh = await Promise.all(runs.map(async (r) => ({ ...r, ...((await run(env, r.id).summary()) ?? {}) })))
    return json(fresh)
  }
  if (p === "/api/sessions" && req.method === "POST") return createRun(req, env, user)

  m = /^\/api\/sessions\/([a-f0-9]+)\/attach$/.exec(p)
  if (m && validRunId(m[1]) && req.method === "POST") return attachFiles(req, env, user, m[1])

  // The run's git panel, answered by the helper in the run's folder (docs/agents/git-panel-contract.md).
  m = /^\/api\/sessions\/([a-f0-9]+)\/git$/.exec(p)
  if (m && validRunId(m[1]) && req.method === "POST") return gitPanel(req, env, user, m[1])

  m = /^\/api\/sessions\/([a-f0-9]+)\/(stop|interrupt|message|answer|model|skill|rewind)$/.exec(p)
  if (m && req.method === "POST") {
    const r = await run(env, m[1]).command(user.uid, m[2], await readJson(req))
    return r.ok ? json({ ok: true }) : err(r.error ?? "failed", r.error === "not found" ? 404 : 409)
  }

  if (p === "/ws") {
    const id = url.searchParams.get("session") ?? ""
    if (!validRunId(id)) return err("not found", 404)
    const inner = new URL(req.url)
    inner.pathname = "/browser"
    inner.search = `?uid=${encodeURIComponent(user.uid)}`
    return run(env, id).fetch(new Request(inner, req))
  }

  m = /^\/files\/([a-f0-9]+)\/(.+)$/.exec(p)
  if (m && validRunId(m[1])) {
    const f = await run(env, m[1]).file(user.uid, decodeURIComponent(m[2]))
    if (!f) return new Response("not found", { status: 404 })
    return new Response(f.data, {
      headers: {
        "content-type": f.type,
        "cache-control": "no-store",
        // Mockups are agent-written HTML: keep them off the network and away from the app's cookies and API.
        "content-security-policy": "default-src 'self' 'unsafe-inline' data: blob:; connect-src 'none'; frame-ancestors 'self'",
      },
    })
  }

  return err("not found", 404)
}

const GIT_OPS = ["status", "init", "stage", "unstage", "commit", "branches", "checkout", "createBranch", "refs", "log", "push", "entireEnable", "entireExplain", "entireInstall"]

type GitInput = { op: string; args: object } | Response

/** The op and args of a git panel request, checked; or the error to answer with. */
function gitInput(b: { op?: unknown; args?: unknown }): GitInput {
  const op = String(b.op ?? "")
  if (!GIT_OPS.includes(op)) return json({ error: "Unknown git operation.", code: "invalid" }, 400)
  const args = b.args && typeof b.args === "object" && !Array.isArray(b.args) ? b.args : {}
  if (op === "entireInstall" && Object.keys(args).length) return json({ error: "entireInstall takes no arguments.", code: "invalid" }, 400)
  if (JSON.stringify(args).length > 200_000) return json({ error: "Too much input.", code: "invalid" }, 400)
  return { op, args }
}

/** Sends one checked op to a computer and answers with the helper's result or error code. */
async function gitRpc(env: Env, user: User, connectorId: string, method: string, body: { op: string; [k: string]: unknown }) {
  const op = body.op
  // A little longer than the helper's own limits (install 300 s, push 120 s, entire enable 120 s, others 30–60 s), so its error wins.
  const timeout = op === "entireInstall" ? 330_000 : op === "push" || op === "entireEnable" ? 150_000 : op === "entireExplain" || op === "commit" ? 75_000 : 45_000
  const res = await hub(env, user.uid).rpcResult(connectorId, method, body, timeout)
  if (res.ok) return json(res.data)
  const status = res.code === "invalid" ? 400 : res.code === "not-found" ? 404 : res.code === "not-allowed" ? 403 : 409
  return json({ error: res.error, code: res.code }, status)
}

/** One git panel op for a run the user owns, sent to the computer the run is on. The helper validates the arguments. */
async function gitPanel(req: Request, env: Env, user: User, runId: string) {
  const r = run(env, runId)
  if (!(await r.owns(user.uid))) return json({ error: "not found", code: "not-found" }, 404)
  const s: RunSummary | undefined = await r.summary()
  if (!s?.connectorId) return json({ error: "This run has no computer to run git on.", code: "not-live" }, 409)
  const input = gitInput(await readJson<{ op?: unknown; args?: unknown }>(req))
  if (input instanceof Response) return input
  return gitRpc(env, user, s.connectorId, "git", { runId, ...input })
}

/**
 * One git panel op on an environment's folder before any run: the folder is the environment's target for the chosen
 * computer (body.deviceId; may be left out when the environment names one computer). Only the user's own environments
 * and computers resolve. The helper decides whether it serves that folder (code "not-allowed" when it doesn't).
 */
async function envGitPanel(req: Request, env: Env, user: User, envId: string) {
  const h = hub(env, user.uid)
  const e: Environment | null = await h.getEnvironment(envId)
  if (!e) return json({ error: "not found", code: "not-found" }, 404)
  const b = await readJson<{ deviceId?: unknown; op?: unknown; args?: unknown }>(req)
  const devices = Object.keys(e.targets ?? {})
  const deviceId = b.deviceId ? String(b.deviceId) : devices.length === 1 ? devices[0] : ""
  const projectDir = deviceId ? e.targets[deviceId] : ""
  if (!projectDir) return json({ error: "This environment has no folder on that computer. Choose one first.", code: "invalid" }, 400)
  const owned: { id: string }[] = await h.listConnectors()
  if (!owned.some((c) => c.id === deviceId)) return json({ error: "not found", code: "not-found" }, 404)
  const input = gitInput(b)
  if (input instanceof Response) return input
  return gitRpc(env, user, deviceId, "gitEnv", { projectDir, ...input })
}

// Same rules as the UI and the CLI: these extensions, 6 MB each, 5 files per upload.
const ATTACH_EXT = ["png", "jpg", "jpeg", "pdf", "md", "txt", "csv"]
const MAX_ATTACH_BYTES = 6 * 1024 * 1024
const MAX_ATTACH_FILES = 5

/** Store uploaded files in the run, then tell the runner to fetch them. */
async function attachFiles(req: Request, env: Env, user: User, runId: string) {
  const form = await req.formData().catch(() => null)
  const picked = (form?.getAll("files") ?? []).filter((f): f is File => typeof f !== "string")
  if (picked.length === 0) return err("Attach at least one file.")
  if (picked.length > MAX_ATTACH_FILES) return err(`Attach at most ${MAX_ATTACH_FILES} files at a time.`)

  const files: { name: string; size: number; data: ArrayBuffer }[] = []
  for (const f of picked) {
    const ext = f.name.includes(".") ? f.name.split(".").pop()!.toLowerCase() : ""
    if (!ATTACH_EXT.includes(ext)) return err(`${f.name}: only ${ATTACH_EXT.join(", ")} files can be attached.`)
    if (f.size > MAX_ATTACH_BYTES) return err(`${f.name} is larger than 6 MB.`)
    files.push({ name: f.name.replace(/[^a-zA-Z0-9._-]/g, "-"), size: f.size, data: await f.arrayBuffer() })
  }

  const meta = files.map(({ name, size }) => ({ name, size }))
  if (!(await run(env, runId).storeAttachments(user.uid, files))) return err("not found", 404)
  const r = await run(env, runId).command(user.uid, "attach", { files: meta })
  return r.ok ? json({ files: meta }) : err(r.error ?? "failed", r.error === "not found" ? 404 : 409)
}

async function createRun(req: Request, env: Env, user: User) {
  const b = await readJson<any>(req)
  const idea = String(b.idea ?? "").trim()
  if (!idea && !b.seedFromRunId) return err("Describe the idea first.") // a run continued from another agent starts from the transcript
  const agentId = String(b.agentId ?? "")
  const agent = AGENTS.find((a) => a.id === agentId)
  if (!agent) return err("Choose an agent.")

  const h = hub(env, user.uid)
  const comp = (await h.listConnectors()).find((c: any) => c.id === b.connectorId)
  if (!comp) return err("Choose one of your computers.")
  if (!comp.online) return err(`${comp.name} is offline. It reconnects by itself when the computer is on and you're logged in. If it doesn't, run \`clearspec status\` on it.`, 409)
  // A folder the computer reported missing can't take a new chat (the web app blocks it too).
  if (comp.missingFolders.includes(String(b.projectDir ?? ""))) return err("Folder not found on this computer", 409)

  // A run either starts a new chat (its id is the chat's id) or continues chatId.
  const chat: Chat | null = b.chatId ? await h.getChat(String(b.chatId)) : null
  if (b.chatId && !chat) return err("Chat not found.", 404)
  const envRow: Environment | null = b.envId ? await h.getEnvironment(String(b.envId)) : null

  // Agent switch: stop the old run (it must not be live) and seed the new agent with its conversation.
  let seed: string | undefined
  const seedFromRunId = b.seedFromRunId ? String(b.seedFromRunId) : ""
  if (seedFromRunId) {
    if (!chat || !chat.runIds.includes(seedFromRunId)) return err("That run isn't in this chat.", 400)
    const old = await run(env, seedFromRunId).summary()
    if (!old) return err("not found", 404)
    if (["starting", "running"].includes(old.state)) return err("Stop the current run before switching agents.", 409)
    await run(env, seedFromRunId).command(user.uid, "stop", {})
    const text = await run(env, seedFromRunId).transcript(user.uid)
    if (text == null) return err("not found", 404)
    seed = text
  }

  const id = randomId(6)
  // What the runner needs to start the local engine.
  const body = {
    agentId, customCommand: b.customCommand, projectDir: String(b.projectDir ?? ""),
    idea, model: String(b.model ?? ""), effort: String(b.effort ?? ""), budgetUsd: Number(b.budgetUsd) || undefined,
    attachments: Math.min(5, Math.max(0, Number(b.attachments) || 0)),
    // The skills picked for each step. The runner checks they exist and falls back to the defaults.
    slots: b.slots && typeof b.slots === "object" ? b.slots : undefined,
    // The conversation so far, from the chat's previous agent. The runner prepends it to the kickoff.
    seed,
  }
  const summary: RunSummary = {
    id, agent: agentId, agentName: agent.name, projectDir: body.projectDir, idea, model: body.model,
    budgetUsd: Number(b.budgetUsd) || null, state: "starting", createdAt: new Date().toISOString(), where: `Your computer: ${comp.name}`,
    connectorId: String(b.connectorId), deviceId: String(b.connectorId), slots: (body.slots as RunSummary["slots"]) ?? null, chatId: chat?.id ?? id,
  }
  await run(env, id).init({ owner: user.uid, summary, body })
  if (seed !== undefined) {
    await run(env, id).divider(`Continued with ${agent.name}${body.model ? ` · ${body.model}` : ""}`)
  }
  // Chat first: listing chats backfills one for any run that isn't in a chat yet.
  if (chat) await h.appendRun(chat.id, summary)
  else await h.addChat(summary, envRow?.id ?? null)
  await h.addRun(summary)
  try { await h.startRun(b.connectorId, { runId: id, body }) }
  catch (e: any) { return err(e.message, 409) }
  return json(summary)
}
