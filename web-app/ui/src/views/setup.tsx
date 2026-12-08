import * as React from "react"
import {
  AlertTriangleIcon, ArrowRightIcon, CheckIcon, ChevronDownIcon, CopyIcon, FolderOpenIcon, PlusIcon, RefreshCwIcon, Trash2Icon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Field, FieldContent, FieldDescription, FieldError, FieldGroup, FieldLabel, FieldLegend, FieldSet, FieldTitle,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import { Spinner } from "@/components/ui/spinner"
import { PageHeader, StatusDot } from "@/components/app/run-header"
import { api, loadForm, saveForm } from "@/lib/api"
import { loginCommand } from "@/lib/computer-commands"
import type { AgentInfo, Config, Connector, Pending, SessionSummary } from "@/lib/types"

/** The four agents this app is built around. Everything else sits under "More agents". */
const FEATURED = ["claude", "codex", "copilot", "cursor"]

/** A state word with a dot in front, instead of a badge. */
function State({ tone, children }: { tone: "ok" | "warn" | "off"; children: React.ReactNode }) {
  return (
    <span className={tone === "ok" ? "inline-flex items-center gap-2 text-sm font-normal text-ok" : tone === "warn" ? "inline-flex items-center gap-2 text-sm font-normal text-warn" : "inline-flex items-center gap-2 text-sm font-normal text-muted-foreground"}>
      <span className={tone === "ok" ? "size-2 rounded-full bg-ok" : tone === "warn" ? "size-2 rounded-full bg-warn" : "size-2 rounded-full bg-muted-foreground/48"} aria-hidden="true" />
      {children}
    </span>
  )
}

function Choice({ value, title, description, badge, disabled }: { value: string; title: React.ReactNode; description: React.ReactNode; badge?: React.ReactNode; disabled?: boolean }) {
  return (
    <FieldLabel htmlFor={`opt-${value}`} className={disabled ? "opacity-60" : undefined}>
      <Field orientation="horizontal">
        <FieldContent>
          <FieldTitle className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-1">{title} {badge}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
        <RadioGroupItem value={value} id={`opt-${value}`} disabled={disabled} />
      </Field>
    </FieldLabel>
  )
}

function Step({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <FieldSet className="min-w-0 gap-1.5">
      <FieldLegend className="mb-1.5 font-semibold">{title}</FieldLegend>
      {children}
    </FieldSet>
  )
}

export function CopyLine({ text }: { text: string }) {
  const [done, setDone] = React.useState(false)
  return (
    <div className="flex min-w-0 items-center gap-2 rounded-md bg-muted p-1 ps-3">
      <code className="min-w-0 flex-1 font-mono text-xs break-all">{text}</code>
      <Button type="button" size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(text); setDone(true); setTimeout(() => setDone(false), 1500) }}>
        {done ? <CheckIcon /> : <CopyIcon />} {done ? "Copied" : "Copy"}
      </Button>
    </div>
  )
}

/** Add a computer: show the two commands (or the dev CLI's login), wait until the computer comes online. */
export function AddComputer({ known, onAdded, onCancel, bare }: { known: Set<string>; onAdded: (c: Connector) => void; onCancel: () => void; bare?: boolean }) {
  const [config, setConfig] = React.useState<Config | null>(null)
  const [error, setError] = React.useState("")
  React.useEffect(() => { api<Config>("/api/config").then(setConfig).catch((e) => setError(e.message)) }, [])
  const cli = config ? config.cli ?? null : undefined
  React.useEffect(() => {
    if (cli === undefined) return
    const t = setInterval(async () => {
      const list = await api<Connector[]>("/api/connectors").catch(() => [])
      const fresh = list.find((c) => !known.has(c.id) && c.online)
      if (fresh) onAdded(fresh)
    }, 2500)
    return () => clearInterval(t)
  }, [cli, known, onAdded])

  const origin = window.location.origin
  const login = loginCommand(origin, config?.defaultServer, cli ? `${cli}` : "clearspec")
  return (
    <section aria-label="Add a computer" className={bare ? "grid min-w-0 grid-cols-1 gap-2 text-[13px]" : "grid min-w-0 grid-cols-1 gap-2 rounded-lg border border-input p-3"}>
      {!bare && <h2 className="font-semibold">Add a computer</h2>}
      {error && <FieldError>{error}</FieldError>}
      {cli === undefined && !error && <Spinner />}
      {cli !== undefined && (
        <>
          <p>Run these on that computer. It opens a sign-in page there; approve it, and this page picks the computer up.</p>
          {cli ? (
            <CopyLine text={login} />
          ) : (
            <>
              <CopyLine text="npm i -g clearspec" />
              <CopyLine text={login} />
            </>
          )}
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Spinner className="size-3.5" /> Waiting for the computer… Needs Node.js 20+.
          </p>
        </>
      )}
      <div><Button type="button" size="sm" variant="outline" onClick={onCancel}>Cancel</Button></div>
    </section>
  )
}

