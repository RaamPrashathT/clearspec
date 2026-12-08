import * as React from "react"
import { CheckIcon, ChevronDownIcon, FolderOpenIcon, LaptopIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { AddComputer, CopyLine } from "@/views/setup"
import { loginCommand, useServerConfig } from "@/lib/computer-commands"
import { deleteRemovedDevice, listRemovedDevices, removeConnector, type RemovedDevice } from "@/lib/api"
import { agoText, requestRefresh } from "@/lib/refresh"
import { useWorkspace } from "@/lib/workspace"
import type { Connector } from "@/lib/types"

type Status = { dot: string; text: string }

/** Online / Reconnecting… / Offline · last seen / Needs update / Stale, as a dot colour and a word. */
function statusOf(d: Connector | undefined, stale: boolean, loaded: boolean): Status {
  if (!loaded) return { dot: "bg-muted-foreground/48", text: "Loading…" }
  if (!d) return { dot: "bg-muted-foreground/48", text: "No computers yet" }
  if (stale) return { dot: "bg-warn", text: "Stale" }
  if (d.state === "online") return { dot: "bg-ok", text: "Online" }
  if (d.state === "reconnecting") return { dot: "bg-warn", text: "Reconnecting…" }
  if (d.state === "needs-update") return { dot: "bg-warn", text: "Needs update" }
  return { dot: "bg-muted-foreground/48", text: `Offline · last seen ${agoText(d.lastSeen)}` }
}

function StatusLine({ status }: { status: Status }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
      <span className={cn("size-2 shrink-0 rounded-full", status.dot)} aria-hidden="true" />
      <span className="truncate">{status.text}</span>
    </span>
  )
}

