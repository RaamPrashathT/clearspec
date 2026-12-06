import * as React from "react"
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, RefreshCwIcon, SearchIcon } from "lucide-react"
import { Popover } from "@base-ui/react/popover"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "cn"
import type { AgentPick } from "@/lib/agent-pick"
import type { ModelOption } from "@/lib/types"
import type { AgentCaps } from "@/lib/workspace"

const cap = (t: string) => (t ? `${t[0].toUpperCase()}${t.slice(1)}` : "")

const SUGGESTED_MAX = 8
const SHORT_LIST = 8 // at or below this many models: a plain list, no search

/** "claude-opus-5-5" and "claude-opus-4-8" are one family; "gpt-5.6-sol" is "gpt-sol". Version numbers are dropped. */
const family = (name: string) => name.toLowerCase().split(/[\s_-]+/).filter((t) => !/^\d+(\.\d+)*$/.test(t)).join("-") || name

/** Auto / default first, then the first (newest-listed) model of each family. */
function suggested(models: ModelOption[], current: string): ModelOption[] {
  const out: ModelOption[] = []
  const seen = new Set<string>()
  const take = (m: ModelOption) => { if (!out.includes(m)) out.push(m) }
  const auto = models.find((m) => m.value === "" || /^(auto|default)$/i.test(m.name))
  if (auto) take(auto)
  for (const m of models) {
    const f = family(m.name)
    if (seen.has(f)) continue
    seen.add(f)
    if (out.length < SUGGESTED_MAX) take(m)
  }
  const cur = models.find((m) => m.value === current)
  if (cur) take(cur)
  return out
}

