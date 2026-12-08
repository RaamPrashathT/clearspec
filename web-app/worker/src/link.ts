// The browser half of device sign-in: /link (type the code) and /link/decide (Allow or Deny). Worker-rendered HTML,
// signed-in users only, CSRF-protected. See .scratch/device-connection/protocol.md section 2.
import type { Env, User } from "./env"
import { currentUser, isDev } from "./auth"
import { isLocalHost, recentSignIn, sameOrigin } from "./config"
import { limitsOn, linkUserKey } from "./limits"
import { authorizeFields, callbackUrl, type AuthorizeFields } from "./device-input"
import { fpHash } from "./device-token"
import { b64url, err, randomToken, safeEqual, sha256 } from "./util"

/** Sign-in older than this must run GitHub sign-in again before approving a computer. Dev mode skips the check. */
const RECENT_SIGN_IN_MS = 12 * 60 * 60_000

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const HEADERS = {
  "content-type": "text/html; charset=utf-8",
  "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
  "cache-control": "no-store",
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

/** The 8 characters of a typed code (dash, spaces and case ignored), or null when it can't be a code. */
export function normalizeCode(raw: unknown): string | null {
  const s = String(raw ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")
  return s.length === 8 && [...s].every((c) => ALPHABET.includes(c)) ? s : null
}

const dashed = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`

/** CSRF token for a signed-in user: HMAC of "csrf" and the uid, keyed by the session secret (dev falls back as device tokens do). */
export async function csrfToken(env: Env, uid: string) {
  const secret = env.SESSION_SECRET || (isDev(env) ? "dev-only-secret" : "")
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`csrf\n${uid}`)))
}

/** The Allow page's CSP: a form may post to self, and the server's redirect to the CLI's 127.0.0.1 listener must be allowed too. */
const AUTHORIZE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self' http://127.0.0.1:*; frame-ancestors 'none'"

function page(title: string, body: string, status = 200, csp?: string, extra: Record<string, string> = {}) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · clearspec</title>
<style>
body{font-family:system-ui,-apple-system,"Segoe UI",sans-serif;margin:0;padding:3rem 1rem;color:#1d1d1f;background:#fafafa}
main{max-width:28rem;margin:0 auto}
h1{font-size:1.4rem;font-weight:600;margin:0 0 1rem}
p{line-height:1.5;margin:0 0 1rem}
dl{display:grid;grid-template-columns:auto 1fr;gap:.4rem 1rem;margin:0 0 1rem}
dt{color:#6e6e73}dd{margin:0}
.warn{color:#8a5a00;background:#fff4df;border-radius:8px;padding:.75rem 1rem}
input{font:inherit;font-size:1.2rem;letter-spacing:.1em;padding:.5rem .75rem;border:1px solid #c7c7cc;border-radius:8px;width:100%;box-sizing:border-box}
button{font:inherit;padding:.6rem 1.1rem;border-radius:8px;border:1px solid #1d1d1f;cursor:pointer;margin-right:.5rem}
button.primary{background:#1d1d1f;color:#fff}
button.secondary{background:#fff;color:#1d1d1f}
.error{color:#b42318}
</style></head><body><main>${body}</main></body></html>`
  return new Response(html, { status, headers: { ...HEADERS, ...(csp ? { "content-security-policy": csp } : {}), ...extra } })
}

/** Failed code entries per user: 5 in 15 minutes, then locked for 15 minutes (spec: "Rate limits (Worker)"). */
const LINK_FAILS = { max: 5, windowMs: 15 * 60_000, lockMs: 15 * 60_000 }

function lockedPage(retryAfterSec: number) {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60))
  return page("Too many wrong codes", `<h1>Slow down</h1><p>Too many wrong codes. Try again in ${mins} minute${mins === 1 ? "" : "s"}.</p>
<p>Only type a code shown in your own terminal.</p>`, 429, undefined, { "retry-after": String(retryAfterSec) })
}

const redirect = (location: string, csp?: string) =>
  new Response(null, { status: 302, headers: { location, "cache-control": "no-store", ...(csp ? { "content-security-policy": csp } : {}) } })

/** The signed-in user, when their sign-in is recent enough to approve a computer (dev mode skips the age check). */
async function recentUser(req: Request, env: Env): Promise<User | null> {
  const user = await currentUser(req, env)
  if (!user) return null
  return isDev(env) || recentSignIn(user.iat, RECENT_SIGN_IN_MS) ? user : null
}

function codeForm(csrf: string, code: string, error = "") {
  return `<h1>Connect a computer</h1>
<p>Run <code>clearspec login --no-browser</code> on that computer, then type the code it shows.</p>
<p class="warn">Only approve a code from your own terminal. If someone sent you this code, click Deny.</p>
${error ? `<p class="error">${esc(error)}</p>` : ""}
<form method="post" action="/link">
<input type="hidden" name="csrf" value="${esc(csrf)}">
<label for="code">Code</label>
<input id="code" name="code" value="${esc(code)}" autocomplete="off" autocapitalize="characters" spellcheck="false" maxlength="12" required>
<p><button class="primary" type="submit">Continue</button></p>
</form>`
}

