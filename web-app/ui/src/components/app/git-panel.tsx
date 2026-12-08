import * as React from "react"
import { cn } from "cn"
import { ChevronDownIcon, ChevronRightIcon, RefreshCwIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  gitCall, gitErrorText, GitCallError, gitTargetKey, type GitTarget,
  type BranchesResponse, type GitFile, type LogResponse, type Ref, type RefsResponse, type StatusResponse,
} from "@/lib/git"

type Section = "header" | "entire" | "changes" | "branches" | "history" | "refs"
type Fail = { section: Section; text: string }

const MSG_MAX = 5000

/** "3 min ago", "2 days ago"… from an ISO date. Empty when there is no date. */
function ago(iso: string | null | undefined) {
  if (!iso) return ""
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ""
  const s = (Date.now() - t) / 1000
  const units: [number, Intl.RelativeTimeFormatUnit][] = [[31536000, "year"], [2592000, "month"], [604800, "week"], [86400, "day"], [3600, "hour"], [60, "minute"]]
  const rtf = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" })
  for (const [n, unit] of units) if (Math.abs(s) >= n) return rtf.format(-Math.round(s / n), unit)
  return "just now"
}

/** The folder of the run relative to the repo root, with a trailing "/", or "" when they are the same folder. */
function folderPrefix(root: string, projectDir: string): string {
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "")
  const p = projectDir.replace(/\\/g, "/").replace(/\/+$/, "")
  if (p.toLowerCase() === r.toLowerCase()) return ""
  if (p.toLowerCase().startsWith(r.toLowerCase() + "/")) return p.slice(r.length + 1) + "/"
  return "\u0000outside" // not expected: the contract says the project folder is inside the root
}

const inFolder = (path: string, prefix: string) => prefix === "\u0000outside" ? false : path.startsWith(prefix)

function ErrorLine({ text }: { text?: string }) {
  if (!text) return null
  return <p role="alert" className="text-xs whitespace-pre-wrap text-destructive [overflow-wrap:anywhere]">{text}</p>
}

function Section({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <section className="grid gap-2 border-t py-4 first:border-t-0 first:pt-0">
      <div className="flex min-h-6 items-center gap-2">
        <h3 className="text-[13px] font-medium">{title}</h3>
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  )
}

const LINK = "text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:pointer-events-none disabled:opacity-50 disabled:no-underline"

/**
 * The run's git panel: branch, Entire, changes and commit, branches, history and refs. Every call goes to the
 * developer's computer through the contract's one endpoint. Mutations are refused while the agent is busy.
 */
