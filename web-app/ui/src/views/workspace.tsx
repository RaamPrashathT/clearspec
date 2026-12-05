import * as React from "react"
import { cn } from "cn"
import { MenuIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogDrawer, DialogTrigger } from "@/components/ui/dialog"
import { Sidebar, SidebarRail } from "@/components/app/sidebar"
import { MeContext } from "@/components/app/run-header"
import { NewChatView, ChatView } from "@/views/chat"
import { api, baseName, deviceCapabilities, listEnvironments, pickFolder, saveEnvironmentRequest } from "@/lib/api"
import { useRefreshTick, requestRefresh } from "@/lib/refresh"
import { useStored } from "@/lib/stored"
import { WorkspaceContext, type DeviceCaps, type Environment, type Workspace } from "@/lib/workspace"
import type { Config, Connector } from "@/lib/types"

export type WorkspaceRoute = { kind: "new" } | { kind: "chat"; id: string }

type Prefs = { deviceId: string; envId: string | null }

const prefsKey = (login: string) => `clearspec:ws:${login}`

function readPrefs(login: string): Prefs {
  try {
    const v = JSON.parse(localStorage.getItem(prefsKey(login)) ?? "{}")
    return { deviceId: typeof v.deviceId === "string" ? v.deviceId : "", envId: typeof v.envId === "string" ? v.envId : null }
  } catch {
    return { deviceId: "", envId: null }
  }
}

function writePrefs(login: string, p: Prefs) {
  try { localStorage.setItem(prefsKey(login), JSON.stringify(p)) } catch { /* private mode */ }
}

/** Devices, environments, capabilities and the selection. Reloads on the shared refresh tick. */
function WorkspaceProvider({ login, children }: { login: string; children: React.ReactNode }) {
  const [prefs, setPrefs] = React.useState<Prefs>(() => readPrefs(login))
  const [devices, setDevices] = React.useState<Connector[] | null>(null)
  const [devicesStale, setDevicesStale] = React.useState(false)
  const [envs, setEnvs] = React.useState<Environment[] | null>(null)
  const [capsState, setCapsState] = React.useState<{ deviceId: string; caps: DeviceCaps } | null>(null)
  const [folderError, setFolderError] = React.useState("")
  const tick = useRefreshTick()
  const { deviceId, envId } = prefs

  React.useEffect(() => writePrefs(login, prefs), [login, prefs])

  // A failed refresh keeps the last list and marks it stale.
  React.useEffect(() => {
    let alive = true
    api<Connector[]>("/api/connectors")
      .then((list) => { if (alive) { setDevices(list); setDevicesStale(false) } })
      .catch(() => { if (alive) { setDevices((cur) => cur ?? []); setDevicesStale(true) } })
    return () => { alive = false }
  }, [tick])

  React.useEffect(() => {
    let alive = true
    listEnvironments()
      .then((list) => { if (alive) setEnvs(list) })
      .catch(() => { /* keep the last list */ })
    return () => { alive = false }
  }, [tick])

  React.useEffect(() => {
    if (!deviceId) return
    let alive = true
    deviceCapabilities(deviceId)
      .then((caps) => { if (alive) setCapsState({ deviceId, caps }) })
      .catch(() => { /* keep the last list */ })
    return () => { alive = false }
  }, [deviceId, tick])

  // Pick a device when none is chosen or the chosen one has gone: an online one first.
  React.useEffect(() => {
    if (!devices || devices.length === 0) return
    if (devices.some((d) => d.id === deviceId)) return
    const pick = devices.find((d) => d.online) ?? devices[0]
    setPrefs((p) => ({ ...p, deviceId: pick.id }))
  }, [devices, deviceId])

  // An environment that was deleted is no longer selected.
  React.useEffect(() => {
    if (envs && envId && !envs.some((e) => e.id === envId)) setPrefs((p) => ({ ...p, envId: null }))
  }, [envs, envId])

  const setDeviceId = React.useCallback((id: string) => setPrefs((p) => ({ ...p, deviceId: id })), [])
  const setEnvId = React.useCallback((id: string | null) => setPrefs((p) => ({ ...p, envId: id })), [])

  const saveEnvironment = React.useCallback(async (e: Partial<Environment> & { name: string }) => {
    const { id, createdAt: _createdAt, ...body } = e
    const saved = await saveEnvironmentRequest(id, body)
    setEnvs((cur) => {
      const list = cur ?? []
      return list.some((x) => x.id === saved.id) ? list.map((x) => (x.id === saved.id ? saved : x)) : [...list, saved]
    })
    return saved
  }, [])

  const environments = envs ?? []
  const env = environments.find((e) => e.id === envId)
  const target = env?.targets?.[deviceId] ?? ""
  const caps = capsState && capsState.deviceId === deviceId ? capsState.caps : null

  const chooseFolder = React.useCallback(async () => {
    const device = devices?.find((d) => d.id === deviceId)
    if (!device) return
    setFolderError("")
    try {
      const r = await pickFolder(device.id, target || device.cwd)
      if (!r.path) return
      if (env) {
        await saveEnvironment({ ...env, targets: { ...env.targets, [device.id]: r.path } })
      } else {
        const created = await saveEnvironment({ name: baseName(r.path), targets: { [device.id]: r.path } })
        setEnvId(created.id)
      }
    } catch (err: any) {
      setFolderError(err.message ?? "Couldn't choose a folder")
    }
  }, [devices, deviceId, target, env, saveEnvironment, setEnvId])

  const ws: Workspace = {
    devices,
    devicesStale,
    deviceId,
    setDeviceId,
    environments,
    envId,
    setEnvId,
    saveEnvironment,
    target,
    caps,
    refreshCaps: requestRefresh,
    refreshChats: requestRefresh,
    openChat: (chatId) => { location.hash = `/c/${chatId}` },
    newChat: () => { location.hash = "/new" },
    chooseFolder: () => { void chooseFolder() },
    folderError,
  }

  return <WorkspaceContext.Provider value={ws}>{children}</WorkspaceContext.Provider>
}

