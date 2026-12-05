import * as React from "react"

export type ThemeChoice = "light" | "dark" | "system"

/** Also read by the inline script in index.html, which sets the class before first paint. */
const KEY = "clearspec:theme"
const media = window.matchMedia("(prefers-color-scheme: dark)")
const listeners = new Set<() => void>()

function read(): ThemeChoice {
  try {
    const v = localStorage.getItem(KEY)
    return v === "light" || v === "dark" ? v : "system"
  } catch {
    return "system"
  }
}

let choice = read()

function apply() {
  document.documentElement.classList.toggle("dark", choice === "dark" || (choice === "system" && media.matches))
}

export function setTheme(next: ThemeChoice) {
  choice = next
  try { localStorage.setItem(KEY, next) } catch { /* private mode */ }
  apply()
  listeners.forEach((l) => l())
}

media.addEventListener("change", apply)
apply()

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** The picked theme (not the resolved one). */
export function useTheme(): ThemeChoice {
  return React.useSyncExternalStore(subscribe, () => choice)
}