export function GitPanel({ target, busy }: { target: GitTarget; busy: boolean }) {
  const tkey = gitTargetKey(target)
  const [status, setStatus] = React.useState<StatusResponse | null>(null)
  const [branches, setBranches] = React.useState<BranchesResponse | null>(null)
  const [refs, setRefs] = React.useState<RefsResponse | null>(null)
  const [log, setLog] = React.useState<LogResponse | null>(null)
  const [loadError, setLoadError] = React.useState("")
  const [fail, setFail] = React.useState<Fail | null>(null)
  // Which mutation is in flight; disables the change buttons so a second click cannot race the first.
  const [pending, setPending] = React.useState<string | null>(null)
  const seq = React.useRef(0)

  // Reads: status first (it says whether this is a repo), then the rest only when it is.
  const reloadAll = React.useCallback(async () => {
    const mine = ++seq.current
    try {
      const st = await gitCall(target, "status")
      if (mine !== seq.current) return
      setStatus(st)
      setLoadError("")
      if (!st.isRepo) {
        setBranches(null); setRefs(null); setLog(null)
        return
      }
      const [b, r, l] = await Promise.allSettled([
        gitCall(target, "branches"), gitCall(target, "refs"), gitCall(target, "log", { limit: 20 }),
      ])
      if (mine !== seq.current) return
      // Keep the last good data when one read fails; say what failed.
      const errs: string[] = []
      if (b.status === "fulfilled") setBranches(b.value); else errs.push(gitErrorText(b.reason))
      if (r.status === "fulfilled") setRefs(r.value); else errs.push(gitErrorText(r.reason))
      if (l.status === "fulfilled") setLog(l.value); else errs.push(gitErrorText(l.reason))
      if (errs.length) setFail((f) => f ?? { section: "history", text: errs[0] })
    } catch (e) {
      if (mine !== seq.current) return
      setLoadError(gitErrorText(e))
    }
  }, [tkey]) // eslint-disable-line react-hooks/exhaustive-deps -- target is a fresh object each render; its key says when it changed

  React.useEffect(() => { void reloadAll() }, [reloadAll])

  // Leaving busy (or entering it) changes what the helper allows, so read the status again.
  const first = React.useRef(true)
  React.useEffect(() => {
    if (first.current) { first.current = false; return }
    void reloadAll()
  }, [busy, reloadAll])

  /** Runs one change. Refreshes everything after success; on "busy" refreshes too, since the state moved under us. */
  const change = async <T,>(section: Section, key: string, call: () => Promise<T>): Promise<T | null> => {
    setPending(key)
    setFail(null)
    try {
      const r = await call()
      await reloadAll()
      return r
    } catch (e) {
      setFail({ section, text: gitErrorText(e) })
      if (e instanceof GitCallError && e.code === "busy") await reloadAll()
      return null
    } finally {
      setPending(null)
    }
  }

  const err = (s: Section) => (fail?.section === s ? fail.text : undefined)
  const locked = busy || pending !== null

  if (!status) {
    return loadError ? <ErrorLine text={loadError} /> : <p className="text-xs text-muted-foreground">Loading git…</p>
  }

  return (
    <div className="grid gap-0">
      {busy && <p className="pb-2 text-xs text-muted-foreground">The agent is working; git changes are paused.</p>}
      {loadError && <ErrorLine text={loadError} />}

      <HeaderRow
        status={status} refs={refs} locked={locked} busy={busy} pending={pending}
        error={err("header")}
        onRefresh={() => void reloadAll()}
        onInit={() => void change("header", "init", () => gitCall(target, "init"))}
        onPush={() => void change("header", "push", () => gitCall(target, "push"))}
      />

      <EntireRow
        entire={status.entire} canEnable={status.isRepo} locked={locked} error={err("entire")}
        onEnable={() => change("entire", "entire", () => gitCall(target, "entireEnable"))}
        onInstall={() => change("entire", "entireInstall", () => gitCall(target, "entireInstall"))}
      />

      {status.isRepo && (
        <>
          <ChangesSection
            status={status} locked={locked} error={err("changes")}
            onStage={(paths, key) => change("changes", key, () => gitCall(target, "stage", { paths }))}
            onUnstage={(paths, key) => change("changes", key, () => gitCall(target, "unstage", { paths }))}
            onCommit={(message) => change("changes", "commit", () => gitCall(target, "commit", { message }))}
          />
          <BranchesSection
            data={branches} current={status.branch} locked={locked} error={err("branches")}
            onSwitch={(name) => change("branches", "checkout", () => gitCall(target, "checkout", { name }))}
            onCreate={(name, checkout) => change("branches", "create", () => gitCall(target, "createBranch", { name, checkout }))}
          />
          <HistorySection
            log={log} target={target} error={err("history")}
          />
          <RefsSection refs={refs} error={err("refs")} />
        </>
      )}
    </div>
  )
}

