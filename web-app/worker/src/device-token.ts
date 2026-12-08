// Device access tokens (15 minutes), the device fingerprint hash, and the secrets behind them. Pure: no
// "cloudflare:" imports, so the Node tests can load this file.
import { b64url, fromB64url, safeEqual } from "./util.ts"

export const ACCESS_TTL_MS = 15 * 60_000

type SecretsEnv = {
  MODE?: string
  SESSION_SECRET?: string
  DEVICE_TOKEN_SECRET?: string
  DEVICE_FP_SECRET?: string
}

/** The key for device tokens ("token") or fingerprints ("fp"). Dev falls back to a key derived from SESSION_SECRET. */
export function deviceSecret(env: SecretsEnv, kind: "token" | "fp"): string {
  const own = kind === "token" ? env.DEVICE_TOKEN_SECRET : env.DEVICE_FP_SECRET
  if (own) return own
  if (env.MODE === "dev") return `${env.SESSION_SECRET || "dev-only-secret"}:device-${kind}`
  throw new Error(`Server misconfigured: DEVICE_${kind === "token" ? "TOKEN" : "FP"}_SECRET is missing`)
}

async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"])
  return b64url(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(data)))
}

/** A short access token for one device of one user: `v1.<payload>.<mac>`. */
export async function signAccess(env: SecretsEnv, who: { uid: string; deviceId: string }, now = Date.now()) {
  const exp = now + ACCESS_TTL_MS
  const payload = b64url(new TextEncoder().encode(JSON.stringify({ uid: who.uid, deviceId: who.deviceId, exp })))
  const mac = await hmac(deviceSecret(env, "token"), `v1.${payload}`)
  return { access: `v1.${payload}.${mac}`, exp }
}

/** The user and device a valid, unexpired access token names; null for anything else. */
export async function verifyAccess(env: SecretsEnv, token: string, now = Date.now()): Promise<{ uid: string; deviceId: string } | null> {
  try {
    const [version, payload, mac] = token.split(".")
    if (version !== "v1" || !payload || !mac) return null
    const expected = await hmac(deviceSecret(env, "token"), `v1.${payload}`)
    if (!safeEqual(mac, expected)) return null
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload)))
    if (typeof data.uid !== "string" || typeof data.deviceId !== "string" || typeof data.exp !== "number") return null
    if (data.exp <= now) return null
    return { uid: data.uid, deviceId: data.deviceId }
  } catch {
    return null
  }
}

/** Keyed hash of a device fingerprint for one user, so the stored value can't be matched across users. */
export async function fpHash(env: SecretsEnv, uid: string, fp: string) {
  return hmac(deviceSecret(env, "fp"), `${uid}\n${fp}`)
}