function AgentChoice({ a }: { a: AgentInfo }) {
  const needed = a.installed && a.login === "needed"
  const badge = a.id === "custom" ? undefined
    : !a.installed ? <State tone="off">Not installed</State>
    : needed ? <State tone="warn">Needs sign-in</State>
    : a.login === "unknown" ? <State tone="off">Installed</State>
    : <State tone="ok">Ready</State>
  return (
    <Choice
      value={a.id} title={a.name} disabled={!a.installed} badge={badge}
      description={a.id === "custom" ? "Any agent that speaks ACP" : !a.installed ? a.loginHint : needed ? "Sign in on that computer, then check again" : a.login === "unknown" ? "Sign-in can't be checked from here" : "Uses your existing sign-in"}
    />
  )
}

/** Shown under the agent list when the chosen agent is signed out (or can't tell us). */
function LoginNotice({ agent, checking, onCheck }: { agent: AgentInfo; checking: boolean; onCheck: () => void }) {
  if (!agent.installed || agent.id === "custom" || !agent.login || agent.login === "ok") return null
  const needed = agent.login === "needed"
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-xl bg-muted px-4 py-3 text-sm">
      <AlertTriangleIcon className={`size-4 shrink-0 ${needed ? "text-warn" : "text-muted-foreground"}`} />
      <div className="min-w-0 flex-1">
        <p className="font-medium">{needed ? `You're not signed in to ${agent.name}` : `Couldn't check the ${agent.name} sign-in`}</p>
        <p className="text-sm text-muted-foreground">
          {agent.loginHint} {needed ? "Then come back and check again." : "If a run fails with a sign-in error, do this and start again."}
        </p>
      </div>
      <Button type="button" size="sm" variant="outline" onClick={onCheck} disabled={checking}>
        {checking ? <Spinner /> : <RefreshCwIcon />} Check again
      </Button>
    </div>
  )
}

