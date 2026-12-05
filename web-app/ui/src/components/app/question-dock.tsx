import * as React from "react"
import { CheckIcon, MessageCircleQuestionIcon, SquareIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { api } from "@/lib/api"
import { isExplain, isReady, type Item } from "@/hooks/use-run"
import type { Answers, Question } from "@/lib/types"

type QuestionItem = Extract<Item, { kind: "question" }>
type ApprovalItem = Extract<Item, { kind: "approval" }>

/**
 * After sending an answer the buttons lock until the run reports it back. If that never happens (the connection died
 * just as the answer went out), unlock after 15 s so the developer can send it again instead of waiting forever.
 */
function useUnlock(locked: boolean, unlock: () => void) {
  const latest = React.useRef(unlock)
  latest.current = unlock
  React.useEffect(() => {
    if (!locked) return
    const t = setTimeout(() => latest.current(), 15_000)
    return () => clearTimeout(t)
  }, [locked])
}

/** Stops the agent's current turn, like stopping a reply in a chat; the run stays open. A square, always last in a footer. */
export function StopButton({ onStop, disabled }: { onStop: () => void; disabled?: boolean }) {
  return (
    <Button type="button" variant="outline" size="icon" aria-label="Stop the agent" title="Stop the agent" disabled={disabled} onClick={onStop}>
      <SquareIcon className="fill-current" />
    </Button>
  )
}

const NO_REPLY = "No reply from the run yet. Check your connection, then try again."

/** Why a click did nothing, shown right where it happened. */
function Problem({ text }: { text: string }) {
  return text ? <p role="alert" className="text-sm text-destructive">{text}</p> : null
}

/** True when a key press belongs to a text field other than `own` (the dock's own answer box). */
function typingElsewhere(e: KeyboardEvent, own?: HTMLElement | null) {
  const t = e.target as HTMLElement | null
  if (!t || t === own) return false
  return t.isContentEditable || Boolean(t.closest("input, textarea, select, [contenteditable='true']"))
}

/** Keys while a dock is open. The handler sees every key; it calls preventDefault on the ones it uses. */
function useKeys(active: boolean, handler: (e: KeyboardEvent) => void) {
  const latest = React.useRef(handler)
  React.useLayoutEffect(() => { latest.current = active ? handler : () => {} })
  React.useEffect(() => {
    const on = (e: KeyboardEvent) => { if (!e.metaKey && !e.ctrlKey && !e.altKey && !e.isComposing) latest.current(e) }
    window.addEventListener("keydown", on)
    return () => window.removeEventListener("keydown", on)
  }, [])
}

// ---------- one choice row ----------

/** The radio circle or checkbox square at the start of a row. */
function Mark({ on, multi }: { on: boolean; multi: boolean }) {
  return (
    <span aria-hidden="true" className={cn(
      "grid size-4 shrink-0 place-items-center border transition-colors",
      multi ? "rounded-[4px]" : "rounded-full",
      on ? (multi ? "border-primary bg-primary text-primary-foreground" : "border-[5px] border-primary") : "border-muted-foreground/64",
    )}>
      {on && multi && <CheckIcon className="size-3" strokeWidth={3} />}
    </span>
  )
}

/** The key that picks a row, at its right end. */
function Key({ n, on }: { n: number; on?: boolean }) {
  return <span aria-hidden="true" className={cn("w-4 shrink-0 text-end font-mono text-xs", on ? "text-primary" : "text-muted-foreground")}>{n}</span>
}

/** One answer: a row in the box's list. Picking only selects; it never sends. */
function Choice({ n, on, multi, label, description, note, onPick, disabled }: {
  n: number
  on: boolean
  multi: boolean
  label: string
  description?: string
  note?: string
  onPick: () => void
  disabled?: boolean
}) {
  return (
    <button
      type="button" role={multi ? "checkbox" : "radio"} aria-checked={on} aria-keyshortcuts={String(n)} disabled={disabled} onClick={onPick}
      className={cn("flex w-full items-center gap-2 px-3 py-1.5 text-start transition-colors disabled:opacity-50", on ? "bg-primary-soft" : "hover:bg-muted")}
    >
      <Mark on={on} multi={multi} />
      <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 [overflow-wrap:anywhere]">
        <span className="font-medium">{label}</span>
        {description && <span className="text-xs text-muted-foreground">{description}</span>}
      </span>
      {note && <span className="shrink-0 text-xs text-primary">{note}</span>}
      <Key n={n} on={on} />
    </button>
  )
}

function Rows({ children, ...props }: React.ComponentProps<"div">) {
  return <div {...props} className="flex flex-col divide-y">{children}</div>
}

/** The one box at the bottom that holds a question or an approval: heading, body, buttons. */
const BOX = "grid overflow-hidden rounded-lg border border-input bg-card"
const HEAD = "grid gap-0.5 border-b px-3 py-2"
const TITLE = "text-[13px] font-semibold text-pretty [overflow-wrap:anywhere]"
const FOOT = "flex flex-wrap items-center gap-2 border-t px-3 py-2"

// ---------- the question round ----------

type Draft = { pick: string[]; text: string }
const blank: Draft = { pick: [], text: "" }

type ChoiceDef = { value: string; label: string; description?: string; recommended?: boolean }

/** The numbered choices for one question: its options, with the recommended answer marked or added first. */
function choicesOf(q: Question): ChoiceDef[] {
  const rec = q.recommended?.trim()
  const opts: ChoiceDef[] = (q.options ?? []).map((o) => ({ value: o.label, label: o.label, description: o.description }))
  if (!rec) return opts
  const same = (a: string) => a.toLowerCase() === rec.toLowerCase() || rec.toLowerCase().startsWith(a.toLowerCase() + " ") || rec.toLowerCase().startsWith(a.toLowerCase() + ":") || rec.toLowerCase().startsWith(a.toLowerCase() + ".")
  const hit = opts.find((o) => same(o.label))
  if (hit) { hit.recommended = true; return opts }
  return [{ value: rec, label: rec, recommended: true }, ...opts]
}

/** What this draft sends: null when the developer left the question alone. */
function answerOf(q: Question, d: Draft): string | string[] | null {
  const text = d.text.trim()
  if (q.multiSelect) {
    const all = text ? [...d.pick, text] : d.pick
    return all.length ? all : null
  }
  return text || d.pick[0] || null
}

/**
 * One grilling round, one question at a time. Numbers pick a choice (a click only picks, it never sends), Enter moves on,
 * and the last Enter sends the whole round. Typing "explain: …" in the answer box sends what is answered so far and asks
 * the agent to stop and discuss.
 */
export function QuestionDock({ runId, item, active, onStop }: { runId: string; item: QuestionItem; active: boolean; onStop?: () => void }) {
  const [sending, setSending] = React.useState(false)
  const [problem, setProblem] = React.useState("")
  useUnlock(sending, () => { setSending(false); setProblem(NO_REPLY) })
  const total = item.questions.length
  const [drafts, setDrafts] = React.useState<Draft[]>(() => item.questions.map(() => blank))
  const [at, setAt] = React.useState(0)
  const box = React.useRef<HTMLTextAreaElement>(null)
  const ready = isReady(item.questions)

  async function send(value: Answers) {
    setSending(true)
    setProblem("")
    try { await api(`/api/sessions/${runId}/answer`, { id: item.id, value }) }
    catch (e: any) { setSending(false); setProblem(e.message) }
  }

  const q = item.questions[at]
  const d = drafts[at]
  const multi = Boolean(q.multiSelect)
  const choices = React.useMemo(() => choicesOf(q), [q])
  const patch = (p: Partial<Draft>) => setDrafts((ds) => ds.map((x, k) => (k === at ? { ...x, ...p } : x)))
  const explaining = isExplain(d.text)
  const last = at === total - 1
  const answers = item.questions.map((qq, i) => answerOf(qq, drafts[i]))

  const pick = (c: ChoiceDef) => {
    if (sending) return
    if (multi) patch({ pick: d.pick.includes(c.value) ? d.pick.filter((x) => x !== c.value) : [...d.pick, c.value] })
    else patch({ pick: [c.value], text: "" })
  }

  const go = (to: number) => { setProblem(""); setAt(Math.max(0, Math.min(total - 1, to))); box.current?.blur() }

  /** Enter: discuss now, next question, or send the round. */
  const advance = () => {
    if (sending) return
    if (explaining) {
      // Answers given so far go with it; the rest come back unanswered and the agent asks them again later.
      return send(Object.fromEntries(item.questions.map((qq, i) => [qq.question, i === at ? d.text.trim() : answers[i]])))
    }
    if (!last) return go(at + 1)
    send(Object.fromEntries(item.questions.map((qq, i) => [qq.question, answers[i]])))
  }

  // Ready gate: "Write the spec" is picked to start with, so Enter alone confirms it.
  const opts = q.options ?? []
  const keepLabel = opts.find((o) => /keep|grill|more/i.test(o.label))?.label ?? "Keep grilling"
  const writeLabel = opts.find((o) => o.label !== keepLabel)?.label ?? "Write the spec"
  const [gate, setGate] = React.useState<"write" | "keep">("write")

  useKeys(active, (e) => {
    if (sending) return
    const inBox = e.target === box.current
    if (typingElsewhere(e, box.current)) return
    if (ready) {
      if (e.key === "1") { e.preventDefault(); setGate("write") }
      else if (e.key === "2") { e.preventDefault(); setGate("keep") }
      else if (e.key === "Enter") { e.preventDefault(); send({ [q.question]: gate === "write" ? writeLabel : keepLabel }) }
      return
    }
    if (inBox) {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); advance() }
      else if (e.key === "Escape") { e.preventDefault(); box.current?.blur() }
      return
    }
    const n = Number(e.key)
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault()
      if (n <= choices.length) pick(choices[n - 1])
      else if (n === choices.length + 1) box.current?.focus()
    } else if (e.key === "Enter") { e.preventDefault(); advance() }
    else if (e.key === "ArrowLeft" && at > 0) { e.preventDefault(); go(at - 1) }
    else if (e.key === "ArrowRight" && !last) { e.preventDefault(); go(at + 1) }
    else if (e.key === "?" || e.key === "/") { e.preventDefault(); patch({ text: "explain: ", pick: multi ? d.pick : [] }); requestAnimationFrame(() => { const b = box.current; if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length) } }) }
  })

  if (ready) {
    return (
      <section aria-label="Ready to write the spec" className={BOX}>
        <div className={HEAD}><h2 className={TITLE}>{q.question}</h2></div>
        <Rows role="radiogroup">
          <Choice n={1} on={gate === "write"} multi={false} label="Write the spec" description="From what's agreed so far" onPick={() => setGate("write")} disabled={sending} />
          <Choice n={2} on={gate === "keep"} multi={false} label="Keep grilling" description="Another round of questions first" onPick={() => setGate("keep")} disabled={sending} />
        </Rows>
        <div className={FOOT}>
          <p className="me-auto text-xs text-muted-foreground max-sm:hidden">1 or 2 to choose · Enter to confirm</p>
          <Problem text={problem} />
          <Button className="ms-auto" disabled={sending} onClick={() => send({ [q.question]: gate === "write" ? writeLabel : keepLabel })}>
            {gate === "write" ? "Write the spec" : "Keep grilling"}
          </Button>
          {onStop && <StopButton onStop={onStop} disabled={sending} />}
        </div>
      </section>
    )
  }

  const has = answers[at] !== null
  const primary = explaining ? "Discuss" : !last ? (has ? "Next" : "Skip") : total > 1 ? "Send answers" : "Send answer"

  return (
    <section aria-label={`Question ${at + 1} of ${total}`} className={BOX}>
      <div className={HEAD}>
        <p className="text-xs text-muted-foreground">
          Question <span className="font-mono">{item.nums[at] ?? at + 1}</span>
          {total > 1 && <> · <span className="font-mono">{at + 1}</span> of <span className="font-mono">{total}</span> in this round</>}
          {q.header ? ` · ${q.header}` : ""}
          {multi ? " · pick all that apply" : ""}
        </p>
        <h2 className={TITLE} id={`q-${item.id}-${at}`}>{q.question}</h2>
      </div>

      <div key={at} className="max-h-[40vh] overflow-y-auto">
        <Rows role={multi ? "group" : "radiogroup"} aria-labelledby={`q-${item.id}-${at}`}>
          {choices.map((c, i) => (
            <Choice
              key={c.value} n={i + 1} multi={multi} on={d.pick.includes(c.value)} label={c.label} description={c.description}
              note={c.recommended ? "Recommended" : undefined} onPick={() => pick(c)} disabled={sending}
            />
          ))}
        </Rows>
        <label className={cn("flex items-center gap-2 border-t px-3 py-1.5", (d.text.trim() || explaining) && "bg-primary-soft")}>
          <Mark on={Boolean(d.text.trim())} multi={multi} />
          <textarea
            ref={box} rows={1} value={d.text} disabled={sending}
            aria-label={`Your own answer to: ${q.question}`} aria-keyshortcuts={String(choices.length + 1)}
            placeholder={choices.length ? "Or type your own answer" : "Type your answer"}
            className="field-sizing-content max-h-24 min-h-5 w-full resize-none bg-transparent leading-5 outline-none placeholder:text-muted-foreground"
            onChange={(e) => patch({ text: e.target.value, ...(multi || isExplain(e.target.value) ? {} : { pick: [] }) })}
          />
          <Key n={choices.length + 1} on={Boolean(d.text.trim())} />
        </label>
        {explaining && (
          <p className="flex items-start gap-2 border-t px-3 py-1.5 text-xs text-primary-ink">
            <MessageCircleQuestionIcon className="size-4 shrink-0" />
            Enter pauses the questions and sends this to the agent to talk it through. Answers you've already picked go with it.
          </p>
        )}
      </div>

      <div className={FOOT}>
        <p className="me-auto text-xs text-muted-foreground max-sm:hidden">Enter {last && !explaining ? "to send" : "to continue"} · ? to discuss</p>
        <Problem text={problem} />
        <span className="ms-auto flex gap-2">
          {at > 0 && <Button type="button" variant="outline" disabled={sending} onClick={() => go(at - 1)} aria-label="Previous question">Back</Button>}
          <Button type="button" disabled={sending} variant={!explaining && !last && !has ? "outline" : "default"} onClick={advance}>{primary}</Button>
          {onStop && <StopButton onStop={onStop} disabled={sending} />}
        </span>
      </div>
    </section>
  )
}

