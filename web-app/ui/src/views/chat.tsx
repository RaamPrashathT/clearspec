import * as React from "react"
import { cn } from "cn"
import { PanelRightIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Composer, stripSkillNotes } from "@/components/app/composer"
import { EnvPicker } from "@/components/app/env-picker"
import { LogoMark } from "@/components/app/logo"
import { SetupGuide } from "@/components/app/setup-guide"
import { AgentModelPicker } from "@/components/app/model-picker"
import { StatusDot } from "@/components/app/run-header"
import { DocPane, EnvGitPane } from "@/components/app/preview-pane"
import { MeContext } from "@/components/app/run-header"
import { Split } from "@/components/app/split"
import { RunSkills, useSkillCommands } from "@/components/app/skills-panel"
import { Timeline } from "@/components/app/timeline"
import { RunBody } from "@/views/run"
import { useRun } from "@/hooks/use-run"
import { inConfigOrder, modelLabelOf, resolvePick, usable, type AgentPick } from "@/lib/agent-pick"
import { api, baseName, uploadAttachments } from "@/lib/api"
import { probeDevice, useProbe } from "@/lib/probe"
import { requestRefresh, useRefreshTick } from "@/lib/refresh"
import { useWorkspace, type Chat, type DeviceCaps } from "@/lib/workspace"
import type { Config, SessionSummary } from "@/lib/types"

/** Drafts are kept per signed-in user and per environment, so a draft for one place never shows in another. */
const draftKey = (login: string, envId: string | null) => `clearspec:draft:${login}:${envId ?? "none"}`
function readStorage(key: string): string {
  try { return key ? localStorage.getItem(key) ?? "" : "" } catch { return "" }
}
function writeStorage(key: string, value: string | null) {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch { /* private mode */ }
}

/**
 * A new chat: the clearspec mark in the middle and the composer at the bottom. The composer only appears once a message
 * can really be sent (a computer online, an agent ready on it, a folder chosen); until then the setup steps stand there.
 */