function HeaderRow({ status, refs, locked, busy, pending, error, onRefresh, onInit, onPush }: {
  status: StatusResponse; refs: RefsResponse | null; locked: boolean; busy: boolean; pending: string | null; error?: string
  onRefresh: () => void; onInit: () => void; onPush: () => void
}) {
  if (!status.isRepo) {
    return (
      <div className="grid gap-2 pb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Not a git repository</span>
          <span className="flex-1" />
          <Button size="sm" variant="outline" disabled={locked} title={busy ? "Paused while the agent works" : undefined} onClick={onInit}>
            {pending === "init" ? "Initializing…" : "Initialize"}
          </Button>
        </div>
        <ErrorLine text={error} />
      </div>
    )
  }
  const hasRemote = refs ? refs.groups.remote.length > 0 : true
  let pushReason = ""
  if (busy) pushReason = "Paused while the agent works"
  else if (status.detached || !status.branch) pushReason = "Detached HEAD: switch to a branch first"
  else if (!status.head) pushReason = "No commits yet"
  else if (!status.upstream && !hasRemote) pushReason = "No remote to push to"
  else if (status.upstream && status.ahead === 0) pushReason = "Nothing to push"
  const pushDisabled = locked || Boolean(pushReason)
  return (
    <div className="grid gap-2 pb-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 truncate font-mono text-[13px]" title={status.branch ?? ""}>
          {status.branch ?? (status.head ? `detached at ${status.head.slice(0, 7)}` : "no branch")}
        </span>
        <span className="text-xs text-muted-foreground">
          {status.upstream
            ? `↑${status.ahead ?? 0} ↓${status.behind ?? 0} ${status.upstream}`
            : "no upstream"}
        </span>
        <span className="flex-1" />
        <Button variant="ghost" size="icon-sm" aria-label="Refresh git status" title="Refresh" onClick={onRefresh} disabled={pending !== null}>
          <RefreshCwIcon />
        </Button>
        <Button size="sm" variant="outline" disabled={pushDisabled} onClick={onPush} title={pushReason || undefined}>
          {pending === "push" ? "Pushing…" : "Push"}
        </Button>
      </div>
      {pushReason && !busy && <p className="text-xs text-muted-foreground">{pushReason}</p>}
      <ErrorLine text={error} />
    </div>
  )
}

function EntireRow({ entire, canEnable, locked, error, onEnable, onInstall }: {
  entire: StatusResponse["entire"]; canEnable: boolean; locked: boolean; error?: string
  onEnable: () => Promise<unknown>
  onInstall: () => Promise<{ output: string } | null>
}) {
  const [confirming, setConfirming] = React.useState(false)
  const [enabling, setEnabling] = React.useState(false)
  const [installConfirm, setInstallConfirm] = React.useState(false)
  const [installing, setInstalling] = React.useState(false)
  const [installOutput, setInstallOutput] = React.useState<string | null>(null)
  let label: string
  let hint: string | null = null
  if (!entire.installed) {
    label = "Entire: not installed"
    hint = "Install the Entire CLI to save agent chats with commits"
  } else if (entire.enabled) {
    label = "Entire: on"
  } else {
    label = "Entire: off"
  }
  return (
    <section className="grid gap-2 border-t py-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[13px]">{label}</span>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
        <span className="flex-1" />
        {entire.installed && !entire.enabled && !confirming && (
          <Button size="sm" variant="outline" disabled={locked || !canEnable} onClick={() => setConfirming(true)}>Enable</Button>
        )}
        {!entire.installed && !installConfirm && (
          <Button size="sm" variant="outline" disabled={locked} onClick={() => setInstallConfirm(true)}>Install</Button>
        )}
      </div>
      {installConfirm && (
        <div className="grid gap-2 rounded-lg bg-muted p-2">
          <code className="font-mono text-[12px] leading-5 [overflow-wrap:anywhere]">{entire.installCommand}</code>
          <p className="text-xs text-muted-foreground">This installs the Entire CLI on this computer (for all projects, not just this one). It downloads and runs Entire's official installer from entire.com.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={locked || installing} onClick={async () => {
              setInstalling(true)
              try {
                const r = await onInstall()
                if (r) { setInstallOutput(r.output); setInstallConfirm(false) }
              } finally { setInstalling(false) }
            }}>
              {installing ? "Installing…" : "Install"}
            </Button>
            <Button size="sm" variant="ghost" disabled={installing} onClick={() => setInstallConfirm(false)}>Cancel</Button>
          </div>
        </div>
      )}
      {installOutput !== null && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Installer output</summary>
          <pre className="mt-1 max-h-64 overflow-auto rounded-lg bg-muted p-2 font-mono text-[12px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{installOutput || "Empty."}</pre>
        </details>
      )}
      {confirming && (
        <div className="grid gap-2 rounded-lg bg-muted p-2">
          <p className="text-xs text-muted-foreground">Agent chats will be saved in git and readable by anyone with access to this repo.</p>
          <div className="flex gap-2">
            <Button size="sm" disabled={locked || enabling} onClick={async () => {
              setEnabling(true)
              try { await onEnable(); setConfirming(false) } finally { setEnabling(false) }
            }}>
              {enabling ? "Enabling…" : "Enable"}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>Cancel</Button>
          </div>
        </div>
      )}
      <ErrorLine text={error} />
    </section>
  )
}