/** Top of the sidebar, one line: which computer new work goes to, and what to do about it. */
export function DevicePicker() {
  const ws = useWorkspace()
  const [open, setOpen] = React.useState(false)
  const [dialog, setDialog] = React.useState<"add" | "manage" | null>(null)
  const [details, setDetails] = React.useState(false)
  const config = useServerConfig()
  const login = loginCommand(window.location.origin, config?.defaultServer)
  const [removeError, setRemoveError] = React.useState("")
  const [removed, setRemoved] = React.useState<RemovedDevice[]>([])
  const [showRemoved, setShowRemoved] = React.useState(false)
  const [deleting, setDeleting] = React.useState<RemovedDevice | null>(null)
  const [deleteError, setDeleteError] = React.useState("")

  // Reloaded whenever the computer list reloads, so a removal or a delete shows up here too.
  React.useEffect(() => {
    let alive = true
    listRemovedDevices().then((r) => { if (alive) setRemoved(r) }).catch(() => { if (alive) setRemoved([]) })
    return () => { alive = false }
  }, [ws.devices])

  const loaded = ws.devices !== null
  const devices = ws.devices ?? []
  const device = devices.find((d) => d.id === ws.deviceId)
  const status = statusOf(device, ws.devicesStale, loaded)
  const known = React.useMemo(() => new Set(devices.map((d) => d.id)), [devices])
  const agents = (ws.caps?.agents ?? []).filter((a) => a.available)

  function pick(d: Connector) {
    ws.setDeviceId(d.id)
    setOpen(false)
  }

  async function remove(d: Connector) {
    setRemoveError("")
    try {
      await removeConnector(d.id)
      requestRefresh()
    } catch (e: any) {
      setRemoveError(e.message ?? "Couldn't remove that computer")
    }
  }

  async function deleteRemoved(d: RemovedDevice) {
    setDeleteError("")
    try {
      await deleteRemovedDevice(d.id)
      setDeleting(null)
      setRemoved((list) => list.filter((x) => x.id !== d.id))
      requestRefresh()
    } catch (e: any) {
      setDeleteError(e.message ?? "Couldn't delete that computer")
    }
  }

  return (
    <>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          render={<button type="button" title={status.text} className="flex h-8 w-full min-w-0 items-center gap-2 rounded-lg border border-input px-2 text-left hover:bg-muted aria-expanded:bg-muted" />}
        >
          <LaptopIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{device?.name ?? (!loaded ? "Computers" : devices.length ? "Choose a computer" : "No computers yet")}</span>
          {/* "Offline · last seen …" is shortened here; the full text is in the list and the tooltip. */}
          {device && <span className="flex shrink-0"><StatusLine status={{ ...status, text: status.text.split(" · ")[0] }} /></span>}
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </PopoverTrigger>

        <PopoverContent align="start" className="w-[248px]">
          {devices.length > 0 && (
            <div className="grid gap-0.5" role="group" aria-label="Computers">
              {devices.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => pick(d)}
                  className="flex min-h-8 items-center gap-2 rounded-md px-2 py-1 text-left hover:bg-muted"
                >
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm">{d.name}</span>
                    <StatusLine status={statusOf(d, ws.devicesStale, true)} />
                  </span>
                  {d.id === ws.deviceId && <CheckIcon className="size-4 shrink-0 text-primary" aria-label="Selected" />}
                </button>
              ))}
            </div>
          )}
          {devices.length > 0 && <div role="separator" className="my-1 h-px bg-border" />}

          {removed.length > 0 && (
            <div className="grid gap-0.5">
              <button
                type="button"
                onClick={() => setShowRemoved((v) => !v)}
                aria-expanded={showRemoved}
                className="flex min-h-8 items-center gap-2 rounded-md px-2 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChevronDownIcon className={cn("size-4 transition-transform", showRemoved && "rotate-180")} aria-hidden="true" />
                Removed computers
              </button>
              {showRemoved && removed.map((d) => (
                <div key={d.id} className="flex min-h-8 items-center gap-2 px-2 py-1">
                  <span className="grid min-w-0 flex-1 gap-0.5">
                    <span className="truncate text-sm text-muted-foreground">{d.name}</span>
                    <span className="truncate text-xs text-muted-foreground">removed {agoText(d.removedAt)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={() => { setOpen(false); setDeleteError(""); setDeleting(d) }}
                    className="shrink-0 text-xs text-destructive hover:underline"
                  >
                    Delete permanently
                  </button>
                </div>
              ))}
            </div>
          )}
          {removed.length > 0 && <div role="separator" className="my-1 h-px bg-border" />}

          <MenuAction onClick={() => { setOpen(false); setDialog("add") }} icon={<PlusIcon />}>Add a computer</MenuAction>
          <MenuAction onClick={() => { setOpen(false); setDialog("manage") }} icon={<LaptopIcon />}>Manage computers</MenuAction>
          {device && (
            <MenuAction
              disabled={!device.online}
              onClick={() => { setOpen(false); ws.chooseFolder() }}
              icon={<FolderOpenIcon />}
            >
              Choose folder
            </MenuAction>
          )}
          {device && !device.online && (
            <p className="px-2 pb-2 text-xs text-muted-foreground">
              It reconnects by itself when the computer is on and you're logged in. If it doesn't, run <code className="font-mono">clearspec status</code> on it.
            </p>
          )}
          {device?.state === "needs-update" && (
            <div className="grid gap-1 px-2 pb-2">
              <span className="text-xs text-muted-foreground">Update clearspec on {device.name}, then sign in again:</span>
              <CopyLine text="npm i -g clearspec@latest" />
              <CopyLine text={login} />
            </div>
          )}

          {ws.folderError && <p className="px-2 py-1 text-xs text-destructive">{ws.folderError}</p>}

          {device && (
            <>
              <div role="separator" className="my-1 h-px bg-border" />
              <button
                type="button"
                onClick={() => setDetails((v) => !v)}
                aria-expanded={details}
                className="flex min-h-8 items-center gap-2 rounded-md px-2 text-left text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <ChevronDownIcon className={cn("size-4 transition-transform", details && "rotate-180")} aria-hidden="true" />
                Details
              </button>
              {details && (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 px-2 pt-1 pb-2 text-xs">
                  <dt className="text-muted-foreground">Helper</dt>
                  <dd className="font-mono">clearspec {device.version || "unknown"}</dd>
                  <dt className="text-muted-foreground">Folder</dt>
                  <dd className="min-w-0 break-all font-mono">
                    {ws.targetMissing ? <span className="font-sans text-destructive">Folder not found on this computer</span> : ws.target || "No folder chosen for this environment"}
                  </dd>
                  <dt className="text-muted-foreground">Agents</dt>
                  <dd>
                    {ws.caps && ws.caps.at === 0
                      ? "Not checked yet"
                      : agents.length ? agents.map((a) => a.name).join(", ") : "None available"}
                  </dd>
                </dl>
              )}
            </>
          )}
        </PopoverContent>
      </Popover>

      <Dialog open={dialog === "add"} onOpenChange={(o) => setDialog(o ? "add" : null)}>
        <DialogContent className="w-[min(92vw,480px)]">
          <DialogTitle className="text-base font-semibold">Add a computer</DialogTitle>
          <AddComputer
            known={known}
            onCancel={() => setDialog(null)}
            onAdded={(c) => { ws.setDeviceId(c.id); requestRefresh(); setDialog(null) }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={(o) => { if (!o) setDeleting(null) }}>
        {deleting && (
          <DialogContent>
            <DialogTitle className="text-base font-semibold">Delete {deleting.name} permanently?</DialogTitle>
            <DialogDescription className="text-sm text-muted-foreground">
              It's removed from clearspec for good, along with its list of agents. Its environments and chats stay, but they
              can't run on it. This can't be undone.
            </DialogDescription>
            {deleteError && <p className="text-sm text-destructive">{deleteError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setDeleting(null)}>Cancel</Button>
              <Button type="button" variant="destructive" onClick={() => void deleteRemoved(deleting)}>Delete permanently</Button>
            </div>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={dialog === "manage"} onOpenChange={(o) => setDialog(o ? "manage" : null)}>
        <DialogContent>
          <DialogTitle className="text-base font-semibold">Manage computers</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Removing a computer signs it out of clearspec. Its project files stay on that computer.
          </DialogDescription>
          {devices.length === 0 && <p className="text-sm text-muted-foreground">No computers yet.</p>}
          <ul className="grid gap-1">
            {devices.map((d) => (
              <li key={d.id} className="flex min-h-8 items-center gap-2">
                <span className="grid min-w-0 flex-1 gap-0.5">
                  <span className="truncate text-sm">{d.name}</span>
                  <StatusLine status={statusOf(d, ws.devicesStale, true)} />
                </span>
                <Button type="button" variant="outline" size="icon-sm" aria-label={`Remove ${d.name}`} onClick={() => remove(d)}>
                  <Trash2Icon />
                </Button>
              </li>
            ))}
          </ul>
          {removeError && <p className="text-sm text-destructive">{removeError}</p>}
          <div className="flex justify-end">
            <Button type="button" variant="outline" size="sm" onClick={() => setDialog(null)}>Done</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

function MenuAction({ children, icon, onClick, disabled }: { children: React.ReactNode; icon: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-8 items-center gap-2 rounded-md px-2 text-left text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-50 [&_svg:not([class*='size-'])]:size-4 [&_svg]:shrink-0"
    >
      {icon}
      {children}
    </button>
  )
}
