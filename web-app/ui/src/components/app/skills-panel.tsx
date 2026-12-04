import * as React from "react"
import { cn } from "cn"
import { AlertTriangleIcon, ArrowLeftIcon, DownloadIcon, ExternalLinkIcon, PlusIcon, SearchIcon, StarIcon, XIcon } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Markdown } from "@/components/app/markdown"
import { api, fmtK, fmtSize } from "@/lib/api"
import type { SkillHit, SkillPreview, SkillsList, SlotPhase, Slots } from "@/lib/types"

const PHASE_LABEL: Record<SlotPhase, string> = { interview: "Interview", spec: "Spec", mockups: "Mockups" }
// Sorts each picker so the likely skills come first. Nothing is hidden: any skill can go in any slot.
const HINT: Record<"interview" | "spec" | "addon", RegExp> = {
  interview: /interview|grill|clarif|question|discover|intent/i,
  spec: /spec|prd|requirement|story|stories/i,
  addon: /design|ui\b|taste|impeccable|style|polish|a11y|access/i,
}

type Option = { value: string; label: string; description: string }

function options(list: SkillsList | null, hint: RegExp): Option[] {
  if (!list) return []
  const byName = new Map<string, Option>()
  for (const s of list.installed) byName.set(s.name, { value: s.name, label: s.name, description: s.description })
  for (const n of list.bundled) if (!byName.has(n)) byName.set(n, { value: n, label: n, description: "Bundled with clearspec" })
  const score = (o: Option) => (hint.test(o.value) ? 0 : hint.test(o.description) ? 1 : 2)
  return [...byName.values()].sort((a, b) => score(a) - score(b) || a.label.localeCompare(b.label))
}

/**
 * Right sidebar on the draft screen: which skill runs the interview and the spec, add-on skills, and a search that
 * installs skills from skills.sh or any GitHub repo into the project's .claude/skills and .agents/skills.
 */
