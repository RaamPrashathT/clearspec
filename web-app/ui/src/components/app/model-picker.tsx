import * as React from "react"
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, SearchIcon } from "lucide-react"
import { Popover } from "@base-ui/react/popover"
import { Button } from "@/components/ui/button"
import { cn } from "cn"
import type { ModelOption, Config } from "@/lib/types"
import type { AgentCaps, DeviceCaps } from "@/lib/workspace"

/** What a chat or draft will use: the agent, its model, and the effort ("" = the model's default). */
export type AgentPick = { agentId: string; model: string; effort: string }

/** A pick after checking it against the device: what will actually be used, and why it differs (if it does). */
export type Resolved = AgentPick & { agentName: string; modelName: string; note: string; ready: boolean }

const usable = (a?: AgentCaps) => Boolean(a && a.available && a.signedIn !== false)
const cap = (t: string) => (t ? `${t[0].toUpperCase()}${t.slice(1)}` : "")

/** The model's display name on a device, or the raw id when the device hasn't reported it. */
export function modelLabelOf(caps: DeviceCaps | null, agentId: string, model: string): string {
  const m = caps?.agents.find((a) => a.id === agentId)?.models.find((x) => x.id === model)
  return m?.label ?? (model || "Default model")
}

/**
 * Checks a pick against what the device can run. Uses the cached capabilities when they are known; before that, the
 * agent list from the config, so a send is never held up by the probe. A model the device doesn't have falls back to
 * the agent's default, and the note says so.
 */
export function resolvePick(pick: AgentPick, caps: DeviceCaps | null, config: Config, device: string): Resolved {
  const agents = caps?.agents ?? []
  if (!agents.length) {
    const cfg = config.agents.find((a) => a.id === pick.agentId) ?? config.agents.find((a) => a.installed) ?? config.agents[0]
    return { agentId: cfg?.id ?? pick.agentId, model: pick.model, effort: pick.effort, agentName: cfg?.name ?? "Agent", modelName: pick.model, note: "", ready: Boolean(cfg) }
  }
  const chosen = agents.find((a) => a.id === pick.agentId)
  let agent: AgentCaps | undefined = usable(chosen) ? chosen : undefined
  let note = ""
  if (pick.agentId && !usable(chosen)) {
    const fallback = agents.find(usable)
    if (fallback) note = `${chosen?.name ?? "That agent"} isn't ready on ${device}; using ${fallback.name}.`
    agent = fallback
  }
  if (!agent) agent = agents.find(usable)
  if (!agent) {
    return { agentId: pick.agentId, model: "", effort: "", agentName: chosen?.name ?? "Agent", modelName: "", note: `No agent is signed in on ${device}.`, ready: false }
  }
  const sameAgent = agent === chosen
  const has = (id: string) => agent!.models.some((m) => m.id === id)
  let model: string
  if (sameAgent && pick.model && has(pick.model)) model = pick.model
  else {
    model = agent.defaultModel && has(agent.defaultModel) ? agent.defaultModel : (agent.models[0]?.id ?? "")
    if (sameAgent && pick.model) note = `${modelLabelOf(caps, agent.id, pick.model)} isn't available on ${device}; using ${modelLabelOf(caps, agent.id, model)}.`
  }
  const m = agent.models.find((x) => x.id === model)
  const effort = m?.efforts?.includes(pick.effort) ? pick.effort : ""
  return { agentId: agent.id, model, effort, agentName: agent.name, modelName: m?.label ?? model, note, ready: true }
}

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

/**
 * One menu for every agent on the device, grouped by agent. Models with effort levels open a second view in the same
 * menu. "Make default" saves the pick to the environment. Other agents can be blocked (with a reason) while a run is busy.
 */