/** "5 minutes ago", "3 hours ago", "2 days ago": how long before `at` (ms since epoch). */
function ago(at: number) {
  const mins = Math.max(1, Math.round((Date.now() - at) / 60_000))
  const [n, unit] = mins < 120 ? [mins, "minute"] : mins < 2880 ? [Math.round(mins / 60), "hour"] : [Math.round(mins / 1440), "day"]
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`
}

/**
 * The computer being approved, if this user already has it (spec: "Device identity and re-adding"): matched by public key,
 * else by the keyed fingerprint hash, in this user's own UserHub only. Null for a new computer.
 */
async function knownComputer(env: Env, uid: string, pub: string, fp: string): Promise<{ id: string; name: string; revokedAt: number | null } | null> {
  const hub = env.USER_HUB.get(env.USER_HUB.idFromName(uid)) as any
  return (await hub.matchDevice(pub, await fpHash(env, uid, fp))) ?? null
}

/** Handles GET /link, POST /link (show the Allow page for a code) and POST /link/decide. */
export async function link(req: Request, env: Env, url: URL, deviceAuth: any): Promise<Response> {
  const user = await recentUser(req, env)
  if (!user) {
    const next = url.pathname === "/link/decide" ? "/link" : url.pathname + url.search
    return redirect(`/auth/login?next=${encodeURIComponent(next)}`)
  }
  const isDecide = url.pathname === "/link/decide"
  if (isDecide && req.method !== "POST") return err("method not allowed", 405)
  if (!isDecide && req.method !== "GET" && req.method !== "POST") return err("method not allowed", 405)
  const csrf = await csrfToken(env, user.uid)

  if (req.method === "GET") {
    const code = normalizeCode(url.searchParams.get("code")) ?? ""
    return page("Connect a computer", codeForm(csrf, code ? dashed(code) : ""))
  }

  if (!sameOrigin(req, url)) return err("forbidden", 403)
  const form = await req.formData().catch(() => null)
  const given = String(form?.get("csrf") ?? "")
  if (!given || !safeEqual(given, csrf)) return err("forbidden", 403)

  if (isDecide) {
    const code = normalizeCode(form?.get("code"))
    const decision = String(form?.get("decision") ?? "")
    if (!code || (decision !== "allow" && decision !== "deny")) return page("Not a valid code", `<h1>That code isn't valid</h1><p>Make a new code in your terminal and try again.</p>`, 400)
    const ok: boolean = await deviceAuth.decide(code, user.uid, user.login, decision === "allow")
    if (!ok) return page("Code expired", `<h1>That code is wrong or expired</h1><p>Make a new code in your terminal and try again.</p>`, 400)
    if (decision === "deny") return page("Denied", `<h1>Denied</h1><p>The computer was not connected.</p>`)
    return page("Done", `<h1>Done</h1><p>Go back to your terminal.</p>`)
  }

  const typed = String(form?.get("code") ?? "")
  // Locked after too many wrong codes: refused before the code is looked at, so a correct code doesn't get in either.
  const key = linkUserKey(user.uid)
  if (limitsOn(env)) {
    const lock = await deviceAuth.check(key)
    if (!lock.ok) return lockedPage(lock.retryAfterSec)
  }
  const code = normalizeCode(typed)
  if (!code) return page("Connect a computer", codeForm(csrf, typed, "That code doesn't look right. It has 8 letters and numbers."), 400)
  const info: { name: string; platform: string; city: string; country: string; created: number; pub: string; fp: string } | null = await deviceAuth.lookup(code)
  if (!info) {
    // Only a wrong or expired code counts toward the lock (a malformed one never got this far).
    if (limitsOn(env)) await deviceAuth.hit(key, LINK_FAILS.max, LINK_FAILS.windowMs, LINK_FAILS.lockMs)
    return page("Connect a computer", codeForm(csrf, dashed(code), "That code is wrong or expired. Make a new code in your terminal."), 400)
  }

  const where = [info.city, info.country].filter(Boolean).join(", ") || "an unknown place"
  const known = await knownComputer(env, user.uid, info.pub, info.fp)
  const shownName = known?.name || info.name
  return page(known ? "Reconnect computer" : "Allow this computer?", `<h1>${known ? `Reconnect ${esc(shownName)}?` : "Allow this computer?"}</h1>
<dl>
<dt>Name</dt><dd>${esc(shownName)}</dd>
<dt>Platform</dt><dd>${esc(info.platform || "unknown")}</dd>
<dt>Location</dt><dd>${esc(where)}</dd>
<dt>Code made</dt><dd>${esc(ago(info.created))}</dd>
</dl>
${known?.revokedAt ? `<p>Removed ${esc(ago(known.revokedAt))}.</p>` : ""}
<p class="warn">Only approve a code from your own terminal. If someone sent you this code, click Deny.</p>
<form method="post" action="/link/decide" style="display:flex;gap:.5rem">
<input type="hidden" name="csrf" value="${esc(csrf)}">
<input type="hidden" name="code" value="${esc(dashed(code))}">
<button class="primary" type="submit" name="decision" value="allow">Allow</button>
<button class="secondary" type="submit" name="decision" value="deny">Deny</button>
</form>`)
}

