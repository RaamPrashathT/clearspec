import * as React from "react"
import { CheckIcon, ChevronDownIcon, FolderOpenIcon, LaptopIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { AddComputer, CopyLine } from "@/views/setup"
import { removeConnector } from "@/lib/api"
import { agoText, requestRefresh } from "@/lib/refresh"
import { useWorkspace } from "@/lib/workspace"
import type { Connector } from "@/lib/types"

export const RECONNECT_COMMAND = "npx -y clearspec@0.3 connect"

type Status = { dot: string; text: string }

/** Online / Offline · last seen / Stale, as a dot colour and a word. */
function statusOf(d: Connector | undefined, stale: boolean, loaded: boolean): Status {
  if (!loaded) return { dot: "bg-muted-foreground/48", text: "Loading…" }
  if (!d) return { dot: "bg-muted-foreground/48", text: "No computers yet" }
  if (stale) return { dot: "bg-warn", text: "Stale" }
  if (d.online) return { dot: "bg-ok", text: "Online" }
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
  const [reconnect, setReconnect] = React.useState(false)
  const [removeError, setRemoveError] = React.useState("")

  const loaded = ws.devices !== null
  const devices = ws.devices ?? []
  const device = devices.find((d) => d.id === ws.deviceId)
  const status = statusOf(device, ws.devicesStale, loaded)
  const known = React.useMemo(() => new Set(devices.map((d) => d.id)), [devices])
  const agents = (ws.caps?.agents ?? []).filter((a) => a.available)

  function pick(d: Connector) {
    ws.setDeviceId(d.id)
    setReconnect(false)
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

  return (
    <>
      <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setReconnect(false) }}>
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

          <MenuAction onClick={() => { setOpen(false); setDialog("add") }} icon={<PlusIcon />}>Add a device</MenuAction>
          <MenuAction onClick={() => { setOpen(false); setDialog("manage") }} icon={<LaptopIcon />}>Manage devices</MenuAction>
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
            <MenuAction onClick={() => setReconnect((v) => !v)} icon={<ChevronDownIcon />}>Show reconnect command</MenuAction>
          )}
          {device && !device.online && reconnect && (
            <div className="px-2 pb-2"><CopyLine text={RECONNECT_COMMAND} /></div>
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
                  <dd className="min-w-0 break-all font-mono">{ws.target || "No folder chosen for this environment"}</dd>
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
          <DialogTitle className="text-base font-semibold">Add a device</DialogTitle>
          <AddComputer
            known={known}
            onCancel={() => setDialog(null)}
            onPaired={(c) => { ws.setDeviceId(c.id); requestRefresh(); setDialog(null) }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={dialog === "manage"} onOpenChange={(o) => setDialog(o ? "manage" : null)}>
        <DialogContent>
          <DialogTitle className="text-base font-semibold">Manage devices</DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground">
            Removing a device unpairs it. Its project files stay on that computer.
          </DialogDescription>
          {devices.length === 0 && <p className="text-sm text-muted-foreground">No devices yet.</p>}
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
