// The state of a computer as the web app shows it. Pure: no imports from "cloudflare:workers", so Node can test it.
import { isBelow } from "./semver.ts"

/** A computer whose connection dropped this recently is "reconnecting", not offline. */
export const RECONNECT_WINDOW_MS = 2 * 60_000

export type DeviceState = "online" | "reconnecting" | "offline" | "needs-update"

/**
 * needs-update when the reported version is below the Worker's minimum (online or not); else online when the socket is
 * open; else reconnecting when the connection dropped (lastSeen) less than two minutes ago; else offline.
 */
export function deviceState(d: { online: boolean; lastSeen: number; version: string; now: number; minVersion?: string | null }): DeviceState {
  if (d.minVersion && isBelow(d.version, d.minVersion)) return "needs-update"
  if (d.online) return "online"
  if (d.now - d.lastSeen < RECONNECT_WINDOW_MS) return "reconnecting"
  return "offline"
}