function ChangesSection({ status, locked, error, onStage, onUnstage, onCommit }: {
  status: Extract<StatusResponse, { isRepo: true }>; locked: boolean; error?: string
  onStage: (paths: string[], key: string) => Promise<unknown>
  onUnstage: (paths: string[], key: string) => Promise<unknown>
  onCommit: (message: string) => Promise<{ shortSha: string; checkpoint: string | null } | null>
}) {
  const prefix = folderPrefix(status.root, status.projectDir)
  const [message, setMessage] = React.useState("")
  const [committed, setCommitted] = React.useState<string | null>(null)
  const files = status.files
  const canTouch = (f: GitFile) => inFolder(f.path, prefix)
  const stageable = (f: GitFile) => canTouch(f) && !f.staged ? (f.unstaged || f.untracked || f.conflicted) : false
  const unstageable = (f: GitFile) => canTouch(f) && f.staged
  const toStage = files.filter(stageable).map((f) => f.path)
  const toUnstage = files.filter(unstageable).map((f) => f.path)
  const stagedCount = files.filter((f) => f.staged).length
  const trimmed = message.trim()
  const commitReason = locked ? "" : stagedCount === 0 ? "Nothing staged" : !trimmed ? "Write a commit message" : trimmed.length > MSG_MAX ? `Message is over ${MSG_MAX} characters` : ""

  const toggle = (f: GitFile, on: boolean) => {
    if (on) void onStage([f.path], `stage:${f.path}`)
    else void onUnstage([f.path], `unstage:${f.path}`)
  }

  return (
    <Section title="Changes" action={
      <span className="flex gap-3">
        <button type="button" className={LINK} disabled={locked || toStage.length === 0} onClick={() => void onStage(toStage, "stage-all")}>Stage all</button>
        <button type="button" className={LINK} disabled={locked || toUnstage.length === 0} onClick={() => void onUnstage(toUnstage, "unstage-all")}>Unstage all</button>
      </span>
    }>
      {files.length === 0 ? (
        <p className="text-xs text-muted-foreground">No changes.</p>
      ) : (
        <ul className="grid max-h-64 gap-px overflow-y-auto rounded-lg border bg-card p-1">
          {files.map((f) => {
            const letter = f.untracked ? "?" : f.conflicted ? "U" : f.staged ? f.index : f.worktree
            const outside = !canTouch(f)
            return (
              <li key={f.path} className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted">
                <input
                  type="checkbox" className="size-3.5 shrink-0 accent-[var(--primary)]"
                  aria-label={`Stage ${f.path}`}
                  checked={f.staged}
                  disabled={locked || outside || (f.staged ? false : !stageable(f))}
                  title={outside ? "Outside this run's folder: stage it from a terminal" : undefined}
                  onChange={(e) => toggle(f, e.target.checked)}
                />
                <span className="w-3 shrink-0 text-center font-mono text-[11px] text-muted-foreground" aria-label="status">{letter}</span>
                <span className="min-w-0 flex-1 truncate font-mono text-[13px]" title={f.origPath ? `${f.origPath} → ${f.path}` : f.path}>
                  {f.origPath ? `${f.origPath} → ${f.path}` : f.path}
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {status.truncated && <p className="text-xs text-muted-foreground">Showing the first {files.length} changes. More exist.</p>}

      <Textarea
        value={message} onChange={(e) => { setMessage(e.target.value); setCommitted(null) }}
        placeholder="Commit message" rows={3} disabled={locked} className="min-h-16 text-[13px]"
        aria-label="Commit message"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={Boolean(commitReason)} title={commitReason || undefined} onClick={async () => {
          const r = await onCommit(trimmed)
          if (r) { setMessage(""); setCommitted(`Committed ${r.shortSha}${r.checkpoint ? ` · chat saved (checkpoint ${r.checkpoint})` : ""}`) }
        }}>Commit</Button>
        {commitReason && !locked && <span className="text-xs text-muted-foreground">{commitReason}</span>}
        {committed && <span className="text-xs text-muted-foreground">{committed}</span>}
      </div>
      <ErrorLine text={error} />
    </Section>
  )
}

function BranchesSection({ data, current, locked, error, onSwitch, onCreate }: {
  data: BranchesResponse | null; current: string | null; locked: boolean; error?: string
  onSwitch: (name: string) => Promise<unknown>
  onCreate: (name: string, checkout: boolean) => Promise<unknown>
}) {
  const [picked, setPicked] = React.useState("")
  const [creating, setCreating] = React.useState(false)
  const [name, setName] = React.useState("")
  const [checkout, setCheckout] = React.useState(true)
  const list = data?.branches ?? []
  const selected = picked || current || ""
  return (
    <Section title="Branches">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">Current</span>
        <span className="font-mono text-[13px]">{current ?? "none (detached)"}</span>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          aria-label="Branch" value={selected} disabled={locked || list.length === 0}
          onChange={(e) => setPicked(e.target.value)}
          className="h-8 min-w-0 flex-1 rounded-lg border border-input bg-card px-2 font-mono text-[13px] outline-none focus-visible:border-ring disabled:opacity-50"
        >
          {!current && <option value="">Choose a branch</option>}
          {list.map((b) => <option key={b.name} value={b.name}>{b.name}</option>)}
        </select>
        <Button size="sm" variant="outline" disabled={locked || !selected || selected === current} onClick={() => void onSwitch(selected)}>Switch</Button>
        <Button size="sm" variant="ghost" disabled={locked} onClick={() => setCreating((v) => !v)}>New branch</Button>
      </div>
      {creating && (
        <div className="grid gap-2 rounded-lg bg-muted p-2">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              aria-label="New branch name" value={name} placeholder="feature/name" disabled={locked}
              onChange={(e) => setName(e.target.value)} className="h-8 min-w-0 flex-1 font-mono text-[13px]"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <input type="checkbox" className="size-3.5 accent-[var(--primary)]" checked={checkout} onChange={(e) => setCheckout(e.target.checked)} />
              switch to it
            </label>
            <span className="flex-1" />
            <Button size="sm" variant="ghost" onClick={() => { setCreating(false); setName("") }}>Cancel</Button>
            <Button size="sm" disabled={locked || !name.trim()} onClick={async () => {
              const r = await onCreate(name.trim(), checkout)
              if (r) { setCreating(false); setName("") }
            }}>Create</Button>
          </div>
        </div>
      )}
      {data?.truncated && <p className="text-xs text-muted-foreground">Showing the newest 200 branches. The list is truncated.</p>}
      <ErrorLine text={error} />
    </Section>
  )
}

function HistorySection({ log, target, error }: { log: LogResponse | null; target: GitTarget; error?: string }) {
  // One open checkpoint at a time; each explanation is fetched once and kept.
  const [openId, setOpenId] = React.useState<string | null>(null)
  const [explained, setExplained] = React.useState<Record<string, { text?: string; error?: string; loading?: boolean }>>({})

  const explain = async (id: string) => {
    if (openId === id) return setOpenId(null)
    setOpenId(id)
    if (explained[id]?.text !== undefined || explained[id]?.loading) return
    setExplained((m) => ({ ...m, [id]: { loading: true } }))
    try {
      const r = await gitCall(target, "entireExplain", { id })
      setExplained((m) => ({ ...m, [id]: { text: r.text } }))
    } catch (e) {
      setExplained((m) => ({ ...m, [id]: { error: gitErrorText(e) } }))
    }
  }

  return (
    <Section title="History">
      {!log ? null : log.commits.length === 0 ? (
        <p className="text-xs text-muted-foreground">No commits yet.</p>
      ) : (
        <ul className="grid gap-px">
          {log.commits.map((c) => {
            const open = openId === c.checkpoint
            const ex = c.checkpoint ? explained[c.checkpoint] : undefined
            return (
              <li key={c.sha} className="grid gap-1">
                <div className="flex min-w-0 items-center gap-2 rounded-md px-1.5 py-1 hover:bg-muted">
                  <span className="shrink-0 font-mono text-[12px] text-muted-foreground">{c.shortSha}</span>
                  <span className="min-w-0 flex-1 truncate text-[13px]" title={c.subject}>{c.subject}</span>
                  {c.checkpoint && (
                    <button
                      type="button" onClick={() => void explain(c.checkpoint!)} aria-expanded={open}
                      title={`Checkpoint ${c.checkpoint}`}
                      className="shrink-0 rounded-md border bg-card px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
                    >chat</button>
                  )}
                  <span className="shrink-0 text-xs text-muted-foreground">{ago(c.date)}</span>
                </div>
                {open && (
                  <div className="ml-1.5 grid gap-1">
                    {ex?.loading && <p className="text-xs text-muted-foreground">Reading the saved chat…</p>}
                    {ex?.error && <ErrorLine text={ex.error} />}
                    {ex?.text !== undefined && (
                      <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-2 font-mono text-[12px] leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">{ex.text || "Empty."}</pre>
                    )}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      <ErrorLine text={error} />
    </Section>
  )
}

const REF_GROUPS: { key: keyof RefsResponse["groups"]; label: string }[] = [
  { key: "branch", label: "Branches" },
  { key: "tag", label: "Tags" },
  { key: "remote", label: "Remotes" },
  { key: "entire", label: "Entire checkpoints" },
]

function RefsSection({ refs, error }: { refs: RefsResponse | null; error?: string }) {
  if (!refs) return <Section title="Refs"><ErrorLine text={error} /></Section>
  return (
    <Section title="Refs">
      <div className="grid gap-1">
        {REF_GROUPS.map((g) => (
          <RefGroupView key={g.key} label={g.label} rows={refs.groups[g.key]} truncated={refs.truncated[g.key]} />
        ))}
      </div>
      <ErrorLine text={error} />
    </Section>
  )
}

function RefGroupView({ label, rows, truncated }: { label: string; rows: Ref[]; truncated: boolean }) {
  return (
    <Collapsible className="grid">
      <CollapsibleTrigger className="group flex h-8 items-center gap-1.5 rounded-md px-1.5 text-left text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground">
        <ChevronRightIcon className="size-3.5 shrink-0 group-data-[panel-open]:hidden" />
        <ChevronDownIcon className="hidden size-3.5 shrink-0 group-data-[panel-open]:block" />
        <span>{label}</span>
        <span className="text-xs">{rows.length}</span>
        {truncated && <span className="text-xs">· truncated</span>}
      </CollapsibleTrigger>
      <CollapsibleContent className="grid gap-px pb-1 pl-5">
        {rows.length === 0 && <p className="px-1.5 py-1 text-xs text-muted-foreground">None</p>}
        {rows.map((r) => (
          <div key={r.ref} className={cn("flex min-w-0 items-center gap-2 px-1.5 py-0.5 text-[13px]")} title={r.ref}>
            <span className="shrink-0 font-mono text-[12px] text-muted-foreground">{r.sha.slice(0, 7)}</span>
            <span className="min-w-0 shrink truncate font-mono text-[12px]">{r.name}</span>
            <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{r.subject}</span>
          </div>
        ))}
        {truncated && <p className="px-1.5 py-1 text-xs text-muted-foreground">List truncated: only the newest 200 are shown.</p>}
      </CollapsibleContent>
    </Collapsible>
  )
}
