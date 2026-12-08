import * as React from "react"
import { cn } from "cn"
import { CircleCheckIcon, CircleDashedIcon, CircleDotIcon, FolderOpenIcon, PlusIcon, RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { AddComputer } from "@/views/setup"
import { usable } from "@/lib/agent-pick"
import { probeDevice, useProbe } from "@/lib/probe"
import { requestRefresh } from "@/lib/refresh"
import { useWorkspace } from "@/lib/workspace"
import type { AgentInfo } from "@/lib/types"

/** The agents worth suggesting when a computer has none ready. */
const SUGGESTED = ["claude", "codex", "copilot", "cursor"]

type StepState = "done" | "now" | "later"

function Step({ state, title, detail, children }: { state: StepState; title: string; detail?: React.ReactNode; children?: React.ReactNode }) {
  const Icon = state === "done" ? CircleCheckIcon : state === "now" ? CircleDotIcon : CircleDashedIcon
  return (
    <li aria-current={state === "now" ? "step" : undefined} className="flex gap-3 border-t px-4 py-3 first:border-t-0">
      <Icon className={cn("mt-0.5 size-4 shrink-0", state === "done" ? "text-ok" : state === "now" ? "text-primary" : "text-muted-foreground/64")} aria-hidden="true" />
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] gap-1">
        <p className={cn("text-sm font-medium", state === "later" && "text-muted-foreground")}>
          {title}
          {state === "done" && <span className="sr-only"> (done)</span>}
        </p>
        {detail && <div className="text-[13px] text-muted-foreground [overflow-wrap:anywhere]">{detail}</div>}
        {state === "now" && children && <div className="mt-1 grid min-w-0 grid-cols-[minmax(0,1fr)] gap-2">{children}</div>}
      </div>
    </li>
  )
}

/** A hint from the helper, with its `commands` set as code. */
function Hint({ text }: { text: string }) {
  return <>{text.split("`").map((part, i) => (i % 2 ? <code key={i} className="rounded-sm bg-muted px-1 font-mono text-xs text-foreground">{part}</code> : part))}</>
}

/** Which agents the computer has, and what each one still needs. */
function AgentHelp({ agents }: { agents: AgentInfo[] }) {
  const installed = agents.filter((a) => a.installed && a.id !== "custom")
  const list = installed.length ? installed : agents.filter((a) => SUGGESTED.includes(a.id))
  return (
    <ul className="grid gap-1 text-[13px]">
      {list.map((a) => (
        <li key={a.id}>
          <span className="font-medium">{a.name}</span>
          <span className="text-muted-foreground">: {a.installed ? <Hint text={a.loginHint} /> : "not installed"}</span>
        </li>
      ))}
    </ul>
  )
}

/**
 * What stands between a new user and their first message: a computer, an agent on it that can run, and a folder to work
 * in. Only the first unfinished step shows its actions. `folderExtra` sits beside "Choose folder".
 */
export function SetupGuide({ folderExtra }: { folderExtra?: React.ReactNode }) {
  const ws = useWorkspace()
  const probe = useProbe(ws.deviceId)
  const [adding, setAdding] = React.useState(false)

  const devices = ws.devices ?? []
  const device = devices.find((d) => d.id === ws.deviceId)
  const known = React.useMemo(() => new Set((ws.devices ?? []).map((d) => d.id)), [ws.devices])
  const others = devices.filter((d) => d.online && d.id !== ws.deviceId)

  const connected = Boolean(device?.online)
  const agents = (ws.caps?.agents ?? []).filter(usable)
  const hasAgent = connected && agents.length > 0
  const hasFolder = connected && Boolean(ws.target) && !ws.targetMissing
  const agentStep: StepState = !connected ? "later" : hasAgent ? "done" : "now"
  const folderStep: StepState = hasFolder ? "done" : hasAgent ? "now" : "later"

  // To say what each agent still needs, ask the computer (at most once in five minutes).
  const needHelp = connected && !hasAgent
  React.useEffect(() => {
    if (needHelp) void probeDevice(ws.deviceId, 300_000)
  }, [needHelp, ws.deviceId])

  const names = agents.length > 2 ? `${agents[0].name}, ${agents[1].name} and ${agents.length - 2} more` : agents.map((a) => a.name).join(" and ")

  const addButton = (primary: boolean) => adding
    ? <AddComputer bare known={known} onCancel={() => setAdding(false)} onAdded={(c) => { setAdding(false); ws.setDeviceId(c.id); requestRefresh() }} />
    : <div><Button type="button" variant={primary ? "default" : "outline"} size="sm" onClick={() => setAdding(true)}><PlusIcon /> {primary ? "Add a computer" : "Add another computer"}</Button></div>

  return (
    <section aria-label="Set up before your first chat" className="grid w-full grid-cols-[minmax(0,1fr)] gap-2">
      <h2 className="text-center text-sm text-muted-foreground">Finish these to start a chat</h2>
      <ol className="min-w-0 rounded-2xl border border-input">
        <Step
          state={connected ? "done" : "now"}
          title={connected ? "Computer connected" : device ? `Bring ${device.name} online` : "Connect a computer"}
          detail={connected ? device!.name
            : ws.devicesStale ? "Can't reach clearspec right now. Trying again."
            : device ? <Hint text="It reconnects by itself when the computer is on and you're logged in. If it doesn't, run `clearspec status` on it." />
            : "Your agent runs on your own computer. Your sign-ins stay there."}
        >
          {device ? (
            <>
              {others.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {others.map((d) => <Button key={d.id} type="button" variant="outline" size="sm" onClick={() => ws.setDeviceId(d.id)}>Use {d.name}</Button>)}
                </div>
              )}
              {addButton(false)}
            </>
          ) : addButton(true)}
        </Step>

        <Step
          state={agentStep}
          title={hasAgent ? "Agent ready" : "Get a coding agent ready"}
          detail={hasAgent ? names
            : !connected ? "Claude Code, Codex, GitHub Copilot CLI, Cursor or another."
            : probe.running ? <span className="inline-flex items-center gap-2"><Spinner className="size-3.5" /> Checking {device!.name}. This can take a moment.</span>
            : `No agent on ${device!.name} is ready. Install one and sign in, then check again.`}
        >
          {!probe.running && (
            <>
              {probe.agents && <AgentHelp agents={probe.agents} />}
              {probe.error && <p role="alert" className="text-[13px] text-destructive [overflow-wrap:anywhere]">{probe.error}</p>}
              <div><Button type="button" size="sm" onClick={() => void probeDevice(ws.deviceId)}><RefreshCwIcon /> Check again</Button></div>
            </>
          )}
        </Step>

        <Step
          state={folderStep}
          title={hasFolder ? "Project folder chosen" : "Choose a project folder"}
          detail={hasFolder ? <span className="font-mono text-xs">{ws.target}</span>
            : ws.targetMissing ? "Folder not found on this computer"
            : "The spec and mockups are written into it."}
        >
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" onClick={ws.chooseFolder}><FolderOpenIcon /> Choose folder</Button>
            {folderExtra}
          </div>
          {ws.folderError && <p role="alert" className="text-[13px] text-destructive">{ws.folderError}</p>}
        </Step>
      </ol>
    </section>
  )
}