// ---------- tool approval ----------

/** Allow with Enter, deny with Escape. Any other options the agent offers get numbers. */
export function ApprovalDock({ runId, item, active }: { runId: string; item: ApprovalItem; active: boolean }) {
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState("")
  useUnlock(busy, () => { setBusy(false); setProblem(NO_REPLY) })
  const choose = async (value: string) => {
    if (busy) return
    setBusy(true)
    setProblem("")
    try { await api(`/api/sessions/${runId}/answer`, { id: item.id, value }) } catch (e: any) { setBusy(false); setProblem(e.message) }
  }
  const allow = item.options.find((o) => o.kind?.startsWith("allow")) ?? item.options[0]
  const deny = item.options.find((o) => o.kind?.startsWith("reject"))
  const others = item.options.filter((o) => o !== allow && o !== deny)

  useKeys(active, (e) => {
    if (typingElsewhere(e)) return
    if (e.key === "Enter" && allow) { e.preventDefault(); choose(allow.id) }
    else if (e.key === "Escape" && deny) { e.preventDefault(); choose(deny.id) }
    else if (/^[1-9]$/.test(e.key) && others[Number(e.key) - 1]) { e.preventDefault(); choose(others[Number(e.key) - 1].id) }
  })

  return (
    <section aria-label="Approval needed" className={BOX}>
      <div className={HEAD}><h2 className={TITLE}>{item.title}</h2></div>
      {item.detail && <pre className="max-h-32 overflow-auto bg-muted px-3 py-2 font-mono text-xs leading-5 whitespace-pre-wrap">{item.detail}</pre>}
      <div className={FOOT}>
        {allow && (
          <Button disabled={busy} onClick={() => choose(allow.id)}>
            {allow.name} <kbd className="border-primary-foreground/30 bg-transparent text-primary-foreground">Enter</kbd>
          </Button>
        )}
        {deny && <Button variant="outline" disabled={busy} onClick={() => choose(deny.id)}>{deny.name} <kbd>Esc</kbd></Button>}
        {others.map((o, i) => (
          <Button key={o.id} variant="outline" disabled={busy} onClick={() => choose(o.id)}>{o.name} <kbd>{i + 1}</kbd></Button>
        ))}
        <Problem text={problem} />
      </div>
    </section>
  )
}