/** Sidebar on the left (collapsible; a drawer below 768px), the conversation in the centre. */
export function Workspace({ config, route }: { config: Config; route: WorkspaceRoute }) {
  const me = React.useContext(MeContext)
  return (
    <WorkspaceProvider login={me?.login ?? ""}>
      <WorkspaceShell config={config} route={route} />
    </WorkspaceProvider>
  )
}

function WorkspaceShell({ config, route }: { config: Config; route: WorkspaceRoute }) {
  const [drawerOpen, setDrawerOpen] = React.useState(false)
  const activeChatId = route.kind === "chat" ? route.id : null
  const [collapsed, setCollapsed] = useStored("clearspec:sidebar-collapsed", false)
  const [focusSearch, setFocusSearch] = React.useState(false)

  // Ctrl+B (Cmd+B on a Mac) folds the sidebar.
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "b") return
      e.preventDefault()
      setFocusSearch(false)
      setCollapsed((v) => !v)
    }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  }, [setCollapsed])
  const center = route.kind === "new"
    ? <NewChatView config={config} />
    : <ChatView key={route.id} chatId={route.id} config={config} />

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Below 768px: a 40px top bar; the sidebar opens as a drawer from its menu button. */}
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-2 md:hidden">
        <Dialog open={drawerOpen} onOpenChange={setDrawerOpen}>
          <DialogTrigger render={<Button variant="ghost" size="icon" aria-label="Open chats" />}>
            <MenuIcon />
          </DialogTrigger>
          <DialogDrawer aria-label="Chats">
            <Sidebar activeChatId={activeChatId} onNavigate={() => setDrawerOpen(false)} />
          </DialogDrawer>
        </Dialog>
        <span className="text-sm font-semibold tracking-tight">clearspec</span>
      </header>
      <div className="flex min-h-0 flex-1">
        {/* The width animates; the content keeps its own width and is clipped, so nothing reflows on the way. */}
        <aside className={cn("hidden shrink-0 overflow-hidden border-r transition-[width] duration-200 ease-out motion-reduce:transition-none md:flex", collapsed ? "w-[49px]" : "w-[264px]")}>
          {collapsed ? (
            <SidebarRail activeChatId={activeChatId} onExpand={(search) => { setFocusSearch(search); setCollapsed(false) }} />
          ) : (
            <div className="flex w-[263px] shrink-0 flex-col">
              <Sidebar activeChatId={activeChatId} focusSearch={focusSearch} onCollapse={() => { setFocusSearch(false); setCollapsed(true) }} />
            </div>
          )}
        </aside>
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">{center}</main>
      </div>
    </div>
  )
}
