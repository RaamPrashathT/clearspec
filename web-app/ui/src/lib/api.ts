import { marked } from "marked"

/** JSON call to the local server. The launch token lives in an HttpOnly cookie, so no headers are needed. */
export async function api<T = any>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, body === undefined ? {} : {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error ?? `HTTP ${res.status}`), { status: res.status })
  return data as T
}

export const ATTACH_TYPES = [".png", ".jpg", ".jpeg", ".pdf", ".md", ".txt", ".csv"]
export const ATTACH_MAX_BYTES = 6 * 1024 * 1024
export const ATTACH_MAX_FILES = 5

/** Why these files can't be attached, or "" when they can. */
export function checkAttachments(files: File[]): string {
  if (files.length > ATTACH_MAX_FILES) return `Attach at most ${ATTACH_MAX_FILES} files per message.`
  for (const f of files) {
    const ext = f.name.slice(f.name.lastIndexOf(".")).toLowerCase()
    if (!ATTACH_TYPES.includes(ext)) return `${f.name}: only ${ATTACH_TYPES.join(" ")} files can be attached.`
    if (f.size > ATTACH_MAX_BYTES) return `${f.name} is over 6 MB.`
  }
  return ""
}

export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n >= 1024 ? `${Math.round(n / 1024)} KB` : `${n} B`)

/** Multipart upload of attachments to a run. */
export async function uploadAttachments(runId: string, files: File[]): Promise<{ files: { name: string; size: number }[] }> {
  const form = new FormData()
  for (const f of files) form.append("files", f, f.name)
  const res = await fetch(`/api/sessions/${runId}/attach`, { method: "POST", body: form })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`)
  return data
}

const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)

// Raw HTML in agent output is shown as text, never executed.
marked.use({ renderer: { html: (t: any) => esc(typeof t === "string" ? t : t.text) } })

export const md = (text: string) => marked.parse(text ?? "", { async: false }) as string

export const baseName = (p: string) => String(p).split(/[\\/]/).filter(Boolean).pop() ?? p

export function loadForm(): Record<string, any> {
  try { return JSON.parse(localStorage.getItem("clearspec.form") ?? "{}") } catch { return {} }
}
export function saveForm(patch: Record<string, any>) {
  try { localStorage.setItem("clearspec.form", JSON.stringify({ ...loadForm(), ...patch })) } catch { /* private mode */ }
}

export function resetText(iso: string | null) {
  if (!iso) return ""
  const d = new Date(iso)
  const mins = Math.round((d.getTime() - Date.now()) / 60000)
  if (mins < 60) return `resets in ${Math.max(mins, 0)} min`
  if (mins < 1440) return `resets in ${Math.round(mins / 60)} h`
  return `resets ${d.toLocaleDateString([], { weekday: "short" })}`
}

export const fmtK = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}k` : String(n))

export function notify(title: string, body: string) {
  if (!document.hidden) return
  try {
    if ("Notification" in window && Notification.permission === "granted") {
      const n = new Notification(title, { body, tag: "clearspec" })
      n.onclick = () => { window.focus(); n.close() }
    }
  } catch { /* unsupported */ }
}

// ---------- workspace API: chats, environments, device capabilities ----------

type ChatPageT = import("@/lib/types").ChatPage
type ChatDetailT = import("@/lib/types").ChatDetail
type ChatT = import("@/lib/workspace").Chat
type EnvironmentT = import("@/lib/workspace").Environment
type DeviceCapsT = import("@/lib/workspace").DeviceCaps

export type ChatQuery = { q?: string; env?: string; archived?: boolean; pinned?: boolean; cursor?: string | null; limit?: number }

/** GET /api/chats with only the parameters that are set. */
export function listChats(query: ChatQuery = {}): Promise<ChatPageT> {
  const p = new URLSearchParams()
  if (query.q) p.set("q", query.q)
  if (query.env) p.set("env", query.env)
  if (query.archived) p.set("archived", "1")
  if (query.pinned !== undefined) p.set("pinned", query.pinned ? "1" : "0")
  if (query.cursor) p.set("cursor", query.cursor)
  if (query.limit) p.set("limit", String(query.limit))
  const qs = p.toString()
  return api<ChatPageT>(`/api/chats${qs ? `?${qs}` : ""}`)
}

export const getChat = (id: string) => api<ChatDetailT>(`/api/chats/${id}`)
export const updateChat = (id: string, patch: { title?: string; archived?: boolean; pinned?: boolean; icon?: string; read?: true; envId?: string | null }) =>
  api<ChatT>(`/api/chats/${id}`, patch)
export const deleteChat = (id: string) => api<{ ok: boolean }>(`/api/chats/${id}/delete`, {})

export const listEnvironments = () => api<EnvironmentT[]>("/api/environments")
/** Create when `id` is absent, otherwise update that environment. */
export const saveEnvironmentRequest = (id: string | undefined, body: unknown) =>
  api<EnvironmentT>(id ? `/api/environments/${id}` : "/api/environments", body)

export const deviceCapabilities = (deviceId: string) => api<DeviceCapsT>(`/api/devices/${deviceId}/capabilities`)
export const pickFolder = (deviceId: string, start: string) =>
  api<{ path?: string }>(`/api/connectors/${deviceId}/pick-folder`, { start })
export const removeConnector = (deviceId: string) => api(`/api/connectors/${deviceId}/remove`, {})

export type RemovedDevice = { id: string; name: string; platform: string; removedAt: number }
/** Computers removed from clearspec, newest removal first. */
export const listRemovedDevices = () => api<RemovedDevice[]>("/api/devices/removed")
/** Deletes a removed computer for good. The server refuses (409) a computer that is not removed. */
export const deleteRemovedDevice = (deviceId: string) => api(`/api/devices/${deviceId}/delete`, {})