export function NewChatView({ config }: { config: Config }) {
  const ws = useWorkspace()
  const me = React.useContext(MeContext)
  const login = me?.login ?? ""
  const envKey = ws.envId ?? "none"
  const key = login ? draftKey(login, ws.envId) : ""

  // The draft belongs to the key it was typed under; switching environment reads the other one.
  const [draft, setDraft] = React.useState<{ k: string; text: string }>({ k: "", text: "" })
  const text = draft.k === key ? draft.text : readStorage(key)
  React.useEffect(() => {
    if (!key) return
    const t = setTimeout(() => writeStorage(key, text.trim() ? text : null), 300)
    return () => clearTimeout(t)
  }, [key, text])

  const env = ws.environments.find((e) => e.id === ws.envId) ?? null
  // The picker's choice is kept per environment; until the user picks, the environment's defaults apply.
  const [override, setOverride] = React.useState<{ k: string; pick: AgentPick } | null>(null)
  const base: AgentPick = { agentId: env?.agentId ?? "", model: env?.model ?? "", effort: env?.effort ?? "" }
  const pick = override && override.k === envKey ? override.pick : base

  const device = ws.devices?.find((d) => d.id === ws.deviceId) ?? null
  const deviceName = device?.name ?? "this device"
  const probe = useProbe(ws.deviceId)
  const checking = !ws.caps || probe.running
  const r = resolvePick(pick, ws.caps, config, deviceName, checking)

  const [sending, setSending] = React.useState(false)
  const [gitOpen, setGitOpen] = React.useState(false)
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ".") { e.preventDefault(); setGitOpen((o) => !o) }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])
  const [error, setError] = React.useState<{ text: string; chatId?: string } | null>(null)
  // Still waiting for the lists: show neither the composer nor the steps, so neither flashes up wrongly.
  const loading = ws.devices === null || !ws.envsLoaded || (ws.devices.length > 0 && !device) || Boolean(device?.online && !ws.caps)
  // A folder the computer reported missing blocks the chat the same way a missing agent or folder does: the setup steps show why.
  const ready = Boolean(!loading && device?.online && ws.caps?.agents.some(usable) && ws.target && !ws.targetMissing)

  const commands = useSkillCommands(ws.target ? ws.deviceId : undefined, ws.target)

  async function start(raw: string, files: File[]) {
    setSending(true)
    setError(null)
    let s: { id: string; chatId?: string }
    try {
      s = await api("/api/sessions", {
        agentId: r.agentId, projectDir: ws.target, connectorId: ws.deviceId, connectorName: deviceName,
        idea: raw, model: r.model, effort: r.effort,
        ...(ws.envId ? { envId: ws.envId } : {}),
        ...(files.length ? { attachments: files.length } : {}),
      })
    } catch (err) {
      // Nothing started: the text goes back in the box.
      setDraft({ k: key, text: stripSkillNotes(raw) })
      setError({ text: `Couldn't start the chat: ${(err as Error).message}. Attachments need to be added again.` })
      setSending(false)
      return
    }
    const chatId = s.chatId ?? s.id
    if (key) writeStorage(key, null)
    // The run holds its first message until its attachments arrive. A failed upload is shown, with a way into the chat.
    if (files.length) {
      try {
        await uploadAttachments(s.id, files)
      } catch (err) {
        setError({ text: `Couldn't attach files: ${(err as Error).message}. The chat started without them.`, chatId })
        setSending(false)
        ws.refreshChats()
        return
      }
    }
    ws.refreshChats()
    ws.openChat(chatId)
  }

  const main = (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[720px] flex-col gap-2 px-4 pb-4">
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {/* m-auto centres it, and still lets a short window scroll to the top. */}
        <div className="m-auto flex w-full max-w-md flex-col items-center gap-4 py-6">
          <div className="flex flex-col items-center gap-3">
            <LogoMark className="size-14" />
            <h1 className="text-2xl font-semibold tracking-tight">clearspec</h1>
          </div>
          {loading ? <Spinner className="size-5" /> : ready ? (
            <p className="flex max-w-full items-center gap-2 text-sm text-muted-foreground">
              <span className="size-2 shrink-0 rounded-full bg-ok" aria-hidden="true" />
              <span className="truncate" title={ws.target}>Ready on {deviceName} in {baseName(ws.target)}</span>
            </p>
          ) : (
            <>
              <SetupGuide folderExtra={ws.environments.length > 0 ? <EnvPicker defaults={r} /> : undefined} />
              {text.trim() && <p className="text-[13px] text-muted-foreground">Your draft is saved.</p>}
            </>
          )}
        </div>
      </div>
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span className="me-auto min-w-0 [overflow-wrap:anywhere]">{error.text}</span>
          {error.chatId && <Button variant="outline" onClick={() => ws.openChat(error.chatId!)}>Open chat</Button>}
        </div>
      )}
      {/* Hidden rather than removed, so attached files survive a computer dropping off for a moment. */}
      <div className={ready ? "grid grid-cols-[minmax(0,1fr)] gap-1.5" : "hidden"}>
        <Composer
          placeholder="Describe what to build or change"
          sendLabel="Send" onSend={start}
          value={text} onValueChange={(v) => setDraft({ k: key, text: v })}
          disabled={sending || !ready} commands={commands}
        />
        <div className="flex flex-wrap items-center gap-2">
          <EnvPicker defaults={r} />
          {r.note && <span className="min-w-0 text-xs text-muted-foreground">{r.note}</span>}
          <div className="ms-auto flex min-w-0">
            <AgentModelPicker
              agents={inConfigOrder(ws.caps, config)} value={r} fallbackName={r.agentName} onOpen={ws.refreshCaps}
              checking={checking && Boolean(device?.online)} problem={probe.error}
              onRecheck={() => void probeDevice(ws.deviceId)}
              onChange={(p) => setOverride({ k: envKey, pick: p })}
              envName={env?.name}
              onMakeDefault={env ? (p) => { ws.saveEnvironment({ id: env.id, name: env.name, ...p }).then(() => setOverride(null)).catch(() => {}) } : undefined}
            />
          </div>
        </div>
      </div>
    </div>
  )

  // The Git tab works before the first message, on the environment's folder on this computer. Closed until asked for;
  // the button or Ctrl/Cmd+. opens and closes it, like the chat's panel.
  const gitTarget = ws.envId && ws.deviceId && ws.target ? { envId: ws.envId, deviceId: ws.deviceId } : null
  return (
    <div className="flex h-full min-h-0 w-full">
      <Split
        storageKey="clearspec.split.chat" initial={62} showRight={gitOpen && Boolean(gitTarget)}
        left={
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            {gitTarget && !gitOpen && (
              <Button variant="ghost" size="sm" aria-label="Git" title="Git (Ctrl+.)" className="absolute end-3 top-2 z-10 gap-1.5" onClick={() => setGitOpen(true)}><PanelRightIcon />Git</Button>
            )}
            {main}
          </div>
        }
        right={gitOpen && gitTarget ? (
          <aside aria-label="Git" className="flex min-h-0 flex-1 flex-col">
            <EnvGitPane envId={gitTarget.envId} deviceId={gitTarget.deviceId} onClose={() => setGitOpen(false)} />
          </aside>
        ) : null}
      />
    </div>
  )
}

