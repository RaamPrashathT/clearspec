import * as React from "react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Composer, addSkillNotes } from "@/components/app/composer"
import { DocPane } from "@/components/app/preview-pane"
import { Split } from "@/components/app/split"
import { ApprovalDock, QuestionDock, StopButton } from "@/components/app/question-dock"
import { MeContext, PageHeader } from "@/components/app/run-header"
import { Timeline } from "@/components/app/timeline"
import { RunSkills, SkillsPanel, SkillsSidebar, useSkillCommands } from "@/components/app/skills-panel"
import { pendingItem, useRun, type RunState } from "@/hooks/use-run"
import { api, baseName, loadForm, resetText, saveForm, uploadAttachments } from "@/lib/api"
import type { Config, ModelOption, Pending, ProbeInfo, Slots } from "@/lib/types"

const EXAMPLES = [
  { label: "Roommate bill splitter", idea: "An app for roommates to split shared bills and see who owes whom" },
  { label: "Webhook relay with retries", idea: "A webhook relay API: customers register endpoints and we deliver signed events with retries" },
  { label: "Safe git branch cleanup", idea: "A CLI that cleans up merged git branches safely" },
]

/** Drafts are kept per signed-in user, so a different GitHub login never sees them. Files are not kept, only a flag. */
const draftKey = (login: string) => `clearspec:draft:${login}`
const draftFilesKey = (login: string) => `clearspec:draft-files:${login}`
function readStorage(key: string): string {
  try { return localStorage.getItem(key) ?? "" } catch { return "" }
}
function writeStorage(key: string, value: string | null) {
  try { if (value) localStorage.setItem(key, value); else localStorage.removeItem(key) } catch { /* private mode */ }
}

