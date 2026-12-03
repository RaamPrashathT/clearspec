import * as React from "react"
import { CheckIcon, LightbulbIcon } from "lucide-react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { api } from "@/lib/api"
import { EXPLAIN, isReady, type Item } from "@/hooks/use-run"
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

const NO_REPLY = "No reply from the run yet. Check your connection, then try again."

/** Why a click did nothing, shown right where it happened. */
function Problem({ text }: { text: string }) {
  return text ? <p role="alert" className="text-xs text-destructive">{text}</p> : null
}

type Draft = { pick: string[]; text: string; accepted: boolean }
const blank: Draft = { pick: [], text: "", accepted: false }

/** What this draft sends: null when the developer left the question alone. */
function answerOf(q: Question, d: Draft): string | string[] | null {
  if (d.accepted && q.recommended) return q.recommended
  const text = d.text.trim()
  if (q.multiSelect) {
    const all = text ? [...d.pick, text] : d.pick
    return all.length ? all : null
  }
  return text || d.pick[0] || null
}

/** One grilling round: every question at once, each with its recommended answer. Unanswered ones go back as null. */
export function QuestionDock({ runId, item }: { runId: string; item: QuestionItem }) {
  const [sending, setSending] = React.useState(false)
  const [problem, setProblem] = React.useState("")
  useUnlock(sending, () => { setSending(false); setProblem(NO_REPLY) })
  const [drafts, setDrafts] = React.useState<Draft[]>(() => item.questions.map(() => blank))
  const total = item.questions.length
  const patch = (i: number, p: Partial<Draft>) => setDrafts((ds) => ds.map((d, k) => (k === i ? { ...d, ...p } : d)))

  async function send(value: Answers) {
    setSending(true)
    setProblem("")
    try { await api(`/api/sessions/${runId}/answer`, { id: item.id, value }) }
    catch (e: any) { setSending(false); setProblem(e.message) }
  }

  const answers = item.questions.map((q, i) => answerOf(q, drafts[i]))
  const answered = answers.filter((a) => a !== null).length

  if (isReady(item.questions)) {
    const q = item.questions[0]
    const opts = q.options ?? []
    const keep = opts.find((o) => /keep|grill|more/i.test(o.label))?.label ?? "Keep grilling"
    const write = opts.find((o) => o.label !== keep)?.label ?? "Write the spec"
    return (
      <Card className="w-full gap-3 border-primary/40 py-4 shadow-lg">
        <CardContent className="grid gap-3 px-4">
          <p className="text-sm font-medium">{q.question}</p>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="lg" disabled={sending} onClick={() => send({ [q.question]: write })}>Write the spec</Button>
            <Button size="sm" variant="ghost" disabled={sending} onClick={() => send({ [q.question]: keep })}>Keep grilling</Button>
          </div>
          <Problem text={problem} />
        </CardContent>
      </Card>
    )
  }

  const explain = () => send(Object.fromEntries(item.questions.map((q) => [q.question, EXPLAIN])))

  return (
    <Card className="w-full gap-3 border-primary/40 py-4 shadow-lg">
      <CardHeader className="px-4">
        <CardTitle className="text-xs font-normal text-muted-foreground">
          Question {item.nums[0]}{total > 1 ? `–${item.nums[total - 1]}` : ""}
        </CardTitle>
      </CardHeader>
      <CardContent className="grid max-h-[60vh] gap-5 overflow-y-auto px-4">
        {item.questions.map((q, qi) => {
          const d = drafts[qi]
          const multi = Boolean(q.multiSelect)
          return (
            <fieldset key={qi} className="grid gap-2" disabled={sending}>
              <legend className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {q.header && <Badge variant="secondary">{q.header}</Badge>}
                <span>{q.question}</span>
              </legend>
              {q.recommended && (
                <div className={cn("flex items-start gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-sm", d.accepted && "border-primary/60 bg-primary/5")}>
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-xs text-muted-foreground">Recommended</span>
                    <span className="whitespace-pre-wrap">{q.recommended}</span>
                  </div>
                  <Button type="button" size="sm" variant={d.accepted ? "default" : "outline"} onClick={() => patch(qi, d.accepted ? blank : { pick: [], text: "", accepted: true })}>
                    {d.accepted ? <><CheckIcon /> Accepted</> : "Accept recommendation"}
                  </Button>
                </div>
              )}
              {(q.options ?? []).length > 0 && (
                <div className="grid gap-1.5">
                  {multi && <p className="text-xs text-muted-foreground">Pick all that apply.</p>}
                  {q.options!.map((o) => {
                    const on = d.pick.includes(o.label)
                    return (
                      <label key={o.label} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-muted/50", on && "border-primary/60 bg-primary/5")}>
                        <input
                          type={multi ? "checkbox" : "radio"} name={`q${qi}`} className="mt-1 accent-primary" checked={on}
                          onChange={() => patch(qi, { accepted: false, pick: multi ? (on ? d.pick.filter((x) => x !== o.label) : [...d.pick, o.label]) : [o.label] })}
                        />
                        <span className="grid gap-0.5">
                          <span className="font-medium">{o.label}</span>
                          {o.description && <span className="text-xs text-muted-foreground">{o.description}</span>}
                        </span>
                      </label>
                    )
                  })}
                </div>
              )}
              <Textarea
                rows={1} value={d.text} aria-label={`Your answer to: ${q.question}`}
                placeholder={q.options?.length ? "Other: type your own answer" : "Or type your own answer"}
                className="min-h-9"
                onChange={(e) => patch(qi, { text: e.target.value, accepted: false, ...(multi ? {} : { pick: [] }) })}
              />
            </fieldset>
          )
        })}
      </CardContent>
      <CardFooter className="gap-2 px-4">
        <Button type="button" variant="ghost" size="sm" onClick={explain} disabled={sending}>
          <LightbulbIcon /> Explain with an example
        </Button>
        <span className="flex-1" />
        <span className="text-xs text-muted-foreground tabular-nums">{answered} of {total} answered</span>
        <Button type="button" size="sm" disabled={sending} onClick={() => send(Object.fromEntries(item.questions.map((q, i) => [q.question, answers[i]])))}>
          {total > 1 ? "Submit round" : "Submit"}
        </Button>
      </CardFooter>
      <div className="px-4"><Problem text={problem} /></div>
    </Card>
  )
}

export function ApprovalDock({ runId, item }: { runId: string; item: ApprovalItem }) {
  const [busy, setBusy] = React.useState(false)
  const [problem, setProblem] = React.useState("")
  useUnlock(busy, () => { setBusy(false); setProblem(NO_REPLY) })
  const choose = async (value: string) => {
    setBusy(true)
    setProblem("")
    try { await api(`/api/sessions/${runId}/answer`, { id: item.id, value }) } catch (e: any) { setBusy(false); setProblem(e.message) }
  }
  return (
    <Card className="w-full gap-3 border-primary/40 py-4 shadow-lg">
      <CardHeader className="px-4"><CardTitle className="text-sm">{item.title}</CardTitle></CardHeader>
      {item.detail && (
        <CardContent className="px-4">
          <pre className="max-h-48 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">{item.detail}</pre>
        </CardContent>
      )}
      <CardFooter className="justify-end gap-2 px-4">
        <span className="me-auto"><Problem text={problem} /></span>
        {item.options.map((o) => (
          <Button key={o.id} size="sm" disabled={busy} variant={o.kind?.startsWith("allow") ? "default" : "outline"} onClick={() => choose(o.id)}>
            {o.name}
          </Button>
        ))}
      </CardFooter>
    </Card>
  )
}