export function AgentModelPicker({ agents, value, onChange, blocked, onOpen, onMakeDefault, envName, disabled, checking }: {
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
  /** The device's list has not arrived yet. */
  checking?: boolean
}) {
  const [open, setOpen] = React.useState(false)
  // The model whose effort levels are showing, if any.
  const [deeper, setDeeper] = React.useState<{ agentId: string; model: string } | null>(null)

  const agent = agents.find((a) => a.id === value.agentId)
  const agentName = agent?.name ?? (value.agentId || "Agent")
  const modelLabel = agent?.models.find((m) => m.id === value.model)?.label ?? (value.model || "")
  const text = [agentName, modelLabel ? `${modelLabel}${value.effort ? ` ${cap(value.effort)}` : ""}` : ""].filter(Boolean).join(" · ")

  const commit = (p: AgentPick) => { onChange(p); setOpen(false); setDeeper(null) }
  const choose = (a: AgentCaps, m: AgentCaps["models"][number]) => {
    if (m.efforts?.length) return setDeeper({ agentId: a.id, model: m.id })
    commit({ agentId: a.id, model: m.id, effort: "" })
  }
  const deepModel = deeper ? agents.find((a) => a.id === deeper.agentId)?.models.find((m) => m.id === deeper.model) : undefined

  return (
    <Popover.Root open={open} onOpenChange={(o) => { setOpen(o); if (o) onOpen?.(); else setDeeper(null) }}>
      <Popover.Trigger
        render={<Button type="button" variant="ghost" className="max-w-72 text-muted-foreground" disabled={disabled} title={blocked} />}
        aria-label="Agent and model"
      >
        <span className="truncate">{text || (checking ? "Checking agents…" : "Choose an agent")}</span> <ChevronDownIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={4} className="isolate z-50">
          <Popover.Popup className="flex max-h-96 w-64 flex-col gap-1 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-float-lg outline-none">
            {deepModel && deeper ? (
              <div role="listbox" aria-label={`Effort for ${deepModel.label}`} className="grid">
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
                      className={cn("flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-start text-sm hover:bg-muted", on && "text-primary-ink")}
                    >
                      {e ? cap(e) : "Default"} {on && <CheckIcon className="size-4" />}
                    </button>
                  )
                })}
              </div>
            ) : (
              <>
                {agents.length === 0 && (
                  <p className="px-2 py-3 text-sm text-muted-foreground">{checking ? "Checking agents…" : "No agents found on this device."}</p>
                )}
                {agents.map((a) => {
                  const notReady = !a.available || a.signedIn === false
                  return (
                    <div key={a.id} role="group" aria-label={a.name} className="grid">
                      <div className="flex h-8 items-center justify-between gap-2 px-2 text-xs font-medium text-muted-foreground">
                        <span>{a.name}</span>
                        {notReady && <span className="font-normal">Not signed in</span>}
                      </div>
                      {a.models.map((m) => {
                        const isCurrent = a.id === value.agentId && m.id === value.model
                        const off = notReady || Boolean(blocked && a.id !== value.agentId)
                        return (
                          <button
                            key={m.id} type="button" role="option" aria-selected={isCurrent} disabled={off}
                            title={off ? (notReady ? "Not signed in" : blocked) : undefined}
                            onClick={() => choose(a, m)}
                            className={cn("flex h-8 w-full items-center justify-between gap-2 rounded-md px-2 text-start text-sm hover:bg-muted disabled:opacity-50 disabled:hover:bg-transparent", isCurrent && "text-primary-ink")}
                          >
                            <span className="truncate">{m.label}</span>
                            <span className="flex shrink-0 items-center gap-1">
                              {isCurrent && <CheckIcon className="size-4" />}
                              {m.efforts?.length ? <ChevronRightIcon className="size-4 text-muted-foreground" /> : null}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  )
                })}
                {onMakeDefault && envName && (
                  <>
                    <div className="my-1 h-px bg-border" aria-hidden="true" />
                    <button
                      type="button" className="flex h-8 w-full items-center rounded-md px-2 text-start text-sm hover:bg-muted"
                      onClick={() => { onMakeDefault(value); setOpen(false) }}
                    >
                      Make default for {envName}
                    </button>
                  </>
                )}
              </>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
