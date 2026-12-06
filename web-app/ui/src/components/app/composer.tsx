import * as React from "react"
import { ArrowUpIcon, ChevronDownIcon, PlusIcon, SlidersHorizontalIcon, SquareIcon, XIcon } from "lucide-react"
import { Popover } from "@base-ui/react/popover"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { ModelPicker } from "@/components/app/model-picker"
import { ATTACH_TYPES, checkAttachments, fmtSize } from "@/lib/api"
import type { ModelOption } from "@/lib/types"
import { matchesSkill, skillRank } from "@/lib/skill-match"

export type ComposerProps = {
  placeholder: string
  sendLabel: string
  onSend: (text: string, files: File[]) => unknown
  disabled?: boolean
  value?: string
  onValueChange?: (v: string) => void
  models?: ModelOption[] | null
  modelsLoading?: boolean
  model?: string
  onModelChange?: (v: string) => void
  efforts?: string[] | null
  effort?: string
  onEffortChange?: (v: string) => void
  budget?: string
  onBudgetChange?: (v: string) => void
  /** The agent is working: like a chat, nothing can be sent until it finishes or is stopped; Send becomes Stop. */
  running?: boolean
  onStop?: () => void
  /** Lines the text box starts with. Replies start at one; the idea box on the setup flow is taller. */
  rows?: number
  /** The agent finished its turn: a Continue button asks it to keep going without typing anything. */
  onContinue?: () => void
  /** Skills the "/" picker offers. Picked ones are named in the message so the agent reads them. */
  commands?: SkillCommand[]
  /** Told how many files are attached, so a draft can remember that files were there. */
  onFilesChange?: (count: number) => void
}

export type SkillCommand = { name: string; description: string }

