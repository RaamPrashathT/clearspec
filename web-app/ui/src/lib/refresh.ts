import * as React from "react"

/** Fired by requestRefresh(). Devices, environments, capabilities and the chat list reload on it. */
export const REFRESH_EVENT = "clearspec:refresh"

/** Ask the shell (devices, environments, chat list) to reload now. */
export function requestRefresh() {
  window.dispatchEvent(new Event(REFRESH_EVENT))
}

/** A counter that changes every 10 s, on focus, on regaining the network, and on requestRefresh(). */
export function useRefreshTick(): number {
  const [tick, setTick] = React.useState(0)
  React.useEffect(() => {
    const bump = () => setTick((t) => t + 1)
    const timer = setInterval(bump, 10_000)
    window.addEventListener("focus", bump)
    window.addEventListener("online", bump)
    window.addEventListener(REFRESH_EVENT, bump)
    return () => {
      clearInterval(timer)
      window.removeEventListener("focus", bump)
      window.removeEventListener("online", bump)
      window.removeEventListener(REFRESH_EVENT, bump)
    }
  }, [])
  return tick
}

/** "3m ago" style text for a timestamp in ms. */
export function agoText(ms: number): string {
  const mins = Math.max(0, Math.round((Date.now() - ms) / 60000))
  if (mins < 1) return "just now"
  if (mins < 60) return `${mins}m ago`
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`
  return `${Math.round(mins / 1440)}d ago`
}
