// Input checks for the device sign-in routes, and the PKCE check. Pure: no "cloudflare:" imports, so the Node tests
// can load this file. Contract: .scratch/device-connection/protocol.md (limits) and spec.md (localhost return).
import { fromB64url, safeEqual, sha256 } from "./util.ts"

/** 43 b64url characters: a 32-byte value (a key, a state, a challenge or a token) or a sha256 digest. */
export const KEY43 = /^[A-Za-z0-9_-]{43}$/

/** A raw Ed25519 public key: 43 b64url characters decoding to exactly 32 bytes. */
export const validPub = (s: unknown) => typeof s === "string" && KEY43.test(s) && fromB64url(s).length === 32

/** A PKCE verifier (RFC 7636): 43 to 128 unreserved characters. */
export const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/

export type DeviceFields = { pub: string; name: string; platform: string; fp: string; version: string }

/** The device fields shared by /api/device/code and /device/authorize, with the same limits, or null when any is bad. */
export function deviceFields(v: Record<string, unknown>): DeviceFields | null {
  const name = typeof v.name === "string" ? v.name.trim() : ""
  if (!validPub(v.pub) || !name || name.length > 80) return null
  if (typeof v.platform !== "string" || v.platform.length > 40 || !/^[a-z0-9-]*$/.test(v.platform)) return null
  if (typeof v.fp !== "string" || !KEY43.test(v.fp)) return null
  if (typeof v.version !== "string" || v.version.length > 20) return null
  return { pub: v.pub as string, name, platform: v.platform, fp: v.fp, version: v.version }
}

/** A redirect port: an integer from 1024 to 65535, given as digits only. */
export function parsePort(v: unknown): number | null {
  const s = String(v ?? "")
  if (!/^\d{1,5}$/.test(s)) return null
  const n = Number(s)
  return n >= 1024 && n <= 65535 ? n : null
}

export type AuthorizeFields = DeviceFields & { port: number; state: string; challenge: string }

/** The fields of GET and POST /device/authorize, checked, or null. */
export function authorizeFields(v: Record<string, unknown>): AuthorizeFields | null {
  const port = parsePort(v.port)
  if (port === null) return null
  if (typeof v.state !== "string" || !KEY43.test(v.state)) return null
  if (typeof v.challenge !== "string" || !KEY43.test(v.challenge)) return null
  const device = deviceFields(v)
  if (!device) return null
  return { ...device, port, state: v.state, challenge: v.challenge }
}

/** True when sha256(verifier) equals the stored challenge (both b64url), compared in constant time. */
export async function pkceMatches(verifier: string, challenge: string): Promise<boolean> {
  return safeEqual(await sha256(verifier), challenge)
}

/** What a signature is for. The first line of the signed message names it, so a signature for one purpose can't pass for another. */
export type SignPurpose = "session" | "revoke" | "reauth"

const PURPOSE_LINE: Record<SignPurpose, string> = {
  session: "clearspec-device-v1",
  revoke: "clearspec-revoke-v1",
  reauth: "clearspec-reauth-v1",
}

/** The UTF-8 text the device signs: the purpose line, the server origin, the device id and the nonce, joined by newlines. */
export function signedMessage(purpose: SignPurpose, origin: string, deviceId: string, nonce: string): string {
  return [PURPOSE_LINE[purpose], origin, deviceId, nonce].join("\n")
}

/** How long a device has to answer a reauth nonce before its connection is closed. */
export const REAUTH_ANSWER_MS = 30_000

/** How often an open device connection is asked to prove its key again: 6 hours unless REAUTH_INTERVAL_MS says otherwise. */
export const REAUTH_DEFAULT_MS = 6 * 60 * 60_000

/** The REAUTH_INTERVAL_MS setting: a positive number of milliseconds, or the default when it is missing or not one. */
export function reauthIntervalMs(raw: unknown): number {
  const n = typeof raw === "string" && raw.trim() !== "" ? Number(raw) : NaN
  return Number.isFinite(n) && n > 0 ? n : REAUTH_DEFAULT_MS
}

/** The only redirect target for an approved or denied sign-in: the CLI's loopback listener on the chosen port. */
export function callbackUrl(port: number, params: Record<string, string>): string {
  return `http://127.0.0.1:${port}/callback?${new URLSearchParams(params)}`
}