/** A model dropdown that stays usable with 40+ entries: a few suggestions, search, and the full list on demand. */
export function ModelPicker({ models, value, onChange }: { models: ModelOption[]; value: string; onChange: (v: string) => void }) {
  const [open, setOpen] = React.useState(false)
  const [query, setQuery] = React.useState("")
  const [showAll, setShowAll] = React.useState(false)
  const root = React.useRef<HTMLDivElement>(null)

  React.useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false) }
    document.addEventListener("mousedown", onDown)
    document.addEventListener("keydown", onKey)
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey) }
  }, [open])

  const current = models.find((m) => m.value === value)
  const long = models.length > SHORT_LIST
  const q = query.trim().toLowerCase()
  const matches = q ? models.filter((m) => `${m.name} ${m.value}`.toLowerCase().includes(q)) : []
  const top = long ? suggested(models, value) : models
  const rest = models.filter((m) => !top.includes(m))

  const pick = (m: ModelOption) => { onChange(m.value); setOpen(false); setQuery("") }
  const Row = ({ m }: { m: ModelOption }) => (
    <button
      type="button" role="option" aria-selected={m.value === value} title={m.description} onClick={() => pick(m)}
      className={cn("flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-start text-sm hover:bg-muted", m.value === value && "bg-primary-soft text-primary-ink")}
    >
      <span className="truncate">{m.name}</span>
      {m.value === value && <CheckIcon className="size-4 shrink-0" />}
    </button>
  )

  return (
    <div ref={root} className="relative">
      <button
        type="button" aria-label="Model" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((o) => !o)}
        className="inline-flex h-8 max-w-56 items-center gap-2 rounded-lg px-3 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
      >
        <span className="truncate">{current?.name ?? "Model"}</span>
        <ChevronDownIcon className="size-4 shrink-0" />
      </button>
      {open && (
        <div role="listbox" className="absolute bottom-full left-0 z-50 mb-2 flex max-h-80 w-64 flex-col overflow-hidden rounded-xl border bg-popover text-popover-foreground shadow-float-lg">
          {long && (
            <label className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
              <SearchIcon className="size-4 text-muted-foreground" />
              <input
                autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={`Search ${models.length} models…`}
                className="h-6 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
              />
            </label>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto p-1">
            {q ? (
              matches.length ? matches.map((m) => <Row key={m.value} m={m} />) : <p className="px-2 py-3 text-sm text-muted-foreground">No model matches “{query}”.</p>
            ) : (
              <>
                {long && <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">Suggested</p>}
                {top.map((m) => <Row key={m.value} m={m} />)}
                {long && rest.length > 0 && (
                  <>
                    <button type="button" onClick={() => setShowAll((v) => !v)} className="mt-1 flex w-full items-center gap-1 rounded-md px-2 py-1.5 text-sm text-muted-foreground hover:bg-muted">
                      <ChevronDownIcon className={cn("size-3.5 transition-transform", showAll && "rotate-180")} /> All models ({models.length})
                    </button>
                    {showAll && rest.map((m) => <Row key={m.value} m={m} />)}
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

/** Agents with more models than this show the first few; the rest are behind "All models" or the search. */
const PER_AGENT = 6

const ROW = "flex min-h-8 w-full shrink-0 items-center justify-between gap-2 rounded-md px-2 text-start text-sm hover:bg-muted disabled:opacity-50 disabled:hover:bg-transparent"

/**
 * One menu for every agent on the device, grouped by agent. Models with effort levels open a second view in the same
 * menu. "Make default" saves the pick to the environment. Other agents can be blocked (with a reason) while a run is busy.
 */
export function AgentModelPicker({ agents, value, onChange, blocked, onOpen, onMakeDefault, envName, disabled, checking, problem, offline, onRecheck, fallbackName }: {
  agents: AgentCaps[]
  value: AgentPick
  onChange: (p: AgentPick) => void
  /** Why switching to another agent is not possible right now. Shown as a tooltip. */
  blocked?: string
  /** Called when the menu opens: the cached list is already shown, this asks for a fresh one. */
  onOpen?: () => void
  onMakeDefault?: (p: AgentPick) => void
  envName?: string
  disabled?: boolean
  /** The device is being asked about its agents. */
  checking?: boolean
  /** Why the last try to ask it failed. */
  problem?: string
  /** The device's name when it is offline and so can't be asked. */
  offline?: string
  onRecheck?: () => void
  /** The agent's name for the button before the device has reported it. */
  fallbackName?: string
}) {
  const [open, setOpen] = React.useState(false)
  // Other parts of the chat (e.g. the plan-limit notice) open this menu with one event.
  React.useEffect(() => {
    const onOpenEvent = () => setOpen(true)
    window.addEventListener("clearspec:open-model-picker", onOpenEvent)
    return () => window.removeEventListener("clearspec:open-model-picker", onOpenEvent)
  }, [])
  // The model whose effort levels are showing, if any.
  const [deeper, setDeeper] = React.useState<{ agentId: string; model: string } | null>(null)
  const [query, setQuery] = React.useState("")
  const [expanded, setExpanded] = React.useState<string[]>([])

  const agent = agents.find((a) => a.id === value.agentId)
  const agentName = agent?.name ?? (fallbackName || value.agentId || "Choose an agent")
  const modelLabel = agent?.models.find((m) => m.id === value.model)?.label ?? value.model
  // The button has room for the name only, not for an agent's remark about it.
  const detail = [modelLabel.replace(/\s*\(recommended\)$/i, ""), value.effort ? cap(value.effort) : ""].filter(Boolean).join(" ")

  const close = () => { setOpen(false); setDeeper(null); setQuery("") }
  const commit = (p: AgentPick) => { onChange(p); close() }
  const choose = (a: AgentCaps, m: AgentCaps["models"][number]) => {
    if (m.efforts?.length) return setDeeper({ agentId: a.id, model: m.id })
    commit({ agentId: a.id, model: m.id, effort: "" })
  }
  const deepModel = deeper ? agents.find((a) => a.id === deeper.agentId)?.models.find((m) => m.id === deeper.model) : undefined
  const searchable = agents.reduce((n, a) => n + a.models.length, 0) > PER_AGENT * 2
  const q = query.trim().toLowerCase()

  return (
    <Popover.Root open={open} onOpenChange={(o) => { if (o) { setOpen(true); onOpen?.() } else close() }}>
      <Popover.Trigger
        render={<Button type="button" variant="ghost" size="sm" className="max-w-80 text-foreground" disabled={disabled} title={blocked ?? [agentName, detail].filter(Boolean).join(" · ")} />}
        aria-label="Agent and model"
      >
        <span className="shrink-0">{agentName}</span>
        {detail && <span className="truncate font-normal text-muted-foreground">{detail}</span>}
        <ChevronDownIcon className="text-muted-foreground" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={4} className="isolate z-50">
          <Popover.Popup className="popup-motion flex max-h-[min(384px,var(--available-height))] w-72 flex-col overflow-hidden rounded-xl bg-popover text-popover-foreground shadow-float-lg outline-none">
            {searchable && !deepModel && (
              <label className="flex shrink-0 items-center gap-2 border-b px-3 py-2">
                <SearchIcon className="size-4 text-muted-foreground" aria-hidden="true" />
                <input
                  value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search models" aria-label="Search models"
                  className="h-5 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
                />
              </label>
            )}
            <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-1">
              {deepModel && deeper ? (
                <div role="listbox" aria-label={`Effort for ${deepModel.label}`} className="flex flex-col">
                  <button type="button" onClick={() => setDeeper(null)} className="flex h-8 items-center gap-1 rounded-md px-2 text-start text-sm text-muted-foreground hover:bg-muted">
                    <ChevronDownIcon className="size-4 rotate-90" /> {deepModel.label}
                  </button>
                  <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">Effort</p>
                  {["", ...(deepModel.efforts ?? [])].map((e) => {
                    const on = deeper.agentId === value.agentId && deeper.model === value.model && value.effort === e
                    return (
                      <button
                        key={e || "default"} type="button" role="option" aria-selected={on}
                        onClick={() => commit({ agentId: deeper.agentId, model: deeper.model, effort: e })}
                        className={cn(ROW, on && "text-primary-ink")}
                      >
                        {e ? cap(e) : "Default"} {on && <CheckIcon className="size-4" />}
                      </button>
                    )
                  })}
                </div>
              ) : (
                <>
                  {agents.length === 0 && !checking && (
                    <p className="px-2 py-2 text-sm text-muted-foreground">
                      {offline ? `${offline} is offline.` : "No agents found on this device."}
                    </p>
                  )}
                  {agents.map((a) => {
                    const notReady = !a.available || a.signedIn === false
                    // An agent that reports no models still runs, on whatever it picks itself.
                    const models = a.models.length || notReady ? a.models : [{ id: "", label: "Default model" }]
                    const matching = q ? models.filter((m) => `${a.name} ${m.label} ${m.id}`.toLowerCase().includes(q)) : models
                    if (q && !matching.length) return null
                    const all = Boolean(q) || expanded.includes(a.id) || matching.length <= PER_AGENT
                    const shown = all ? matching : matching.filter((m, i) => i < PER_AGENT || (a.id === value.agentId && m.id === value.model))
                    return (
                      <div key={a.id} role="group" aria-label={a.name} className="flex flex-col">
                        <div className="flex h-8 shrink-0 items-center justify-between gap-2 px-2 text-xs font-medium text-muted-foreground">
                          <span className="truncate">{a.name}</span>
                          {notReady && <span className="shrink-0 font-normal" title="Check that it is signed in on this computer.">{a.signedIn === false ? "Not signed in" : "Not ready"}</span>}
                        </div>
                        {shown.map((m) => {
                          const isCurrent = a.id === value.agentId && m.id === value.model
                          const off = notReady || Boolean(blocked && a.id !== value.agentId)
                          return (
                            <button
                              key={m.id} type="button" role="option" aria-selected={isCurrent} disabled={off}
                              title={off ? (notReady ? "Not ready" : blocked) : undefined}
                              onClick={() => choose(a, m)}
                              className={cn(ROW, isCurrent && "text-primary-ink")}
                            >
                              <span className="truncate">{m.label}</span>
                              <span className="flex shrink-0 items-center gap-1">
                                {isCurrent && <CheckIcon className="size-4" />}
                                {m.efforts?.length ? <ChevronRightIcon className="size-4 text-muted-foreground" /> : null}
                              </span>
                            </button>
                          )
                        })}
                        {!all && (
                          <button type="button" className={cn(ROW, "text-muted-foreground")} onClick={() => setExpanded((cur) => [...cur, a.id])}>
                            All {matching.length} models
                          </button>
                        )}
                      </div>
                    )
                  })}
                </>
              )}
            </div>
            {!deepModel && (
              <div className="flex shrink-0 flex-col border-t p-1">
                {problem && <p role="alert" className="px-2 py-1 text-xs text-destructive [overflow-wrap:anywhere]">{problem}</p>}
                {checking ? (
                  <p className="flex h-8 items-center gap-2 px-2 text-sm text-muted-foreground"><Spinner className="size-4" /> Checking agents…</p>
                ) : onRecheck && !offline ? (
                  <button type="button" className={cn(ROW, "justify-start")} onClick={onRecheck}><RefreshCwIcon className="size-4" /> Check again</button>
                ) : null}
                {onMakeDefault && envName && agent && (
                  <button type="button" className={cn(ROW, "justify-start")} onClick={() => { onMakeDefault(value); close() }}>
                    <CheckIcon className="size-4" /> <span className="truncate">Make default for {envName}</span>
                  </button>
                )}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
