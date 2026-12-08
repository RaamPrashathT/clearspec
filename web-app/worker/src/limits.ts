// Fixed-window rate limits as pure functions over one row of the DeviceAuth `limits` table. The Durable Object stores
// the row; this file decides what a hit does to it. No imports from "cloudflare:workers", so Node can test this file.

export type LimitRow = { count: number; windowStart: number; lockedUntil: number }
export type LimitStep = { row: LimitRow; ok: boolean; retryAfterSec: number }

export const HOUR_MS = 60 * 60_000
/** Rows whose window ended this long ago (and that are not locked) are deleted. Every window here is an hour or less. */
export const STALE_MS = 24 * 60 * 60_000

/** Whole seconds, at least 1, for a Retry-After value. */
const seconds = (ms: number) => Math.max(1, Math.ceil(ms / 1000))

/** RATE_LIMITS=off turns every limit off (for tests that need a clean slate without the dev reset). */
export const limitsOn = (env: { RATE_LIMITS?: string }) => env.RATE_LIMITS !== "off"

/**
 * One hit on a fixed window: at most `max` hits per `windowMs`. A refused hit is not counted, so retries during a
 * block don't push its end back. With `lockMs`, the hit that reaches `max` also locks the key for `lockMs`: that hit
 * is still ok (its failure was already decided by the caller), and every hit during the lock is refused.
 */
export function hitRow(row: LimitRow | null, now: number, max: number, windowMs: number, lockMs = 0): LimitStep {
  const cur = row ?? { count: 0, windowStart: now, lockedUntil: 0 }
  if (cur.lockedUntil > now) return { row: cur, ok: false, retryAfterSec: seconds(cur.lockedUntil - now) }
  // A window that has run out, or one that starts in the future (the clock moved back), begins again now.
  const fresh = now - cur.windowStart >= windowMs || cur.windowStart > now
  const win: LimitRow = fresh ? { count: 0, windowStart: now, lockedUntil: 0 } : cur
  if (win.count >= max) return { row: win, ok: false, retryAfterSec: seconds(win.windowStart + windowMs - now) }
  if (lockMs > 0 && win.count + 1 >= max) {
    return { row: { count: 0, windowStart: now, lockedUntil: now + lockMs }, ok: true, retryAfterSec: 0 }
  }
  return { row: { ...win, count: win.count + 1 }, ok: true, retryAfterSec: 0 }
}

/** Read only: is the key locked right now? Counts nothing. */
export function checkRow(row: LimitRow | null, now: number): LimitStep {
  if (row && row.lockedUntil > now) return { row, ok: false, retryAfterSec: seconds(row.lockedUntil - now) }
  return { row: row ?? { count: 0, windowStart: now, lockedUntil: 0 }, ok: true, retryAfterSec: 0 }
}

// ---------- keys ----------

/** Failed code entries on /link, per signed-in user. */
export const linkUserKey = (uid: string) => `link:user:${uid}`
/** Challenges for one computer of one user. */
/** Keyed by caller IP too: anyone who learns a uid and device id can't use up that computer's allowance from elsewhere. */
export const challengeKey = (uid: string, deviceId: string, ip: string) => `challenge:${uid}:${deviceId}:${ip}`
/** Codes requested from one IP address. */
export const codeIpKey = (ip: string) => `code:ip:${ip}`

/**
 * The address to limit POST /api/device/code by, or null when this request gets no IP limit.
 *
 * Production: the connecting address from Cloudflare ("local" if the header is missing).
 *
 * Local dev (MODE=dev on localhost): the CLI's sign-ins all come from 127.0.0.1, and the e2e run makes many of them,
 * so a plain local request is not IP-limited. A request that carries x-clearspec-test-ip is limited as that address,
 * so the e2e can simulate distinct IPs. The CLI can't add headers, so its sign-ins stay unlimited. The header is
 * ignored on any other host and in production.
 */
export function codeLimitIp(req: { headers: Headers }, env: { MODE?: string; RATE_LIMITS?: string }, localHost: boolean): string | null {
  if (!limitsOn(env)) return null
  if (env.MODE === "dev" && localHost) {
    const test = req.headers.get("x-clearspec-test-ip")
    return test && /^[A-Za-z0-9.:-]{1,64}$/.test(test) ? test : null
  }
  return req.headers.get("cf-connecting-ip") || "local"
}