export function SkillsPanel({ connectorId, projectDir, slots, onSlotsChange, disabled }: {
  connectorId: string
  projectDir: string
  slots: Slots | null
  onSlotsChange: (s: Slots) => void
  disabled?: boolean
}) {
  const [list, setList] = React.useState<SkillsList | null>(null)
  const [error, setError] = React.useState("")
  const call = React.useCallback(<T,>(action: string, body: unknown) => api<T>(`/api/connectors/${connectorId}/${action}`, body), [connectorId])

  const refresh = React.useCallback(() => {
    return call<SkillsList>("skills-list", { projectDir }).then((l) => {
      setError("")
      setList(l)
      return l
    }).catch((e: Error) => { setError(e.message); return null })
  }, [call, projectDir])

  React.useEffect(() => {
    refresh().then((l) => {
      if (!l) return
      // Keep the saved choice only while every skill in it still exists.
      const known = new Set([...l.installed.map((s) => s.name), ...l.bundled])
      const ok = slots && [slots.interview, slots.spec, ...slots.addons.map((a) => a.skill)].every((n) => known.has(n))
      if (!ok) onSlotsChange(l.defaults)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refresh])

  const current = slots ?? list?.defaults ?? null
  const set = (patch: Partial<Slots>) => current && onSlotsChange({ ...current, ...patch })
  const addAddon = (skill: string, phase: SlotPhase = "mockups") => {
    if (!current || current.addons.some((a) => a.skill === skill)) return
    set({ addons: [...current.addons, { skill, phase }] })
  }

  const installedNames = new Set(list?.installed.map((s) => s.name) ?? [])
  const interviewOpts = options(list, HINT.interview)
  const specOpts = options(list, HINT.spec)
  const addonOpts = options(list, HINT.addon).filter((o) => !current?.addons.some((a) => a.skill === o.value))
  const describe = (name: string) => interviewOpts.find((o) => o.value === name)?.description ?? ""

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 border-b px-4 py-3">
        <h2 className="text-sm font-medium">Skills for this run</h2>
        <p className="text-xs text-muted-foreground">Pick the skill for each step. Any skill in the project can fill any slot.</p>
      </div>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-4 py-4">
        {!list && !error && <p className="inline-flex items-center gap-2 text-xs text-muted-foreground"><Spinner className="size-3" /> Reading the project's skills…</p>}
        {error && <p role="alert" className="text-xs text-destructive">Couldn't read the project's skills: {error}</p>}

        {list && current && (
          <section className="grid gap-4" aria-label="Slots">
            <SlotPicker label="Interview" value={current.interview} options={interviewOpts} disabled={disabled}
              onChange={(v) => set({ interview: v })} isDefault={current.interview === list.defaults.interview} description={describe(current.interview)} />
            <SlotPicker label="Spec" value={current.spec} options={specOpts} disabled={disabled}
              onChange={(v) => set({ spec: v })} isDefault={current.spec === list.defaults.spec} description={describe(current.spec)} />

            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">Add-ons</span>
              {current.addons.length === 0 && <p className="text-xs text-muted-foreground">None. Add-ons guide a step, for example a design skill for the mockups.</p>}
              {current.addons.map((a) => (
                <div key={a.skill} className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-sm" title={a.skill}>{a.skill}</span>
                  <Select items={(Object.keys(PHASE_LABEL) as SlotPhase[]).map((p) => ({ value: p, label: PHASE_LABEL[p] }))} value={a.phase} disabled={disabled}
                    onValueChange={(v) => set({ addons: current.addons.map((x) => (x.skill === a.skill ? { ...x, phase: (v as SlotPhase) ?? x.phase } : x)) })}>
                    <SelectTrigger size="sm" aria-label={`When ${a.skill} is read`}><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {(Object.keys(PHASE_LABEL) as SlotPhase[]).map((p) => <SelectItem key={p} value={p}>{PHASE_LABEL[p]}</SelectItem>)}
                    </SelectContent>
                  </Select>
                  <Button size="icon-sm" variant="ghost" aria-label={`Remove ${a.skill}`} disabled={disabled} onClick={() => set({ addons: current.addons.filter((x) => x.skill !== a.skill) })}><XIcon /></Button>
                </div>
              ))}
              {addonOpts.length > 0 && (
                <Select items={addonOpts.map((o) => ({ value: o.value, label: o.label }))} value={null} disabled={disabled} onValueChange={(v) => v && addAddon(String(v))}>
                  <SelectTrigger size="sm" aria-label="Add an add-on skill" className="w-full"><PlusIcon className="size-3.5" /><SelectValue placeholder="Add an add-on" /></SelectTrigger>
                  <SelectContent>
                    {addonOpts.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              )}
            </div>
          </section>
        )}

        <SkillSearch
          call={call} projectDir={projectDir} installed={installedNames} disabled={disabled}
          onInstalled={async (name, use) => {
            await refresh()
            if (use === "interview") set({ interview: name })
            else if (use === "spec") set({ spec: name })
            else if (use === "addon") addAddon(name)
          }}
        />
      </div>
    </div>
  )
}

function SlotPicker({ label, value, options, onChange, isDefault, description, disabled }: {
  label: string; value: string; options: Option[]; onChange: (v: string) => void; isDefault: boolean; description: string; disabled?: boolean
}) {
  return (
    <div className="grid gap-1.5">
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">{label}{isDefault && <span className="font-normal">default</span>}</span>
      <Select items={options.map((o) => ({ value: o.value, label: o.label }))} value={value} disabled={disabled} onValueChange={(v) => v && onChange(String(v))}>
        <SelectTrigger size="sm" aria-label={`${label} skill`} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
      {description && <p className="line-clamp-2 text-xs text-muted-foreground" title={description}>{description}</p>}
    </div>
  )
}

type Use = "interview" | "spec" | "addon" | null

/** Search skills.sh, or list a repo's skills for `owner/repo` and GitHub URLs; preview one; install it. */
function SkillSearch({ call, projectDir, installed, onInstalled, disabled }: {
  call: <T>(action: string, body: unknown) => Promise<T>
  projectDir: string
  installed: Set<string>
  onInstalled: (name: string, use: Use) => Promise<void>
  disabled?: boolean
}) {
  const [q, setQ] = React.useState("")
  const [hits, setHits] = React.useState<SkillHit[] | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [preview, setPreview] = React.useState<SkillPreview | null>(null)
  const [loadingPreview, setLoadingPreview] = React.useState("")

  async function search(e?: React.FormEvent) {
    e?.preventDefault()
    if (q.trim().length < 2) return
    setBusy(true); setError(""); setPreview(null)
    try { setHits((await call<{ results: SkillHit[] }>("skills-search", { q: q.trim() })).results) }
    catch (err) { setError((err as Error).message); setHits(null) }
    finally { setBusy(false) }
  }

  async function open(h: SkillHit) {
    setLoadingPreview(`${h.source}/${h.skill}`); setError("")
    try { setPreview(await call<SkillPreview>("skills-preview", { source: h.source, skill: h.skill, ref: h.ref, folder: h.folder })) }
    catch (err) { setError((err as Error).message) }
    finally { setLoadingPreview("") }
  }

  if (preview) {
    return (
      <section className="grid gap-3 border-t pt-4" aria-label="Skill preview">
        <Button size="xs" variant="ghost" className="justify-self-start" onClick={() => setPreview(null)}><ArrowLeftIcon /> Results</Button>
        <PreviewCard p={preview} installed={installed.has(preview.skill)} call={call} projectDir={projectDir} onInstalled={onInstalled} disabled={disabled} />
      </section>
    )
  }

  return (
    <section className="grid gap-3 border-t pt-4" aria-label="Find skills">
      <form onSubmit={search} className="grid gap-1.5">
        <label htmlFor="skill-search" className="text-xs font-medium text-muted-foreground">Find more skills</label>
        <div className="flex gap-1.5">
          <Input id="skill-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search skills, or owner/repo" className="h-8" />
          <Button type="submit" size="icon-sm" variant="outline" aria-label="Search" disabled={busy || q.trim().length < 2}>{busy ? <Spinner className="size-3.5" /> : <SearchIcon />}</Button>
        </div>
        <p className="text-xs text-muted-foreground">Searches everything on skills.sh. Paste owner/repo or a GitHub link for a skill that isn't listed there.</p>
      </form>
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {hits && hits.length === 0 && <p className="text-xs text-muted-foreground">No skills found. Try other words, or paste the repo.</p>}
      {hits && hits.length > 0 && (
        <ul className="grid gap-1">
          {hits.map((h) => {
            const key = `${h.source}/${h.skill}`
            const github = /^[\w.-]+\/[\w.-]+$/.test(h.source)
            return (
              <li key={key}>
                <button type="button" disabled={!github || Boolean(loadingPreview)} onClick={() => open(h)}
                  className="grid w-full gap-0.5 rounded-md px-2 py-1.5 text-start hover:bg-muted focus-visible:bg-muted focus-visible:outline-none disabled:cursor-default disabled:opacity-60"
                  title={github ? "Preview before installing" : "Not on GitHub: install it with npx skills add"}>
                  <span className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{h.name}</span>
                    {loadingPreview === key && <Spinner className="size-3" />}
                    {installed.has(h.skill) && <Badge variant="secondary">Installed</Badge>}
                    {h.installs != null && <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmtK(h.installs)}</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{h.source}{h.description ? ` · ${h.description}` : ""}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function PreviewCard({ p, installed, call, projectDir, onInstalled, disabled }: {
  p: SkillPreview
  installed: boolean
  call: <T>(action: string, body: unknown) => Promise<T>
  projectDir: string
  onInstalled: (name: string, use: Use) => Promise<void>
  disabled?: boolean
}) {
  const runsCode = p.flags.scripts.length > 0 || p.flags.hooks
  const [agreed, setAgreed] = React.useState(false)
  const [state, setState] = React.useState<"idle" | "installing" | "done">(installed ? "done" : "idle")
  const [error, setError] = React.useState("")
  const total = p.files.reduce((n, f) => n + f.size, 0)
  const url = `https://github.com/${p.source}/tree/${p.sha}/${p.folder}`

  async function install() {
    setState("installing"); setError("")
    try {
      const r = await call<{ name: string }>("skills-install", { projectDir, source: p.source, skill: p.skill, sha: p.sha, ref: p.ref, folder: p.folder })
      await onInstalled(r.name, null)
      setState("done")
    } catch (err) { setError((err as Error).message); setState("idle") }
  }

  return (
    <div className="grid gap-3">
      <div className="grid gap-1">
        <h3 className="text-sm font-medium">{p.skill}</h3>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          {p.source} · <span className="font-mono">{p.sha.slice(0, 7)}</span> <ExternalLinkIcon className="size-3" />
        </a>
        {p.frontmatter.description && <p className="line-clamp-4 text-xs text-muted-foreground">{p.frontmatter.description}</p>}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Licence</dt><dd>{p.frontmatter.license ?? p.repo.license ?? "None stated"}</dd>
        <dt className="text-muted-foreground">Stars</dt><dd className="inline-flex items-center gap-1 font-mono tabular-nums"><StarIcon className="size-3" />{p.repo.stars != null ? fmtK(p.repo.stars) : "?"}</dd>
        <dt className="text-muted-foreground">Files</dt><dd className="font-mono tabular-nums">{p.files.length} · {fmtSize(total)}</dd>
        <dt className="text-muted-foreground">Goes to</dt><dd className="truncate font-mono" title={`.claude/skills/${p.skill}, .agents/skills/${p.skill}`}>.claude/skills/{p.skill}</dd>
      </dl>

      <ul className="grid gap-1.5 text-xs">
        {p.flags.hooks && <Warn>Declares hooks: commands that run on their own when the skill is active.</Warn>}
        {p.flags.scripts.length > 0 && <Warn>Ships {p.flags.scripts.length} script{p.flags.scripts.length === 1 ? "" : "s"} the agent may run.</Warn>}
        {p.flags.autoInvoke && <li className="text-muted-foreground">Can start by itself in your other agent sessions when a request matches its description.</li>}
        {p.repo.archived && <Warn>The repository is archived.</Warn>}
        {p.problems.map((x) => <Warn key={x}>{x}</Warn>)}
      </ul>

      <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground underline-offset-4 hover:underline">Read SKILL.md</CollapsibleTrigger>
        <CollapsibleContent>
          <Markdown text={p.skillMd} className="mt-2 max-h-80 overflow-y-auto rounded-md border p-3 text-xs" />
        </CollapsibleContent>
      </Collapsible>
      <Collapsible>
        <CollapsibleTrigger className="text-xs text-muted-foreground underline-offset-4 hover:underline">All {p.files.length} files</CollapsibleTrigger>
        <CollapsibleContent>
          <ul className="mt-2 max-h-60 overflow-y-auto rounded-md border p-2 font-mono text-[11px]">
            {p.files.map((f) => (
              <li key={f.path} className={cn("flex gap-2", f.flags.length > 0 && "text-amber-700 dark:text-amber-400")}>
                <span className="min-w-0 flex-1 truncate" title={f.path}>{f.path}</span>
                <span className="tabular-nums text-muted-foreground">{fmtSize(f.size)}</span>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>

      {state !== "done" && (
        <>
          {runsCode && p.problems.length === 0 && (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              I've looked at it and trust this skill to run code on my computer.
            </label>
          )}
          <Button size="sm" disabled={disabled || state === "installing" || p.problems.length > 0 || (runsCode && !agreed)} onClick={install}>
            {state === "installing" ? <Spinner className="size-3.5" /> : <DownloadIcon />} Install into project
          </Button>
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </>
      )}
      {state === "done" && (
        <div className="grid gap-1.5">
          <p className="text-xs text-muted-foreground">Installed. Use it for:</p>
          <div className="flex flex-wrap gap-1.5">
            <Button size="xs" variant="outline" onClick={() => onInstalled(p.skill, "interview")}>Interview</Button>
            <Button size="xs" variant="outline" onClick={() => onInstalled(p.skill, "spec")}>Spec</Button>
            <Button size="xs" variant="outline" onClick={() => onInstalled(p.skill, "addon")}>Add-on</Button>
          </div>
        </div>
      )}
    </div>
  )
}

const Warn = ({ children }: { children: React.ReactNode }) => (
  <li className="flex gap-1.5 text-amber-700 dark:text-amber-400"><AlertTriangleIcon className="mt-px size-3.5 shrink-0" />{children}</li>
)

/** Read-only list of a run's slots, for the run screen. */
export function SlotsSummary({ slots }: { slots: Slots }) {
  return (
    <div className="grid gap-3 px-4 py-4 text-sm">
      <h2 className="text-sm font-medium">Skills for this run</h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-xs">
        <dt className="text-muted-foreground">Interview</dt><dd className="truncate">{slots.interview}</dd>
        <dt className="text-muted-foreground">Spec</dt><dd className="truncate">{slots.spec}</dd>
        <dt className="text-muted-foreground">Add-ons</dt>
        <dd className="truncate">{slots.addons.length ? slots.addons.map((a) => `${a.skill} (${PHASE_LABEL[a.phase].toLowerCase()})`).join(", ") : "None"}</dd>
      </dl>
      <p className="text-xs text-muted-foreground">Fixed once the run starts. To try other skills, start a new run.</p>
    </div>
  )
}

