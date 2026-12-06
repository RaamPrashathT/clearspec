/** Fired when Ctrl+B (Cmd+B on a Mac) is pressed anywhere in the app. The workspace shell folds the sidebar on it. */
export const TOGGLE_SIDEBAR = "clearspec:toggle-sidebar"

/**
 * A keydown listener for the shortcut. Add it in the capture phase, so no field, menu or dialog can swallow the key
 * first. Mockup frames need it on their own window too: key presses inside a frame never reach the page around it.
 */
export function sidebarShortcut(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return
  const key = e.key.toLowerCase()
  // On non-Latin layouts `key` is another script's letter, so fall back to the physical key.
  if (key !== "b" && !(e.code === "KeyB" && !/^[a-z]$/.test(key))) return
  e.preventDefault()
  e.stopPropagation()
  if (!e.repeat) window.dispatchEvent(new Event(TOGGLE_SIDEBAR))
}