/** The "/word" being typed at the caret, when it starts a word: at the start, or after a space or new line. */
function slashAt(text: string, caret: number): { start: number; query: string } | null {
  // Spaces are allowed inside the word so "/i have adhd" keeps the list open.
  const m = /(^|\s)\/([A-Za-z0-9._ -]{0,40})$/.exec(text.slice(0, caret))
  return m ? { start: caret - m[2].length - 1, query: m[2] } : null
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")

const SKILL_NOTE = /^Use the [A-Za-z0-9._-]+ skill for this message: .*$/

/** Each "/skill" in the message gets a line saying where its instructions are, so the agent reads it for this message. */
export function addSkillNotes(text: string, commands: SkillCommand[] = []) {
  const used = commands.filter((c) => new RegExp(`(^|\\s)/${escapeRe(c.name)}(?=$|\\s|[.,!?;:])`).test(text))
  return used.length
    ? `${text}\n\n${used.map((c) => `Use the ${c.name} skill for this message: read .claude/skills/${c.name}/SKILL.md (or .agents/skills/${c.name}/SKILL.md) and follow it.`).join("\n")}`
    : text
}

/** The message as the developer typed it, without those lines. */
export const stripSkillNotes = (text: string) => text.split("\n").filter((l) => !SKILL_NOTE.test(l)).join("\n").trimEnd()

export function Composer(p: ComposerProps) {
  const [own, setOwn] = React.useState("")
  const value = p.value ?? own
  const setValue = p.onValueChange ?? setOwn
  const ref = React.useRef<HTMLTextAreaElement>(null)
  const picker = React.useRef<HTMLInputElement>(null)
  const [files, setFiles] = React.useState<File[]>([])
  const [fileError, setFileError] = React.useState("")
  // The "/" picker: where the typed "/word" starts, and which row is highlighted.
  const [menu, setMenu] = React.useState<{ start: number; query: string } | null>(null)
  const [active, setActive] = React.useState(0)
  const q = menu?.query ?? ""
  const matches = menu && p.commands
    ? p.commands
        .filter((c) => matchesSkill(c.name, q))
        .sort((a, b) => skillRank(a.name, q) - skillRank(b.name, q) || a.name.localeCompare(b.name))
        .slice(0, 8)
    : []
  const open = matches.length > 0
  const cur = matches[Math.min(active, matches.length - 1)]

  const pick = (name: string) => {
    if (!menu) return
    const caret = ref.current?.selectionStart ?? value.length
    const next = `${value.slice(0, menu.start)}/${name} ${value.slice(caret)}`
    const at = menu.start + name.length + 2
    setValue(next)
    setMenu(null)
    requestAnimationFrame(() => { ref.current?.focus(); ref.current?.setSelectionRange(at, at) })
  }

  const addFiles = (picked: FileList | null) => {
    if (!picked?.length) return
    const next = [...files, ...Array.from(picked)]
    const why = checkAttachments(next)
    setFileError(why)
    if (!why) setFiles(next)
    if (picker.current) picker.current.value = ""
  }
  React.useEffect(() => { ref.current?.focus() }, [])
  React.useEffect(() => { p.onFilesChange?.(files.length) }, [files.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const submit = async () => {
    const text = value.trim()
    if (!text || p.disabled || p.running) return
    const sendText = addSkillNotes(text, p.commands)
    const sent = files
    setValue("")
    setFiles([])
    setFileError("")
    setMenu(null)
    // A send that answers false didn't go through: the text and files go back in the box.
    if ((await p.onSend(sendText, sent)) === false) {
      setValue(text)
      setFiles(sent)
    }
  }

  return (
    <form className="relative grid w-full min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5" onSubmit={(e) => { e.preventDefault(); submit() }}>
      {open && (
        <ul role="listbox" aria-label="Skills" className="absolute inset-x-0 bottom-full z-20 mb-2 grid max-h-64 overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-float-lg">
          {matches.map((c) => (
            <li
              key={c.name} role="option" aria-selected={c === cur}
              onMouseDown={(e) => { e.preventDefault(); pick(c.name) }}
              onMouseEnter={() => setActive(matches.indexOf(c))}
              className={cn("flex min-w-0 cursor-pointer items-baseline gap-3 rounded-md px-2.5 py-1.5 text-sm", c === cur && "bg-muted")}
            >
              <span className="shrink-0 font-mono text-[13px]">/{c.name}</span>
              <span className="min-w-0 truncate text-xs text-muted-foreground">{c.description}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="composer-box rounded-2xl border border-input bg-card p-1.5 transition-colors focus-within:border-muted-foreground/48 dark:bg-secondary">
        {(files.length > 0 || fileError) && (
          <div className="flex flex-wrap items-center gap-2 px-1 pb-1.5">
            {files.map((f, i) => (
              <span key={`${f.name}-${i}`} className="inline-flex h-7 items-center gap-2 rounded-lg bg-muted ps-2 pe-0.5 text-[13px]">
                <span className="max-w-40 truncate">{f.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{fmtSize(f.size)}</span>
                <button type="button" aria-label={`Remove ${f.name}`} className="grid size-6 place-items-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground" onClick={() => setFiles(files.filter((_, k) => k !== i))}><XIcon className="size-3" /></button>
              </span>
            ))}
            {fileError && <span role="alert" className="text-[13px] text-destructive">{fileError}</span>}
          </div>
        )}
        {!p.running && p.onContinue && !value.trim() && files.length === 0 && (
          <div className="flex items-center justify-between gap-2 px-1 text-sm text-muted-foreground">
            <span>The agent paused.</span>
            <Button type="button" size="sm" variant="outline" disabled={p.disabled} onClick={p.onContinue}>Continue</Button>
          </div>
        )}
        {/* One line high until the text needs more; the buttons stay on the last line. */}
        <div className="composer-row flex items-end gap-1">
          <input ref={picker} type="file" multiple hidden accept={ATTACH_TYPES.join(",")} onChange={(e) => addFiles(e.target.files)} />
          <Button type="button" size="icon" variant="ghost" aria-label="Attach files" title="Attach files (png, jpg, pdf, md, txt, csv; up to 5, 6 MB each)" disabled={p.disabled} onClick={() => picker.current?.click()}>
            <PlusIcon className="size-5" />
          </Button>
          <Textarea
            ref={ref}
            value={value}
            onChange={(e) => {
              setValue(e.target.value)
              setMenu(slashAt(e.target.value, e.target.selectionStart))
              setActive(0)
            }}
            onKeyDown={(e) => {
              if (open && cur) {
                if (e.key === "ArrowDown") { e.preventDefault(); setActive((i) => (i + 1) % matches.length); return }
                if (e.key === "ArrowUp") { e.preventDefault(); setActive((i) => (i - 1 + matches.length) % matches.length); return }
                if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); pick(cur.name); return }
                if (e.key === "Escape") { e.preventDefault(); setMenu(null); return }
              }
              if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (!p.running) submit() }
            }}
            onBlur={() => setMenu(null)}
            placeholder={p.placeholder}
            aria-label={p.placeholder}
            rows={p.rows ?? 1}
            className={cn("max-h-60 min-h-8 min-w-0 flex-1 resize-none border-0 bg-transparent px-1 py-1.5 text-sm leading-5 [overflow-wrap:anywhere] focus-visible:border-0 focus-visible:shadow-none", (p.rows ?? 1) > 1 && "max-h-80 min-h-28")}
          />
          {/* Send stays in one place. Continue is its own labelled choice above, so it never sends by accident. */}
          {!p.running && (
            <Button type="submit" size="icon" variant={value.trim() ? "default" : "ghost"} aria-label={p.sendLabel} title={`${p.sendLabel} (Enter). Shift+Enter for a new line.`} disabled={p.disabled || !value.trim()}>
              <ArrowUpIcon />
            </Button>
          )}
          {p.onStop && p.running && (
            <Button type="button" variant="outline" size="icon" onClick={p.onStop} aria-label="Stop the agent" title="Stop the agent (you can send once it stops)">
              <SquareIcon className="fill-current" />
            </Button>
          )}
        </div>
      </div>
      {(p.modelsLoading || (p.onModelChange && (p.models ?? []).length > 0) || (p.efforts?.length && p.onEffortChange) || p.onBudgetChange) ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {p.modelsLoading && (
            <span className="inline-flex h-8 items-center gap-2 px-2 text-sm text-muted-foreground"><Spinner className="size-4" /> Loading models…</span>
          )}
          {!p.modelsLoading && (p.models ?? []).length > 0 && p.onModelChange && (
            <ModelPicker models={p.models ?? []} value={p.model ?? ""} onChange={p.onModelChange} />
          )}
          {((p.efforts && p.efforts.length > 0 && p.onEffortChange) || p.onBudgetChange) && <RunSettings {...p} />}
        </div>
      ) : null}
    </form>
  )
}

/** Effort and the cost limit behind one button, so the composer row stays short: "Medium effort · no limit". */
function RunSettings(p: ComposerProps) {
  const efforts = p.onEffortChange ? p.efforts ?? [] : []
  const cap = (t: string) => `${t[0].toUpperCase()}${t.slice(1)}`
  const budget = Number(p.budget) > 0 ? `$${Number(p.budget)} limit` : "no limit"
  const effort = p.effort ? `${cap(p.effort)} effort` : efforts.length ? "Default effort" : ""
  const choice = (on: boolean) => cn("h-8 rounded-md border px-2.5 text-sm", on ? "border-primary bg-primary-soft text-primary-ink" : "border-input hover:bg-muted")
  return (
    <Popover.Root>
      <Popover.Trigger render={<Button type="button" variant="outline" className="text-muted-foreground" />} aria-label="Effort and cost limit">
        <SlidersHorizontalIcon /> {[effort, p.onBudgetChange ? budget : ""].filter(Boolean).join(" · ")} <ChevronDownIcon />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} className="isolate z-50">
          <Popover.Popup className="grid w-64 gap-4 rounded-lg border bg-popover p-3 text-popover-foreground shadow-float-lg outline-none">
            {efforts.length > 0 && (
              <div role="group" aria-label="Effort" className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">Effort</span>
                <div className="flex flex-wrap gap-1.5">
                  {["", ...efforts].map((e) => (
                    <button key={e || "default"} type="button" aria-pressed={(p.effort ?? "") === e} className={choice((p.effort ?? "") === e)} onClick={() => p.onEffortChange!(e)}>
                      {e ? cap(e) : "Default"}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {p.onBudgetChange && (
              <label className="grid gap-2">
                <span className="text-xs font-medium text-muted-foreground">Cost limit (US $)</span>
                <Input
                  type="number" min={0} step={0.5} inputMode="decimal" placeholder="No limit"
                  value={p.budget ?? ""} onChange={(e) => p.onBudgetChange!(e.target.value)} className="h-8 font-mono text-xs"
                />
                <span className="text-xs text-muted-foreground">The run stops when it reaches this. Not needed on a subscription login.</span>
              </label>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