type Detail = { chat: Chat; runs: SessionSummary[] }

/** A run's earlier turn in the same chat: one quiet line that opens its read-only timeline. */
function EarlierRun({ run, label }: { run: SessionSummary; label: string }) {
  const [open, setOpen] = React.useState(false)
  // The socket opens only while the run is expanded.
  const { state } = useRun(open ? run.id : null)
  return (
    <div className="grid gap-2">
      <button
        type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)}
        className="h-8 justify-self-center rounded-md px-2 text-sm text-muted-foreground hover:text-foreground"
      >
        Earlier with {run.agentName} · {label} — {open ? "close" : "open"}
      </button>
      {open && (
        <div className="flex h-96 min-h-0 flex-col">
          <Timeline items={state.items} busy={false} working="" onStop={() => {}} onSetup={() => {}} />
        </div>
      )}
    </div>
  )
}

/** An existing chat: the latest run live, earlier runs above it, the agent and model picker under the composer. */
export function ChatView({ chatId, config }: { chatId: string; config: Config }) {
  const ws = useWorkspace()
  const [detail, setDetail] = React.useState<Detail | null>(null)
  const [loadError, setLoadError] = React.useState("")
  const [problem, setProblem] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  // Effort has no live command, so a chosen effort applies to the next run.
  const [effortPref, setEffortPref] = React.useState("")
  // The right panel: "auto" is open beside the chat on a wide screen and out of the way on a narrow one.
  const [panel, setPanel] = React.useState<"auto" | "open" | "closed">("auto")

  const load = React.useCallback(
    () => api<Detail>(`/api/chats/${encodeURIComponent(chatId)}`).then((d) => { setDetail(d); setLoadError("") }).catch((e: Error) => setLoadError(e.message)),
    [chatId],
  )
  React.useEffect(() => {
    setDetail(null)
    setLoadError("")
    setPanel("auto")
    load()
  }, [load])

  const chat = detail?.chat ?? null
  const runs = detail?.runs ?? []
  const latest = runs[runs.length - 1] ?? null
  const { state } = useRun(latest?.id ?? null)

  // The agent names the chat in its first turn. Fetch the chat again once the server has had a moment to take it.
  React.useEffect(() => {
    if (!state.title) return
    const t = setTimeout(() => { void load(); requestRefresh() }, 600)
    return () => clearTimeout(t)
  }, [state.title, load])

  // The picker lists the device the chat runs on. Only the selected device is cached in the workspace.
  const chatDevice = chat?.deviceId ?? ""
  const sameDevice = !chatDevice || chatDevice === ws.deviceId
  const [remote, setRemote] = React.useState<DeviceCaps | null>(null)
  const tick = useRefreshTick()
  React.useEffect(() => {
    if (!chatDevice || sameDevice) return
    api<DeviceCaps>(`/api/devices/${chatDevice}/capabilities`).then(setRemote).catch(() => {})
  }, [chatDevice, sameDevice, tick])
  const caps = sameDevice ? ws.caps : remote
  const probe = useProbe(chatDevice)
  const refreshCaps = () => {
    if (sameDevice) ws.refreshCaps()
    else if (ws.devices?.find((d) => d.id === chatDevice)?.online) void probeDevice(chatDevice, remote?.agents.length ? 300_000 : 15_000)
  }

  const device = ws.devices?.find((d) => d.id === chatDevice) ?? null
  const deviceName = device?.name ?? "Unknown computer"
  const status = !latest ? (chat?.status ?? "") : state.session ? (state.connected ? state.status : "reconnecting") : latest.state
  const ended = ["done", "stopped", "error", "interrupted"].includes(status)
  const canSwitchAgent = ["idle", "waiting", "done"].includes(status)
  const blocked = canSwitchAgent ? undefined : ended ? "This run has ended" : "Wait for the agent to finish"

  // Tab title says when it's your move, even from another tab.
  const busyNow = status === "running" || status === "starting"
  React.useEffect(() => {
    document.title = status === "waiting" ? "● Needs you · clearspec" : status === "idle" ? "● Your turn · clearspec" : busyNow ? "Working… · clearspec" : "clearspec"
    return () => { document.title = "clearspec" }
  }, [status, busyNow])

  // One polite announcement per status change, so a screen reader hears "Your turn" without every tool step.
  const [announce, setAnnounce] = React.useState("")
  const lastStatus = React.useRef(status)
  React.useEffect(() => {
    if (lastStatus.current === status) return
    lastStatus.current = status
    const said: Record<string, string> = { waiting: "The agent has a question.", idle: "Agent finished. Your turn.", done: "Run ended.", error: "Run ended with an error.", stopped: "Run stopped." }
    setAnnounce(said[status] ?? "")
  }, [status])

  const curAgent = latest?.agent ?? chat?.agentId ?? ""
  const curModel = state.models?.current || latest?.model || ""
  const pickValue: AgentPick = { agentId: curAgent, model: curModel, effort: effortPref }
  const env = ws.environments.find((e) => e.id === chat?.envId) ?? null

  // Continue the chat as a new run on the same device and folder, seeded with the transcript.
  async function startRun(p: AgentPick, text = "", files: File[] = []) {
    if (!chat || !latest) return false
    setBusy(true)
    setProblem("")
    try {
      const s = await api<{ id: string }>("/api/sessions", {
        chatId: chat.id, seedFromRunId: latest.id, agentId: p.agentId, model: p.model,
        ...(p.effort ? { effort: p.effort } : {}),
        connectorId: chat.deviceId, projectDir: chat.projectDir, idea: text,
        ...(files.length ? { attachments: files.length } : {}),
      })
      if (files.length) await uploadAttachments(s.id, files).catch((e: Error) => setProblem(`Couldn't attach files: ${e.message}`))
      setEffortPref(p.effort)
      ws.refreshChats()
      void load()
      return true
    } catch (e) {
      setProblem((e as Error).message)
      return false
    } finally {
      setBusy(false)
    }
  }

  function choose(p: AgentPick) {
    setProblem("")
    if (p.agentId === curAgent) {
      if (p.model === curModel) { setEffortPref(p.effort); return }
      if (!ended && latest) {
        // Same agent: the model changes from the next turn, and the timeline shows a marker.
        setEffortPref(p.effort)
        api(`/api/sessions/${latest.id}/model`, { value: p.model }).catch((e: Error) => setProblem(e.message))
        return
      }
      void startRun(p)
      return
    }
    if (!canSwitchAgent) return
    void startRun(p)
  }

  // The panel waits until a spec or mockup exists, opens itself once when one arrives, and Ctrl/Cmd+. toggles it.
  // These hooks sit above the early returns below so their order never changes between renders.
  const hasOutputs = Boolean(state.outputs?.spec || state.outputs?.mockups)
  React.useEffect(() => {
    if (hasOutputs) setPanel((p) => (p === "auto" ? "open" : p))
  }, [hasOutputs])
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === ".") {
        e.preventDefault()
        setPanel((p) => (p === "open" ? "closed" : "open"))
      }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  if (loadError) return <p role="alert" className="m-auto p-6 text-sm text-destructive">Couldn't open this chat: {loadError}</p>
  if (!chat) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>

  const live = !ended
  const skillsNode = latest && (
    <RunSkills runId={latest.id} connectorId={latest.connectorId ?? chat.deviceId} projectDir={latest.projectDir} slots={latest.slots} disabled={!live || busy} />
  )
  const panelOn = panel !== "closed" && Boolean(latest)
  const again: AgentPick = { agentId: latest?.agent ?? "", model: latest?.model ?? "", effort: effortPref }

  const conversation = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <header className="chat-head w-full shrink-0">
        <div className="mx-auto flex h-11 w-full max-w-3xl items-center gap-3 px-3">
          <h1 className="min-w-0 truncate text-sm font-semibold" title={chat.title}>{chat.title}</h1>
          {status && <StatusDot status={status} className="text-xs" />}
          {latest && (
            <>
              <ol aria-label="Run steps" className="hidden items-center gap-1.5 text-xs text-muted-foreground md:flex">
                {["Interview", "Spec", "Mockups"].map((name, i, all) => {
                  const current = state.phase - 2
                  return (
                    <React.Fragment key={name}>
                      <li aria-current={i === current ? "step" : undefined} className={cn(i === current && "font-medium text-foreground", i < current && "text-muted-foreground/80")}>
                        {i < current ? "✓ " : ""}{name}
                      </li>
                      {i < all.length - 1 && <span aria-hidden="true">·</span>}
                    </React.Fragment>
                  )
                })}
              </ol>
              <span className="text-xs text-muted-foreground md:hidden">Step {Math.min(Math.max(state.phase - 1, 1), 3)} of 3</span>
            </>
          )}
          <p role="status" className="sr-only">{announce}</p>
          {ws.devices && (chatDevice !== ws.deviceId || device?.online === false) && (
            <span className="min-w-0 shrink-[2] truncate text-xs text-muted-foreground" title={deviceName}>
              on {deviceName}{device?.online === false ? " · offline" : ""}
            </span>
          )}
          <span className="flex-1" />
          {latest && (
            <Button variant="ghost" size="sm" aria-label="Spec & skills" title="Spec & skills (Ctrl+.)" className={cn("gap-1.5", panelOn && "lg:hidden")} onClick={() => setPanel("open")}><PanelRightIcon />Spec &amp; skills</Button>
          )}
        </div>
      </header>

      <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col">
        {latest ? (
          <RunBody
            runId={latest.id}
            state={state}
            onSetup={() => ws.newChat()}
            carryOn={ended ? { busy, send: (text, files) => startRun(again, text, files), resume: () => void startRun(again) } : undefined}
            top={runs.slice(0, -1).map((r) => (
              <EarlierRun key={r.id} run={r} label={modelLabelOf(caps, r.agent, r.model)} />
            ))}
            above={status === "interrupted" ? <p className="text-sm text-muted-foreground">This run stopped when the helper restarted.</p> : status === "stopped" && state.detail ? <p className="text-sm text-muted-foreground">{state.detail}</p> : undefined}
            under={
              <div className="composer-under flex flex-wrap items-center gap-2">
                {problem && <span role="alert" className="min-w-0 text-xs text-destructive [overflow-wrap:anywhere]">{problem}</span>}
                <span className="composer-gap flex-1" />
                <AgentModelPicker
                  agents={inConfigOrder(caps, config)} value={pickValue} onChange={choose} blocked={blocked}
                  fallbackName={latest.agentName} onOpen={refreshCaps} disabled={busy}
                  checking={(!caps || probe.running) && device?.online !== false} problem={probe.error}
                  offline={device?.online === false ? deviceName : undefined} onRecheck={() => void probeDevice(chatDevice || ws.deviceId)}
                  envName={env?.name}
                  onMakeDefault={env ? (p) => { ws.saveEnvironment({ id: env.id, name: env.name, ...p }).catch(() => {}) } : undefined}
                />
              </div>
            }
          />
        ) : (
          <p className="m-auto text-sm text-muted-foreground">This chat has no runs yet.</p>
        )}
      </div>
    </div>
  )

  return (
    <div className="flex h-full min-h-0 w-full">
      <Split
        storageKey="clearspec.split.chat" initial={62} showRight={panel === "open"}
        left={conversation}
        right={panelOn && latest ? (
          <aside aria-label="Artifacts and skills" className="flex min-h-0 flex-1 flex-col">
            <DocPane key={latest.id} runId={latest.id} outputs={state.outputs} skills={skillsNode} busy={state.status === "starting" || state.status === "running"} onClose={() => setPanel("closed")} />
          </aside>
        ) : null}
      />
    </div>
  )
}