export function Setup({ onContinue }: { config: Config; onContinue: (p: Pending) => void }) {
  const saved = React.useMemo(loadForm, [])
  const [computers, setComputers] = React.useState<Connector[] | null>(null)
  const [connectorId, setConnectorId] = React.useState<string>(saved.connectorId ?? "")
  const [adding, setAdding] = React.useState(false)
  const [agents, setAgents] = React.useState<AgentInfo[] | null>(null)
  const [checking, setChecking] = React.useState(false)
  const [agentsError, setAgentsError] = React.useState("")
  const [agentId, setAgentId] = React.useState<string>(saved.agentId ?? "claude")
  const [customCommand, setCustomCommand] = React.useState<string>(saved.customCommand ?? "")
  const [showMore, setShowMore] = React.useState(false)
  const [projectDir, setProjectDir] = React.useState<string>("")
  const [error, setError] = React.useState("")
  const [browsing, setBrowsing] = React.useState(false)
  const [runs, setRuns] = React.useState<SessionSummary[]>([])
  // A failed refresh keeps the last list; this says why the list may be out of date.
  const [refreshError, setRefreshError] = React.useState<{ status?: number } | null>(null)
  const signedOut = refreshError?.status === 401

  const loadComputers = React.useCallback(async () => {
    let list: Connector[]
    try {
      list = await api<Connector[]>("/api/connectors")
    } catch (e: any) {
      setRefreshError({ status: e.status })
      return null
    }
    setRefreshError(null)
    setComputers(list)
    setConnectorId((cur) => (list.some((c) => c.id === cur) ? cur : list.find((c) => c.online)?.id ?? list[0]?.id ?? ""))
    return list
  }, [])

  React.useEffect(() => { loadComputers(); api<SessionSummary[]>("/api/sessions").then(setRuns).catch(() => {}) }, [loadComputers])
  React.useEffect(() => {
    const t = setInterval(loadComputers, 10_000)
    return () => clearInterval(t)
  }, [loadComputers])
  // Coming back to the tab or the network: look again straight away.
  React.useEffect(() => {
    window.addEventListener("focus", loadComputers)
    window.addEventListener("online", loadComputers)
    return () => {
      window.removeEventListener("focus", loadComputers)
      window.removeEventListener("online", loadComputers)
    }
  }, [loadComputers])

  const computer = computers?.find((c) => c.id === connectorId)

  // Which agents are installed on the chosen computer, and whether each is signed in (asked live).
  const loadAgents = React.useCallback(async (fresh: boolean) => {
    if (!computer?.online) return
    try {
      const c = await api<Config>(`/api/connectors/${computer.id}/config`, fresh ? { fresh: true } : {})
      const order = (id: string) => (FEATURED.includes(id) ? FEATURED.indexOf(id) : id === "custom" ? 99 : 50)
      const list = [...c.agents].sort((a, b) => order(a.id) - order(b.id))
      setAgents(list)
      setAgentsError("")
      setAgentId((cur) => (list.find((a) => a.id === cur && a.installed) ? cur : list.find((a) => a.installed && a.id !== "custom")?.id ?? "custom"))
    } catch (e: any) { setAgentsError(e.message) }
  }, [computer?.id, computer?.online])

  React.useEffect(() => {
    setAgents(null)
    setAgentsError("")
    if (!computer?.online) return
    setProjectDir((d) => d || saved.projectDirs?.[computer.id] || computer.cwd)
    loadAgents(false)
  }, [computer?.id, computer?.online]) // eslint-disable-line react-hooks/exhaustive-deps

  async function checkAgain() {
    setChecking(true)
    await loadAgents(true)
    setChecking(false)
  }

  // Coming back from the terminal after signing in: look again by itself.
  React.useEffect(() => {
    const onVisible = () => { if (!document.hidden && agents?.some((a) => a.login === "needed")) loadAgents(true) }
    document.addEventListener("visibilitychange", onVisible)
    return () => document.removeEventListener("visibilitychange", onVisible)
  }, [agents, loadAgents])

  const agent = agents?.find((a) => a.id === agentId)
  const featured = agents?.filter((a) => FEATURED.includes(a.id)) ?? []
  const others = agents?.filter((a) => !FEATURED.includes(a.id)) ?? []
  // Keep a selected "other" agent visible.
  const moreOpen = showMore || (agent && !FEATURED.includes(agent.id))

  async function browse() {
    if (!computer) return
    setBrowsing(true)
    setError("")
    try {
      const r = await api<{ path?: string }>(`/api/connectors/${computer.id}/pick-folder`, { start: projectDir })
      if (r.path) setProjectDir(r.path)
    } catch (e: any) { setError(e.message) }
    finally { setBrowsing(false) }
  }

  async function remove(c: Connector) {
    await api(`/api/connectors/${c.id}/remove`, {}).catch(() => {})
    loadComputers()
  }

  function submit(e: React.FormEvent) {
    e.preventDefault()
    setError("")
    if (!computer) return setError("Add a computer first.")
    if (!computer.online) return setError(`${computer.name} is offline. It reconnects by itself when the computer is on and you're logged in. If it doesn't, run \`clearspec status\` on it.`)
    if (!agent?.installed) return setError("Pick an agent that's installed on that computer.")
    if (agent.login === "needed") return setError(`Sign in to ${agent.name} on that computer first. ${agent.loginHint}`)
    if (agentId === "custom" && !customCommand.trim()) return setError("Enter the agent's ACP launch command.")
    if (!projectDir.trim()) return setError("Choose the project folder on that computer.")
    saveForm({ agentId, connectorId, customCommand, projectDirs: { ...(saved.projectDirs ?? {}), [computer.id]: projectDir.trim() } })
    try { if ("Notification" in window && Notification.permission === "default") Notification.requestPermission() } catch { /* ignore */ }
    onContinue({ agentId, customCommand: customCommand.trim(), projectDir: projectDir.trim(), connectorId: computer.id, connectorName: computer.name })
  }

  const known = React.useMemo(() => new Set((computers ?? []).map((c) => c.id)), [computers])

  return (
    <main className="min-h-0 flex-1 overflow-y-auto">
      <PageHeader />
      <form onSubmit={submit} className="mx-auto flex max-w-2xl flex-col gap-4 px-3 pt-3 pb-8">
        <h1 className="font-heading text-lg font-semibold tracking-tight">Turn an idea into a spec</h1>

        <Step title="Which computer?">
          {computers === null && !refreshError && <Spinner />}
          {refreshError && (
            signedOut
              ? <p className="text-sm text-muted-foreground">Signed out. <a href="/auth/login" className="font-medium text-foreground underline underline-offset-4">Sign in again</a></p>
              : <p className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">Couldn't refresh devices <Button type="button" size="sm" variant="outline" onClick={loadComputers}><RefreshCwIcon /> Retry</Button></p>
          )}
          {computers && computers.length > 0 && (
            <RadioGroup value={connectorId} onValueChange={(v) => setConnectorId(String(v))} className="grid gap-2">
              {computers.map((c) => (
                <div key={c.id} className="flex items-center gap-2">
                  <div className="min-w-0 flex-1">
                    <Choice value={c.id} title={c.name}
                      badge={c.online ? <State tone="ok">Online</State> : <State tone="off">Offline</State>}
                      description={c.online ? `${c.platform} · clearspec ${c.version}` : "It reconnects by itself when the computer is on and you're logged in."} />
                  </div>
                  <Button type="button" size="icon-sm" variant="outline" aria-label={`Remove ${c.name}`} onClick={() => remove(c)}><Trash2Icon /></Button>
                </div>
              ))}
            </RadioGroup>
          )}
          {signedOut ? null : adding
            ? <AddComputer known={known} onCancel={() => setAdding(false)} onAdded={(c) => { setAdding(false); loadComputers().then(() => setConnectorId(c.id)) }} />
            : (
              <div className="flex gap-2">
                <Button type="button" variant={computers && computers.length ? "outline" : "default"} size="sm" onClick={() => setAdding(true)}><PlusIcon /> Add a computer</Button>
                {computers && computers.length > 0 && <Button type="button" variant="outline" size="sm" onClick={loadComputers}><RefreshCwIcon /> Refresh</Button>}
              </div>
            )}
        </Step>

        {computer?.online && (
          <Step title={`Which agent on ${computer.name}?`}>
            {agentsError && <FieldError>{agentsError}</FieldError>}
            {!agents && !agentsError && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Spinner className="size-4" /> Checking which agents are installed…</p>}
            {agents && (
              <RadioGroup value={agentId} onValueChange={(v) => setAgentId(String(v))} className="grid gap-2">
                <div className="grid gap-2 sm:grid-cols-2">{featured.map((a) => <AgentChoice key={a.id} a={a} />)}</div>
                {others.length > 0 && (
                  <>
                    <button type="button" onClick={() => setShowMore((v) => !v)} className="flex h-8 w-fit items-center gap-2 rounded-lg text-sm text-muted-foreground hover:text-foreground">
                      <ChevronDownIcon className={`size-4 transition-transform ${moreOpen ? "rotate-180" : ""}`} /> More agents
                    </button>
                    {moreOpen && <div className="grid gap-2 sm:grid-cols-2">{others.map((a) => <AgentChoice key={a.id} a={a} />)}</div>}
                  </>
                )}
              </RadioGroup>
            )}
            {agent && <LoginNotice agent={agent} checking={checking} onCheck={checkAgain} />}
            {agentId === "custom" && (
              <Field>
                <FieldLabel htmlFor="custom-cmd">ACP launch command</FieldLabel>
                <Input id="custom-cmd" value={customCommand} onChange={(e) => setCustomCommand(e.target.value)} placeholder="e.g. kiro-cli acp" autoComplete="off" />
              </Field>
            )}
          </Step>
        )}

        {computer?.online && (
          <Step title={`Project folder on ${computer.name}`}>
            <FieldGroup className="flex-row gap-2">
              <Input value={projectDir} onChange={(e) => setProjectDir(e.target.value)} aria-label="Project folder path" placeholder="Choose a folder…" spellCheck={false} className="font-mono text-sm" />
              <Button type="button" variant="outline" onClick={browse} disabled={browsing} title="Opens a folder dialog on that computer">
                {browsing ? <Spinner /> : <FolderOpenIcon />} Browse…
              </Button>
            </FieldGroup>
            <FieldDescription>The spec is written into <code className="font-mono">clearspec/</code> in this folder, and shown here as it's written.</FieldDescription>
          </Step>
        )}

        {error && <FieldError>{error}</FieldError>}
        <div><Button type="submit" disabled={!computer?.online || agent?.login === "needed"}>Continue <ArrowRightIcon /></Button></div>

        {runs.length > 0 && (
          <section className="grid gap-2">
            <h2 className="text-sm font-semibold">Your runs</h2>
            <ul className="-mx-2 grid">
              {runs.map((r) => (
                <li key={r.id}>
                  <a href={`#${r.id}`} className="flex items-center gap-3 rounded-md px-2 py-1.5 hover:bg-muted">
                    <span className="grid min-w-0 flex-1">
                      <span className="truncate">{r.idea.slice(0, 90)}</span>
                      <span className="truncate text-xs text-muted-foreground">{r.agentName}{r.where ? ` · ${r.where}` : ""}</span>
                    </span>
                    <StatusDot status={r.state} />
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}
      </form>
    </main>
  )
}
