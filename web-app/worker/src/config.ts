// Startup checks and small request-origin helpers. No imports from "cloudflare:workers", so Node can test this file.

const MIN_SECRET_LENGTH = 32

/** Null when the Worker's configuration is fine; otherwise the message to answer with and log. */
export function configProblem(env: {
  MODE?: string
  GITHUB_CLIENT_ID?: string
  GITHUB_CLIENT_SECRET?: string
  SESSION_SECRET?: string
  DEVICE_TOKEN_SECRET?: string
  DEVICE_FP_SECRET?: string
}): string | null {
  if (env.MODE !== "prod" && env.MODE !== "dev") return "Server misconfigured: MODE must be prod or dev"
  if (env.MODE === "dev") return null
  const missing: string[] = []
  if (!env.GITHUB_CLIENT_ID) missing.push("GITHUB_CLIENT_ID")
  for (const name of ["GITHUB_CLIENT_SECRET", "SESSION_SECRET", "DEVICE_TOKEN_SECRET", "DEVICE_FP_SECRET"] as const) {
    const value = env[name]
    if (!value || value.length < MIN_SECRET_LENGTH) missing.push(name)
  }
  return missing.length ? `Server misconfigured: missing or too short: ${missing.join(", ")}` : null
}

/** True for localhost, 127.0.0.1 and IPv6 loopback. */
export function isLocalHost(url: URL): boolean {
  const host = url.hostname
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1"
}

/** True when the request's Origin header is exactly this URL's origin. A missing Origin is not same-origin. */
export function sameOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin")
  return origin !== null && origin === url.origin
}

/** True when the session's sign-in time (iat, ms) is a number no older than maxAgeMs and not in the future. */
export function recentSignIn(iat: unknown, maxAgeMs: number, now = Date.now()): boolean {
  if (typeof iat !== "number") return false
  return now - iat <= maxAgeMs && iat <= now + 60_000
}

/** A post-sign-in destination that stays on this site: a path starting with one "/" (not "//" or "/\"). Else null. */
export function safeNext(v: unknown): string | null {
  if (typeof v !== "string" || !v.startsWith("/") || v.startsWith("//") || v.startsWith("/\\")) return null
  return v
}
