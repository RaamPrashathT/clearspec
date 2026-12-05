import * as React from "react"
import { XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Composer, stripSkillNotes } from "@/components/app/composer"
import { EnvPicker } from "@/components/app/env-picker"
import { AgentModelPicker, modelLabelOf, resolvePick, type AgentPick } from "@/components/app/model-picker"
import { DocPane } from "@/components/app/preview-pane"
import { MeContext, StatusDot } from "@/components/app/run-header"
import { RunSkills, useSkillCommands } from "@/components/app/skills-panel"
import { Timeline } from "@/components/app/timeline"
import { RunBody } from "@/views/run"
import { useRun } from "@/hooks/use-run"
import { api, uploadAttachments } from "@/lib/api"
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

/** A new chat: an empty column with the composer at the bottom. Renders at once; the capability probe never blocks it. */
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
  const r = resolvePick(pick, ws.caps, config, deviceName)

  const [sending, setSending] = React.useState(false)
  const [error, setError] = React.useState<{ text: string; chatId?: string } | null>(null)
  const needsFolder = Boolean(ws.deviceId) && !ws.target
  const blockReason = !ws.deviceId
    ? "Add a computer to start a chat."
    : device?.online === false
      ? `${deviceName} is offline. Your draft is kept; Send works when it reconnects.`
      : !r.ready ? (r.note || "No agent is ready on this device.") : ""
  const blocked = Boolean(blockReason) || needsFolder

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

  return (
    <div className="mx-auto flex h-full min-h-0 w-full max-w-[720px] flex-col justify-end gap-2 px-4 pb-4">
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span className="me-auto min-w-0 [overflow-wrap:anywhere]">{error.text}</span>
          {error.chatId && <Button variant="outline" onClick={() => ws.openChat(error.chatId!)}>Open chat</Button>}
        </div>
      )}
      {ws.deviceId && needsFolder && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="me-auto">Choose a folder for this device.</span>
          <Button variant="outline" onClick={() => ws.chooseFolder()}>Choose folder</Button>
        </div>
      )}
      {blockReason && <p className="text-sm text-muted-foreground">{blockReason}</p>}
      <Composer
        placeholder="Describe what to build or change. Enter to send, Shift+Enter for a new line."
        sendLabel="Send" onSend={start} rows={3}
        value={text} onValueChange={(v) => setDraft({ k: key, text: v })}
        disabled={sending || blocked} commands={commands}
      />
      <div className="flex flex-wrap items-center gap-2">
        <EnvPicker defaults={r} />
        <span className="me-auto min-w-0 text-xs text-muted-foreground">{r.note}</span>
        <AgentModelPicker
          agents={ws.caps?.agents ?? []} value={r} checking={!ws.caps} onOpen={ws.refreshCaps}
          onChange={(p) => setOverride({ k: envKey, pick: p })}
          envName={env?.name}
          onMakeDefault={env ? (p) => { ws.saveEnvironment({ id: env.id, name: env.name, ...p }).then(() => setOverride(null)).catch(() => {}) } : undefined}
        />
      </div>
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
export function ChatView({ chatId, config: _config }: { chatId: string; config: Config }) {
  const ws = useWorkspace()
  const [detail, setDetail] = React.useState<Detail | null>(null)
  const [loadError, setLoadError] = React.useState("")
  const [problem, setProblem] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  // Effort has no live command, so a chosen effort applies to the next run.
  const [effortPref, setEffortPref] = React.useState("")
  const [view, setView] = React.useState<"closed" | "skills">("closed")
  const [dismissed, setDismissed] = React.useState(false)
  const skillsBtn = React.useRef<HTMLButtonElement>(null)

  const load = React.useCallback(
    () => api<Detail>(`/api/chats/${encodeURIComponent(chatId)}`).then((d) => { setDetail(d); setLoadError("") }).catch((e: Error) => setLoadError(e.message)),
    [chatId],
  )
  React.useEffect(() => {
    setDetail(null)
    setLoadError("")
    setView("closed")
    setDismissed(false)
    load()
  }, [load])

  const chat = detail?.chat ?? null
  const runs = detail?.runs ?? []
  const latest = runs[runs.length - 1] ?? null
  const { state } = useRun(latest?.id ?? null)

  // The picker lists the device the chat runs on. Only the selected device is cached in the workspace.
  const chatDevice = chat?.deviceId ?? ""
  const sameDevice = !chatDevice || chatDevice === ws.deviceId
  const [remote, setRemote] = React.useState<DeviceCaps | null>(null)
  React.useEffect(() => {
    if (!chatDevice || sameDevice) return
    api<DeviceCaps>(`/api/devices/${chatDevice}/capabilities`).then(setRemote).catch(() => {})
  }, [chatDevice, sameDevice])
  const caps = sameDevice ? ws.caps : remote
  const refreshCaps = () => {
    if (sameDevice) ws.refreshCaps()
    else if (chatDevice) api<DeviceCaps>(`/api/devices/${chatDevice}/capabilities`).then(setRemote).catch(() => {})
  }

  const device = ws.devices?.find((d) => d.id === chatDevice) ?? null
  const deviceName = device?.name ?? "Unknown computer"
  const status = !latest ? (chat?.status ?? "") : state.session ? (state.connected ? state.status : "reconnecting") : latest.state
  const ended = ["done", "stopped", "error", "interrupted"].includes(status)
  const canSwitchAgent = ["idle", "waiting", "done"].includes(status)
  const blocked = canSwitchAgent ? undefined : ended ? "This run has ended" : "Wait for the agent to finish"

  const curAgent = latest?.agent ?? chat?.agentId ?? ""
  const curModel = state.models?.current || latest?.model || ""
  const pickValue: AgentPick = { agentId: curAgent, model: curModel, effort: effortPref }
  const env = ws.environments.find((e) => e.id === chat?.envId) ?? null

  // Continue the chat as a new run on the same device and folder, seeded with the transcript.
  async function startRun(p: AgentPick) {
    if (!chat || !latest) return
    setBusy(true)
    setProblem("")
    try {
      await api("/api/sessions", {
        chatId: chat.id, seedFromRunId: latest.id, agentId: p.agentId, model: p.model,
        ...(p.effort ? { effort: p.effort } : {}),
        connectorId: chat.deviceId, projectDir: chat.projectDir, idea: "",
      })
      setEffortPref(p.effort)
      ws.refreshChats()
      load()
    } catch (e) {
      setProblem((e as Error).message)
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

  const o = state.outputs
  const showDocs = Boolean(o && (o.spec || o.mockups))
  const panelOpen = view === "skills" || (showDocs && !dismissed)
  const openSkills = () => { setView("skills"); setDismissed(false) }
  const closePanel = () => {
    setView("closed")
    setDismissed(true)
    requestAnimationFrame(() => skillsBtn.current?.focus())
  }

  if (loadError) return <p role="alert" className="m-auto p-6 text-sm text-destructive">Couldn't open this chat: {loadError}</p>
  if (!chat) return <div className="flex h-full items-center justify-center"><Spinner className="size-5" /></div>

  const live = !ended
  const skillsNode = latest && (
    <RunSkills runId={latest.id} connectorId={latest.connectorId ?? chat.deviceId} projectDir={latest.projectDir} slots={latest.slots} disabled={!live || busy} />
  )
  const panelBody = view === "skills" || !showDocs || !o || !latest
    ? (
      <div className="min-h-0 flex-1 overflow-y-auto p-4">
        <h2 className="mb-3 text-sm font-semibold">Skills for this run</h2>
        {skillsNode}
      </div>
    )
    : <DocPane runId={latest.id} outputs={o} skills={skillsNode} />

  return (
    <div className="flex h-full min-h-0 w-full">
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="mx-auto flex min-h-10 w-full max-w-[720px] shrink-0 flex-wrap items-center gap-3 px-4 py-2">
          <h1 className="min-w-0 truncate text-sm font-semibold" title={chat.title}>{chat.title}</h1>
          <span className="truncate text-xs text-muted-foreground" title={deviceName}>
            {deviceName}{device?.online === false ? " · offline" : ""}
          </span>
          <StatusDot status={status} className="text-xs" />
          <span className="flex-1" />
          <Button ref={skillsBtn} variant="outline" aria-expanded={panelOpen} onClick={openSkills}>Skills</Button>
        </header>

        <div className="mx-auto flex min-h-0 w-full max-w-[720px] flex-1 flex-col">
          {latest ? (
            <RunBody
              runId={latest.id}
              state={state}
              onSetup={() => ws.newChat()}
              locked={status === "interrupted"}
              top={runs.slice(0, -1).map((r) => (
                <EarlierRun key={r.id} run={r} label={modelLabelOf(caps, r.agent, r.model)} />
              ))}
              above={status === "interrupted" ? (
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="me-auto text-muted-foreground">This run stopped when the helper restarted.</span>
                  <Button variant="outline" onClick={() => { if (latest) void startRun({ agentId: latest.agent, model: latest.model, effort: effortPref }) }} disabled={busy}>
                    Continue
                  </Button>
                </div>
              ) : undefined}
              under={
                <div className="flex flex-wrap items-center gap-2">
                  {problem && <span role="alert" className="me-auto min-w-0 text-xs text-destructive">Couldn't switch: {problem}</span>}
                  <span className="flex-1" />
                  <AgentModelPicker
                    agents={caps?.agents ?? []} value={pickValue} onChange={choose} blocked={blocked}
                    onOpen={refreshCaps} checking={!caps} disabled={busy}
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

      {panelOpen && (
        <aside aria-label="Artifacts and skills" className="fixed inset-0 z-40 flex min-h-0 flex-col bg-background md:static md:z-auto md:w-[360px] md:shrink-0 md:border-s">
          <div className="flex h-10 shrink-0 items-center justify-end px-2">
            <Button variant="ghost" size="icon" aria-label="Close panel" title="Close panel" onClick={closePanel}><XIcon /></Button>
          </div>
          <div className="flex min-h-0 flex-1 flex-col">{panelBody}</div>
        </aside>
      )}
    </div>
  )
}
