import * as React from "react"
import { cn } from "cn"
import { AlertTriangleIcon, ArrowLeftIcon, DownloadIcon, ExternalLinkIcon, PlusIcon, SearchIcon, StarIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Spinner } from "@/components/ui/spinner"
import { Markdown } from "@/components/app/markdown"
import type { SkillCommand } from "@/components/app/composer"
import { api, fmtK, fmtSize } from "@/lib/api"
import { matchesSkill } from "@/lib/skill-match"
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
 * On the draft page: which skill runs the interview and the spec, add-on skills, and a search that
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
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex min-h-0 flex-1 flex-col gap-6">
        {!list && !error && <p className="inline-flex items-center gap-2 text-xs text-muted-foreground"><Spinner className="size-4" /> Reading the project's skills…</p>}
        {error && <p role="alert" className="text-xs text-destructive">Couldn't read the project's skills: {error}</p>}

        {list && current && (
          <section className="grid shrink-0 gap-4" aria-label="Slots">
            <SlotPicker label="Interview" step={1} value={current.interview} options={interviewOpts} disabled={disabled}
              onChange={(v) => set({ interview: v })} isDefault={current.interview === list.defaults.interview} description={describe(current.interview)} />
            <SlotPicker label="Spec" step={2} value={current.spec} options={specOpts} disabled={disabled}
              onChange={(v) => set({ spec: v })} isDefault={current.spec === list.defaults.spec} description={describe(current.spec)} />

            <div className="grid gap-2">
              <span className="text-xs font-medium text-muted-foreground">Add-ons</span>
              {current.addons.length === 0 && <p className="text-xs text-muted-foreground" title="Add-ons guide a step, for example a design skill for the mockups.">None</p>}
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
                  <Button size="icon-sm" variant="outline" aria-label={`Remove ${a.skill}`} disabled={disabled} onClick={() => set({ addons: current.addons.filter((x) => x.skill !== a.skill) })}><XIcon /></Button>
                </div>
              ))}
              {addonOpts.length > 0 && (
                <Select items={addonOpts.map((o) => ({ value: o.value, label: o.label }))} value={null} disabled={disabled} onValueChange={(v) => v && addAddon(String(v))}>
                  <SelectTrigger size="sm" aria-label="Add an add-on skill" className="w-full"><PlusIcon className="size-4" /><SelectValue placeholder="Add an add-on" /></SelectTrigger>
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
          local={[...interviewOpts, ...addonOpts].map((o) => ({ name: o.value, description: o.description }))}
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

function SlotPicker({ label, step, value, options, onChange, isDefault, description, disabled }: {
  label: string; step: number; value: string; options: Option[]; onChange: (v: string) => void; isDefault: boolean; description: string; disabled?: boolean
}) {
  return (
    <div className="grid gap-1.5">
      <span className="flex items-center gap-2 text-xs font-medium text-muted-foreground">{step} · {label}{isDefault && <span className="font-normal">(default)</span>}</span>
      <Select items={options.map((o) => ({ value: o.value, label: o.label }))} value={value} disabled={disabled} onValueChange={(v) => v && onChange(String(v))}>
        <SelectTrigger size="sm" aria-label={`${label} skill`} title={description || undefined} className="w-full"><SelectValue /></SelectTrigger>
        <SelectContent>
          {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  )
}

type Use = "interview" | "spec" | "addon" | null

/** Search skills.sh, or list a repo's skills for `owner/repo` and GitHub URLs; preview one; install it. */
function SkillSearch({ call, projectDir, installed, local, onInstalled, disabled }: {
  call: <T>(action: string, body: unknown) => Promise<T>
  projectDir: string
  installed: Set<string>
  /** Skills already on the computer or in the project. They match loosely and show first. */
  local: { name: string; description: string }[]
  onInstalled: (name: string, use: Use) => Promise<void>
  disabled?: boolean
}) {
  const [q, setQ] = React.useState("")
  const term = q.trim()
  // Every result seen so far in this search box. skills.sh matches words, not squashed text ("ihaveadhd" finds
  // nothing), so the list is kept and filtered loosely here instead of being replaced by each new answer.
  const [cache, setCache] = React.useState<SkillHit[]>([])
  const [doneFor, setDoneFor] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const [preview, setPreview] = React.useState<SkillPreview | null>(null)
  const [loadingPreview, setLoadingPreview] = React.useState("")
  const localHits = term ? local.filter((s) => matchesSkill(s.name, term)) : []
  const shown = term ? cache.filter((h) => matchesSkill(`${h.skill} ${h.name}`, term)) : []
  // The highlighted result. Typing puts it back on the top result; the arrow keys move it.
  const [active, setActive] = React.useState(0)
  const cur = Math.min(active, Math.max(shown.length - 1, 0))
  React.useEffect(() => {
    document.getElementById(`skill-hit-${cur}`)?.scrollIntoView({ block: "nearest" })
  }, [cur])

  // Searches as the developer types: 350 ms after the last key, and only when the last search is still wanted.
  React.useEffect(() => {
    if (term.length < 2) { setBusy(false); setError(""); return }
    let off = false
    const t = setTimeout(async () => {
      setBusy(true); setError("")
      try {
        const r = await call<{ results: SkillHit[] }>("skills-search", { q: term })
        if (!off) setCache((prev) => {
          const seen = new Set(prev.map((h) => `${h.source}/${h.skill}`))
          return [...prev, ...r.results.filter((h) => !seen.has(`${h.source}/${h.skill}`))].slice(-300)
        })
      }
      catch (err) { if (!off) setError((err as Error).message) }
      finally { if (!off) { setBusy(false); setDoneFor(term) } }
    }, 350)
    return () => { off = true; clearTimeout(t) }
  }, [term, call])

  async function open(h: SkillHit) {
    setLoadingPreview(`${h.source}/${h.skill}`); setError("")
    try { setPreview(await call<SkillPreview>("skills-preview", { source: h.source, skill: h.skill, ref: h.ref, folder: h.folder })) }
    catch (err) { setError((err as Error).message) }
    finally { setLoadingPreview("") }
  }

  if (preview) {
    return (
      <section className="flex min-h-0 flex-1 flex-col gap-3 border-t pt-4" aria-label="Skill preview">
        <Button size="xs" variant="outline" className="shrink-0 justify-self-start" onClick={() => { setPreview(null); setQ(term) }}><ArrowLeftIcon /> Results</Button>
        <PreviewCard p={preview} installed={installed.has(preview.skill)} call={call} projectDir={projectDir} onInstalled={onInstalled} disabled={disabled} />
      </section>
    )
  }

  return (
    <section className="skill-find flex min-h-0 flex-1 flex-col gap-3 border-t pt-4" aria-label="Find skills">
      <form onSubmit={(e) => e.preventDefault()} className="grid gap-1.5">
        <label htmlFor="skill-search" className="skill-heading text-xs font-medium text-muted-foreground">Find more skills</label>
        <div className="relative">
          <Input
            id="skill-search" value={q} placeholder="Search skills, or owner/repo" className="h-8 pe-8"
            role="combobox" aria-expanded={shown.length > 0} aria-controls="skill-hits"
            aria-activedescendant={shown.length ? `skill-hit-${cur}` : undefined}
            onChange={(e) => { setQ(e.target.value); setActive(0) }}
            onKeyDown={(e) => {
              if (!shown.length) return
              if (e.key === "ArrowDown") { e.preventDefault(); setActive(Math.min(cur + 1, shown.length - 1)) }
              else if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(cur - 1, 0)) }
              else if (e.key === "Enter") {
                e.preventDefault()
                const h = shown[cur]
                if (h && /^[\w.-]+\/[\w.-]+$/.test(h.source)) open(h)
              }
            }}
          />
          <span className="pointer-events-none absolute inset-y-0 end-2 grid place-items-center text-muted-foreground">{busy ? <Spinner className="size-4" /> : <SearchIcon className="size-4" />}</span>
        </div>
        <p className="text-xs text-muted-foreground">Search the public skills directory, or paste a GitHub link.</p>
      </form>
      <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pe-1">
      {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      {localHits.length > 0 && (
        <ul className="grid gap-1" aria-label="Already here">
          {localHits.map((s) => (
            <li key={s.name} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm">
              <span className="min-w-0 flex-1 truncate">{s.name}</span>
              <span className="text-xs text-ok">Installed</span>
            </li>
          ))}
        </ul>
      )}
      {term.trim().length >= 2 && doneFor === term && !busy && shown.length === 0 && localHits.length === 0 && <p className="text-xs text-muted-foreground">No skills found. Try other words, or paste the repo.</p>}
      {shown.length > 0 && (
        <ul id="skill-hits" role="listbox" aria-label="Skills found" className="grid gap-1">
          {shown.map((h, i) => {
            const key = `${h.source}/${h.skill}`
            const github = /^[\w.-]+\/[\w.-]+$/.test(h.source)
            return (
              <li key={key} id={`skill-hit-${i}`} role="option" aria-selected={i === cur}>
                <button type="button" tabIndex={-1} disabled={!github || Boolean(loadingPreview)} onClick={() => open(h)} onMouseEnter={() => setActive(i)}
                  className={cn("grid w-full gap-0.5 rounded-md px-2 py-1.5 text-start disabled:cursor-default disabled:opacity-60", i === cur && "bg-muted")}
                  title={github ? "Preview before installing" : "Not on GitHub: install it with npx skills add"}>
                  <span className="flex items-center gap-2 text-sm">
                    <span className="min-w-0 flex-1 truncate">{h.name}</span>
                    {loadingPreview === key && <Spinner className="size-4" />}
                    {installed.has(h.skill) && <span className="text-xs font-normal text-ok">Installed</span>}
                    {h.installs != null && <span className="font-mono text-xs tabular-nums text-muted-foreground">{fmtK(h.installs)}</span>}
                  </span>
                  <span className="truncate text-xs text-muted-foreground">{h.source}{h.description ? ` · ${h.description}` : ""}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      </div>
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
    <div className="flex min-h-0 flex-1 flex-col">
    <div className="grid min-h-0 flex-1 content-start gap-3 overflow-y-auto pe-1">
      <div className="grid gap-1">
        <h3 className="text-sm font-medium">{p.skill}</h3>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          {p.source} · <span className="font-mono">{p.sha.slice(0, 7)}</span> <ExternalLinkIcon className="size-4" />
        </a>
        {p.frontmatter.description && <p className="line-clamp-4 text-xs text-muted-foreground">{p.frontmatter.description}</p>}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">Licence</dt><dd>{p.frontmatter.license ?? p.repo.license ?? "None stated"}</dd>
        <dt className="text-muted-foreground">Stars</dt><dd className="inline-flex items-center gap-1 font-mono tabular-nums"><StarIcon className="size-4" />{p.repo.stars != null ? fmtK(p.repo.stars) : "?"}</dd>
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
          <ul className="mt-2 max-h-60 overflow-y-auto rounded-md border p-2 font-mono text-xs">
            {p.files.map((f) => (
              <li key={f.path} className={cn("flex gap-2", f.flags.length > 0 && "text-warn")}>
                <span className="min-w-0 flex-1 truncate" title={f.path}>{f.path}</span>
                <span className="tabular-nums text-muted-foreground">{fmtSize(f.size)}</span>
              </li>
            ))}
          </ul>
        </CollapsibleContent>
      </Collapsible>

    </div>
      <div className="grid shrink-0 content-start gap-2 border-t pt-3 pb-8">
      {state !== "done" && (
        <>
          {runsCode && p.problems.length === 0 && (
            <label className="flex items-start gap-2 text-xs">
              <input type="checkbox" className="mt-0.5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
              I've looked at it and trust this skill to run code on my computer.
            </label>
          )}
          <Button size="sm" className="w-full" disabled={disabled || state === "installing" || p.problems.length > 0 || (runsCode && !agreed)} onClick={install}>
            {state === "installing" ? <Spinner className="size-4" /> : <DownloadIcon />} Install into project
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
    </div>
  )
}

const Warn = ({ children }: { children: React.ReactNode }) => (
  <li className="flex gap-1.5 text-warn"><AlertTriangleIcon className="mt-0.5 size-4 shrink-0" />{children}</li>
)

/** The right sidebar both run screens share. On narrow screens it sits under the page, or is left out. */
export function SkillsSidebar({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <aside aria-label="Skills for this run" className={cn("app-inspector w-full shrink-0 content-start gap-3 border-t p-3 lg:flex lg:w-88 lg:flex-col lg:overflow-hidden lg:border-s lg:border-t-0", className ?? "grid")}>
      <h2 className="shrink-0 text-sm font-semibold">Skills for this run</h2>
      <div className="flex min-h-0 flex-1 flex-col gap-3">
      {children}
      </div>
    </aside>
  )
}

/**
 * The run screen's skills: what each step uses, and adding any skill at any time. An added skill is recorded on the run
 * and the agent is told to read it from then on. Older runs that didn't record their skills can still add them.
 */
export function RunSkills({ runId, connectorId, projectDir, slots, disabled }: {
  runId: string
  connectorId?: string
  projectDir: string
  slots?: Slots | null
  disabled?: boolean
}) {
  const [list, setList] = React.useState<SkillsList | null>(null)
  const [pick, setPick] = React.useState<string | null>(null)
  // Interview is the step a run is in most while skills are being added; the developer can still pick another.
  const [phase, setPhase] = React.useState<SlotPhase>("interview")
  const [typed, setTyped] = React.useState("")
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const call = React.useCallback(<T,>(action: string, body: unknown) => api<T>(`/api/connectors/${connectorId}/${action}`, body), [connectorId])
  const refresh = React.useCallback(() => {
    if (!connectorId) return Promise.resolve(null)
    return call<SkillsList>("skills-list", { projectDir }).then((l) => { setList(l); return l }).catch((e: Error) => { setError(e.message); return null })
  }, [call, connectorId, projectDir])
  React.useEffect(() => { refresh() }, [refresh])

  const used = new Set([slots?.interview, slots?.spec, ...(slots?.addons ?? []).map((a) => a.skill)].filter(Boolean))
  const choices = options(list, HINT.addon).filter((o) => !used.has(o.value))

  async function add(skill: string, to: SlotPhase) {
    setBusy(true); setError("")
    try { await api(`/api/sessions/${runId}/skill`, { skill, phase: to }); setPick(null); setTyped("") }
    catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }

  const phaseItems = (Object.keys(PHASE_LABEL) as SlotPhase[]).map((p) => ({ value: p, label: `For ${PHASE_LABEL[p].toLowerCase()}` }))
  const skill = connectorId ? pick : typed.trim()

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <dl className="skill-stages grid shrink-0 gap-3">
        {slots?.interview && <div className="grid gap-0.5"><dt className="text-xs font-medium text-muted-foreground">1 · Interview</dt><dd className="font-mono text-[13px]">{slots.interview}</dd></div>}
        {slots?.spec && <div className="grid gap-0.5"><dt className="text-xs font-medium text-muted-foreground">2 · Spec</dt><dd className="font-mono text-[13px]">{slots.spec}</dd></div>}
        <div className="grid gap-0.5">
          <dt className="text-xs font-medium text-muted-foreground">Add-ons</dt>
          {slots?.addons.length
            ? slots.addons.map((a) => <dd key={a.skill} className="flex gap-2"><span className="font-mono text-[13px] [overflow-wrap:anywhere]">{a.skill}</span><span className="text-xs text-muted-foreground">{PHASE_LABEL[a.phase].toLowerCase()}</span></dd>)
            : <dd className="text-muted-foreground">None</dd>}
        </div>
      </dl>

      <section className="grid shrink-0 gap-2" aria-label="Add a skill">
        <span className="skill-heading text-xs font-medium text-muted-foreground">Add a skill to this run</span>
        {connectorId ? (
          <Select items={choices.map((o) => ({ value: o.value, label: o.label }))} value={pick} disabled={disabled || busy || !list} onValueChange={(v) => setPick(v ? String(v) : null)}>
            <SelectTrigger size="sm" aria-label="Skill to add" className="w-full"><PlusIcon className="size-4" /><SelectValue placeholder={list ? "Pick a skill" : "Reading the project's skills…"} /></SelectTrigger>
            <SelectContent>{choices.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}</SelectContent>
          </Select>
        ) : (
          <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Skill name, e.g. impeccable" aria-label="Skill name" className="h-8" />
        )}
        <div className="flex gap-1.5">
          <Select items={phaseItems} value={phase} disabled={disabled || busy} onValueChange={(v) => v && setPhase(v as SlotPhase)}>
            <SelectTrigger size="sm" aria-label="Which step it guides" className="min-w-0 flex-1"><SelectValue /></SelectTrigger>
            <SelectContent>{phaseItems.map((p) => <SelectItem key={p.value} value={p.value}>{p.label}</SelectItem>)}</SelectContent>
          </Select>
          <Button size="sm" className="skill-add h-8" disabled={disabled || busy || !skill} onClick={() => skill && add(skill, phase)}>{busy ? <Spinner className="size-4" /> : <PlusIcon />} Add</Button>
        </div>
        {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
      </section>

      {connectorId && (
        <SkillSearch
          call={call} projectDir={projectDir} installed={new Set(list?.installed.map((x) => x.name) ?? [])} disabled={disabled}
          local={options(list, HINT.addon).map((o) => ({ name: o.value, description: o.description }))}
          onInstalled={async (name, use) => {
            await refresh()
            await add(name, use === "interview" ? "interview" : use === "spec" ? "spec" : phase)
          }}
        />
      )}
    </div>
  )
}

/** The skills the "/" picker offers: the project's installed skills first, then the bundled ones. */
export function useSkillCommands(connectorId: string | undefined, projectDir: string, computerName?: string): SkillCommand[] {
  const [list, setList] = React.useState<SkillsList | null>(null)
  React.useEffect(() => {
    let off = false
    // Runs started before the computer id was recorded only know its name ("Your computer: <name>").
    const byId = async () => {
      if (connectorId) return connectorId
      if (!computerName) return null
      const all = await api<{ id: string; name: string }[]>("/api/connectors")
      return all.find((c) => c.name === computerName)?.id ?? null
    }
    byId()
      .then((id) => (id ? api<SkillsList>(`/api/connectors/${id}/skills-list`, { projectDir }) : null))
      .then((l) => { if (!off && l) setList(l) })
      .catch(() => {})
    return () => { off = true }
  }, [connectorId, projectDir, computerName])
  return React.useMemo(() => {
    if (!list) return []
    const seen = new Map<string, SkillCommand>()
    for (const s of list.installed) seen.set(s.name, { name: s.name, description: s.description })
    for (const n of list.bundled) if (!seen.has(n)) seen.set(n, { name: n, description: "Bundled with clearspec" })
    return [...seen.values()]
  }, [list])
}