/** Before a run exists: type the idea, pick model / effort / limit. The live probe lists this agent's real models. */
export function DraftView({ config, pending, onStarted, onHome }: { config: Config; pending: Pending; onStarted: (id: string) => void; onHome: () => void }) {
  const me = React.useContext(MeContext)
  const login = me?.login ?? ""
  const isClaudeSdk = pending.agentId === "claude"
  const who = config.agents.find((a) => a.id === pending.agentId)?.name ?? "Agent"
  const key = pending.agentId
  const [info, setInfo] = React.useState<ProbeInfo | null>(null)
  const [model, setModel] = React.useState("")
  const [effort, setEffort] = React.useState<string>(loadForm().effort ?? "")
  const [budget, setBudget] = React.useState<string>(loadForm().budget ?? "")
  // The idea is restored from the last draft; the flag says files were attached before a reload (shown once).
  const [idea, setIdea] = React.useState(() => (login ? readStorage(draftKey(login)) : ""))
  const [lostFiles, setLostFiles] = React.useState(() => (login ? readStorage(draftFilesKey(login)) === "1" : false))
  const [error, setError] = React.useState("")
  const [starting, setStarting] = React.useState(false)

  React.useEffect(() => {
    if (!login) return
    const t = setTimeout(() => writeStorage(draftKey(login), idea.trim() ? idea : null), 300)
    return () => clearTimeout(t)
  }, [idea, login])
  const onFilesChange = React.useCallback((n: number) => {
    if (login) writeStorage(draftFilesKey(login), n ? "1" : null)
  }, [login])
  // The skills for each step, remembered per project folder.
  const [slots, setSlotsState] = React.useState<Slots | null>(() => loadForm().slots?.[pending.projectDir] ?? null)
  const commands = useSkillCommands(pending.connectorId, pending.projectDir, pending.connectorName)
  const setSlots = (s: Slots) => {
    setSlotsState(s)
    saveForm({ slots: { ...(loadForm().slots ?? {}), [pending.projectDir]: s } })
  }

  React.useEffect(() => {
    let off = false
    api<ProbeInfo>("/api/agent-info", pending).catch((e) => ({ error: e.message, models: [], limits: [] } as ProbeInfo)).then((r) => {
      if (off) return
      let models: ModelOption[] = r.models ?? []
      if (!models.length && isClaudeSdk) models = config.claudeModels.filter((m) => m.value).map((m) => ({ ...m, efforts: null }))
      const savedModel = loadForm().models?.[key]
      const pick = [savedModel, isClaudeSdk ? "opus" : null, r.currentModel, models[0]?.value].find((v) => v && models.some((m) => m.value === v)) ?? ""
      setInfo({ ...r, models })
      setModel(pick)
    })
    return () => { off = true }
  }, [pending, isClaudeSdk, key, config])

  const efforts = info?.models.find((m) => m.value === model)?.efforts ?? info?.efforts ?? null

  async function start(text: string, files: File[] = []) {
    setStarting(true)
    setError("")
    const e = efforts?.includes(effort) ? effort : ""
    saveForm({ models: { ...(loadForm().models ?? {}), ...(model ? { [key]: model } : {}) }, effort: e, budget })
    try {
      const s = await api<{ id: string }>("/api/sessions", { ...pending, idea: text, model, effort: e, budgetUsd: Number(budget) || undefined, ...(slots ? { slots } : {}), ...(files.length ? { attachments: files.length } : {}) })
      if (login) { writeStorage(draftKey(login), null); writeStorage(draftFilesKey(login), null) }
      setLostFiles(false)
      // The run holds its kickoff briefly for these; a failed upload shouldn't lose the run.
      if (files.length) await uploadAttachments(s.id, files).catch(() => {})
      onStarted(s.id)
    } catch (err: any) {
      setIdea(text)
      setError(err.message)
      setStarting(false)
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader onHome={onHome} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:flex-row lg:overflow-hidden">
      <main className="min-w-0 shrink-0 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
        <div className="mx-auto grid w-full max-w-2xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-12 pb-8 lg:pt-[16vh]">
          <h1 className="text-xl font-semibold tracking-tight">What do you want to spec?</h1>
          <div className="grid gap-2">
            {error && <p role="alert" className="text-destructive">{error}</p>}
            {lostFiles && <p className="text-xs text-muted-foreground">Re-attach your files. Attachments aren't saved with the draft.</p>}
            <Composer
              placeholder="Describe the product or feature. A sentence is enough; the interview fills in the rest."
              sendLabel="Start" onSend={start} disabled={starting} rows={5}
              value={idea} onValueChange={setIdea} onFilesChange={onFilesChange}
              models={info?.models ?? null} modelsLoading={!info} model={model} onModelChange={setModel}
              efforts={efforts} effort={efforts?.includes(effort) ? effort : ""} onEffortChange={setEffort}
              budget={budget} onBudgetChange={setBudget} commands={commands}
            />
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
              <span className="me-auto [overflow-wrap:anywhere]" title={pending.projectDir}>
                {who} on {pending.connectorName} · {baseName(pending.projectDir)}{info?.account?.plan ? ` · ${info.account.plan} plan` : ""}
              </span>
              {info?.limits.map((l) => (
                <span key={l.label} title={`${l.label} plan usage, ${resetText(l.resetsAt)}`} className={l.percent >= 80 ? "text-warn" : undefined}>
                  {l.label} <span className="font-mono">{l.percent}%</span>
                </span>
              ))}
            </p>
            {info?.error && <p className="text-xs text-muted-foreground">Couldn't read agent info: {info.error.split("\n")[0]}</p>}
            {info?.note && <p className="text-xs text-muted-foreground">{info.note}</p>}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="me-1 text-xs font-medium text-muted-foreground">Try</span>
            {EXAMPLES.map((t) => (
              <Button key={t.label} variant="outline" size="sm" className="font-normal" title={t.idea} onClick={() => setIdea(t.idea)}>{t.label}</Button>
            ))}
          </div>
        </div>
      </main>
      <SkillsSidebar>
        <SkillsPanel connectorId={pending.connectorId} projectDir={pending.projectDir} slots={slots} onSlotsChange={setSlots} disabled={starting} />
      </SkillsSidebar>
      </div>
    </div>
  )
}

/** Busy: the agent is working and nothing is waiting on the developer. */
export function isBusy(state: RunState) {
  return ["running", "starting"].includes(state.status) && !pendingItem(state.items)
}

/**
 * One run's conversation: timeline, the question and approval docks, and the composer. The legacy run page and the chat
 * view both render it; the page header and right panel belong to the caller.
 */
export function RunBody({ runId, state, legacy = false, under, above, top, docsOnly = false, carryOn, onSetup }: {
  runId: string
  state: RunState
  /** The legacy page: the model menu sits in the composer, and switching sends the model command. */
  legacy?: boolean
  /** Chat: the agent and model picker row, under the composer. */
  under?: React.ReactNode
  /** Chat: a notice above the composer (e.g. the run was interrupted). */
  above?: React.ReactNode
  /** Chat: text above the timeline, such as the earlier runs. */
  top?: React.ReactNode
  /** Narrow screens: the documents are showing, so the interview docks are not active. */
  docsOnly?: boolean
  /** The run is over: sending or continuing starts its successor. `send` answers false when that didn't work. */
  carryOn?: { busy: boolean; send: (text: string, files: File[]) => Promise<boolean>; resume: () => void }
  onSetup: () => void
}) {
  // A run that is over has nothing left to answer.
  const pending = carryOn ? null : pendingItem(state.items)
  const busy = !carryOn && isBusy(state)
  // Stop and Continue only make sense while the run is alive.
  const live = !["done", "stopped", "error", "interrupted"].includes(state.status)
  const u = state.usage
  // Cost stays out of the way until the run is close to its limit.
  const nearLimit = Boolean(u?.budgetUsd && u.costUsd >= 0.8 * u.budgetUsd)

  // A click that the server refuses (runner offline, run already ended...) must say so, not do nothing.
  const [problem, setProblem] = React.useState("")
  const call = (path: string, body: unknown) => { setProblem(""); return api(path, body).catch((e: Error) => setProblem(e.message)) }
  const stop = () => call(`/api/sessions/${runId}/stop`, {})
  // The square in the footers: ends the agent's turn and gives it back to you; the run stays open.
  const interrupt = () => call(`/api/sessions/${runId}/interrupt`, {})
  // Attachments are uploaded first; the message then names where they landed so the agent can read them.
  const latest = React.useRef(state)
  latest.current = state
  const send = async (text: string, files: File[] = []) => {
    let message = text
    if (files.length) {
      setProblem("")
      const before = latest.current.attached.n
      try {
        const up = await uploadAttachments(runId, files)
        // The runner reports the saved paths in an `attachments` event; give it a few seconds.
        for (let i = 0; i < 30 && latest.current.attached.n === before; i++) await new Promise((r) => setTimeout(r, 250))
        const slug = latest.current.session?.slug
        const paths = latest.current.attached.n > before
          ? latest.current.attached.files
          : up.files.map((f) => `.scratch/${slug ?? "<slug>"}/attachments/${f.name}`)
        message = `${text}\n\nAttached: ${paths.join(", ")}`
      } catch (e: any) {
        setProblem(`Couldn't attach files: ${e.message}`)
        return
      }
    }
    call(`/api/sessions/${runId}/message`, { text: message })
  }
  const switchModel = (value: string) => { call(`/api/sessions/${runId}/model`, { value }) }

  const computerName = state.session?.where?.replace(/^Your computer: /, "")
  const commands = useSkillCommands(state.session?.connectorId, state.session?.projectDir ?? "", computerName)
  // Restore and Edit: the runner puts the files and the chat back to before that message. An edit is sent from there.
  const rewind = live && state.connected ? {
    restore: (eid: string) => call(`/api/sessions/${runId}/rewind`, { id: eid }),
    edit: (eid: string, text: string) => call(`/api/sessions/${runId}/rewind`, { id: eid, text: addSkillNotes(text, commands) }),
  } : undefined

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      <Timeline
        items={state.items} busy={busy} rewind={rewind} top={top}
        working={state.status === "starting" ? "Starting the agent…" : state.working}
        onStop={stop} onSetup={onSetup}
      />
      <div className={cn("mx-auto grid w-full max-w-3xl shrink-0 grid-cols-[minmax(0,1fr)] gap-1.5 px-3 pb-3", under && "composer-inside")}>
        {problem && <p role="alert" className="text-destructive">Couldn't send that: {problem}</p>}
        {!pending && above}
        <div className="flex flex-wrap items-center gap-2 empty:hidden">
          {nearLimit && u && <span className="font-mono text-xs text-warn">${u.costUsd.toFixed(2)} of ${u.budgetUsd!.toFixed(2)}</span>}
          {pending?.kind === "approval" && <span className="ms-auto"><StopButton onStop={interrupt} /></span>}
        </div>
        {pending?.kind === "question" && <QuestionDock key={pending.id} runId={runId} item={pending} active={!docsOnly} onStop={interrupt} />}
        {pending?.kind === "approval" && <ApprovalDock key={pending.id} runId={runId} item={pending} active={!docsOnly} />}
        {!pending && (
          <>
            <Composer
              placeholder="Reply to the agent"
              sendLabel="Send" onSend={carryOn ? carryOn.send : send} running={busy} onStop={live && !carryOn ? interrupt : undefined} disabled={carryOn?.busy}
              onContinue={carryOn ? carryOn.resume : state.status === "idle" ? () => send("Continue.") : undefined} commands={commands}
              models={legacy ? state.models?.options ?? null : null} model={state.models?.current ?? ""}
              onModelChange={legacy && state.models && state.models.options.length > 1 ? switchModel : undefined}
            />
            {under}
          </>
        )}
      </div>
    </div>
  )
}

export function RunView({ runId, onHome }: { runId: string; onHome: () => void }) {
  const { state } = useRun(runId)
  const busy = isBusy(state)
  const o = state.outputs
  // The right panel holds the skills until a document exists, then switches between Spec, Mockups and Skills.
  const showDocs = Boolean(o && (o.spec || o.mockups))
  // Narrow screens have no room for the split, so one side shows at a time.
  const [docsOnly, setDocsOnly] = React.useState(false)

  // Tab title tells you when it's your move, even from another tab.
  React.useEffect(() => {
    document.title = state.status === "waiting" ? "● Needs you · clearspec" : state.status === "idle" ? "● Your turn · clearspec" : busy ? "Working… · clearspec" : "clearspec"
    return () => { document.title = "clearspec" }
  }, [state.status, busy])

  // Stop and Continue only make sense while the run is alive.
  const live = !["done", "stopped", "error"].includes(state.status)
  const skills = state.session && (
    <RunSkills runId={runId} connectorId={state.session.connectorId} projectDir={state.session.projectDir} slots={state.session.slots} disabled={!live} />
  )
  const status = state.connected ? state.status : state.session ? "reconnecting" : "starting"

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <PageHeader onHome={onHome} title={state.session?.idea} status={status} />
      {showDocs && (
        <div className="flex shrink-0 justify-end px-3 pt-2 lg:hidden">
          <Button variant="outline" size="sm" onClick={() => setDocsOnly((v) => !v)}>{docsOnly ? "Back to interview" : "Show documents"}</Button>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <Split
          showRight={docsOnly}
          right={showDocs && o ? <DocPane runId={runId} outputs={o} skills={skills} busy={state.status === "starting" || state.status === "running"} /> : null}
          left={<RunBody runId={runId} state={state} legacy docsOnly={docsOnly} onSetup={onHome} />}
        />
        {!showDocs && <SkillsSidebar className="hidden lg:flex">{skills}</SkillsSidebar>}
      </div>
    </div>
  )
}
