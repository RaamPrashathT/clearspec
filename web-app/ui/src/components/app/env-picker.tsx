import * as React from "react"
import { CheckIcon, ChevronDownIcon, FolderIcon } from "lucide-react"
import { Popover } from "@base-ui/react/popover"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/lib/workspace"
import type { AgentPick } from "@/lib/agent-pick"

/**
 * The environment a new chat starts in, under the composer. The menu shows the folder this device resolves to.
 * A new environment takes the agent and model shown in the picker next to it as its defaults.
 */
export function EnvPicker({ defaults }: { defaults: AgentPick }) {
  const ws = useWorkspace()
  const [open, setOpen] = React.useState(false)
  const [naming, setNaming] = React.useState(false)
  const [name, setName] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const env = ws.environments.find((e) => e.id === ws.envId) ?? null
  const deviceName = ws.devices?.find((d) => d.id === ws.deviceId)?.name ?? "this device"

  const create = async () => {
    const n = name.trim()
    if (!n) return
    setBusy(true)
    setError("")
    try {
      const e = await ws.saveEnvironment({ name: n, agentId: defaults.agentId, model: defaults.model, effort: defaults.effort })
      ws.setEnvId(e.id)
      setName("")
      setNaming(false)
      setOpen(false)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setNaming(false); setError("") } }}>
      <Popover.Trigger render={<Button type="button" variant="ghost" size="sm" className="max-w-60 text-foreground" />} aria-label="Environment">
        <FolderIcon /> <span className="truncate">{env?.name ?? "No environment"}</span> <ChevronDownIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={4} className="isolate z-50">
          <Popover.Popup className="grid w-72 gap-1 rounded-lg border bg-popover p-1 text-popover-foreground shadow-float-lg outline-none">
            <div className="grid gap-px" role="listbox" aria-label="Environments">
              <button
                type="button" role="option" aria-selected={!env}
                onClick={() => { ws.setEnvId(null); setOpen(false) }}
                className="flex h-8 items-center justify-between gap-2 rounded-md px-2 text-start text-sm hover:bg-muted"
              >
                No environment {!env && <CheckIcon className="size-4" />}
              </button>
              {ws.environments.map((e) => (
                <button
                  key={e.id} type="button" role="option" aria-selected={e.id === ws.envId}
                  onClick={() => { ws.setEnvId(e.id); setOpen(false) }}
                  className="flex h-8 items-center justify-between gap-2 rounded-md px-2 text-start text-sm hover:bg-muted"
                >
                  <span className="truncate">{e.name}</span>{e.id === ws.envId && <CheckIcon className="size-4 shrink-0" />}
                </button>
              ))}
            </div>
            <div className="my-1 h-px bg-border" aria-hidden="true" />
            <div className="grid gap-1 px-2 py-1">
              <span className="text-xs text-muted-foreground">Folder on {deviceName}</span>
              {ws.targetMissing
                ? <span className="text-xs text-destructive">Folder not found on this computer</span>
                : <span className="font-mono text-xs [overflow-wrap:anywhere]">{ws.target || "Not set"}</span>}
            </div>
            <button
              type="button" className="flex h-8 items-center rounded-md px-2 text-start text-sm hover:bg-muted"
              onClick={() => { setOpen(false); ws.chooseFolder() }}
            >
              Choose folder
            </button>
            {!naming ? (
              <button type="button" className="flex h-8 items-center rounded-md px-2 text-start text-sm hover:bg-muted" onClick={() => setNaming(true)}>
                New environment…
              </button>
            ) : (
              <form
                className="grid gap-2 px-2 pt-1 pb-2"
                onSubmit={(e) => { e.preventDefault(); create() }}
              >
                <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Environment name" aria-label="Environment name" className="h-8" />
                {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="ghost" onClick={() => setNaming(false)} disabled={busy}>Cancel</Button>
                  <Button type="submit" disabled={busy || !name.trim()}>Create</Button>
                </div>
              </form>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