/** The form values as strings (a file upload counts as empty, which fails the checks). */
function formRecord(form: FormData | null): Record<string, unknown> {
  if (!form) return {}
  return Object.fromEntries([...form.entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]))
}

/** The checked fields as a query string, so a redirect to sign in comes back to the same Allow page. */
function authorizeQuery(f: AuthorizeFields) {
  return new URLSearchParams({
    port: String(f.port), state: f.state, challenge: f.challenge, pub: f.pub, name: f.name,
    platform: f.platform, fp: f.fp, version: f.version,
  }).toString()
}

/**
 * GET /device/authorize (the Allow page) and POST /device/authorize (Allow or Deny). The browser approves a computer that
 * is running `clearspec login` on this machine; Allow stores a one-time code and sends the browser to the CLI's loopback
 * listener. Protocol: .scratch/device-connection/spec.md, "Signing in: localhost return".
 */
export async function authorize(req: Request, env: Env, url: URL, deviceAuth: any): Promise<Response> {
  const post = req.method === "POST"
  if (!post && req.method !== "GET") return err("method not allowed", 405)
  const form = post ? await req.formData().catch(() => null) : null
  const user = await recentUser(req, env)

  // A POST must come from this app's own page with the CSRF token of this sign-in, before anything else is read.
  if (post) {
    const given = String(form?.get("csrf") ?? "")
    if (!user || !sameOrigin(req, url) || !given || !safeEqual(given, await csrfToken(env, user.uid))) return err("forbidden", 403)
  }

  const f = authorizeFields(post ? formRecord(form) : Object.fromEntries(url.searchParams))
  if (!f) return page("Can't connect", `<h1>Can't connect this computer</h1><p>The sign-in link is incomplete or damaged. Run <code>clearspec login</code> again.</p>`, 400)
  if (!user) return redirect(`/auth/login?next=${encodeURIComponent(`/device/authorize?${authorizeQuery(f)}`)}`)

  if (!post) {
    const csrf = await csrfToken(env, user.uid)
    const cf = (req as Request & { cf?: { city?: string; country?: string } }).cf
    const where = [cf?.city, cf?.country].filter(Boolean).join(", ") || "an unknown place"
    const hidden = (name: string, value: string) => `<input type="hidden" name="${name}" value="${esc(value)}">`
    const known = await knownComputer(env, user.uid, f.pub, f.fp)
    const shownName = known?.name || f.name
    return page(known ? "Reconnect computer" : "Allow this computer?", `<h1>${known ? `Reconnect ${esc(shownName)}?` : "Allow this computer?"}</h1>
<dl>
<dt>Name</dt><dd>${esc(shownName)}</dd>
<dt>Platform</dt><dd>${esc(f.platform || "unknown")}</dd>
<dt>Location</dt><dd>${esc(where)}</dd>
<dt>Time</dt><dd>${esc(new Date().toUTCString())}</dd>
</dl>
${known?.revokedAt ? `<p>Removed ${esc(ago(known.revokedAt))}.</p>` : ""}
<p class="warn">Only allow this if you just ran <code>clearspec login</code> on this computer. If someone sent you this page, click Deny.</p>
<form method="post" action="/device/authorize" style="display:flex;gap:.5rem">
${hidden("csrf", csrf)}${hidden("port", String(f.port))}${hidden("state", f.state)}${hidden("challenge", f.challenge)}${hidden("pub", f.pub)}${hidden("name", f.name)}${hidden("platform", f.platform)}${hidden("fp", f.fp)}${hidden("version", f.version)}
<button class="primary" type="submit" name="decision" value="allow">Allow</button>
<button class="secondary" type="submit" name="decision" value="deny">Deny</button>
</form>`, 200, AUTHORIZE_CSP)
  }

  const decision = String(form?.get("decision") ?? "")
  if (decision !== "allow" && decision !== "deny") return page("Not valid", `<h1>That isn't valid</h1><p>Run <code>clearspec login</code> again.</p>`, 400)

  // Deny only sends the browser back; no device is created.
  if (decision === "deny") return redirect(callbackUrl(f.port, { error: "access_denied", state: f.state }), AUTHORIZE_CSP)

  const code = randomToken(32) // the browser gets the code once; only its sha256 is stored, for 2 minutes
  await deviceAuth.issueAuthCode(await sha256(code), {
    uid: user.uid, login: user.login, challenge: f.challenge, pub: f.pub, name: f.name, platform: f.platform, fp: f.fp, version: f.version,
  })
  return redirect(callbackUrl(f.port, { code, state: f.state }), AUTHORIZE_CSP)
}
