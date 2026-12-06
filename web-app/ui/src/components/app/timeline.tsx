import * as React from "react"
import {
  AlertTriangleIcon, BrainIcon, FolderCheckIcon, PaperclipIcon, CircleCheckIcon, CircleXIcon, CopyIcon, FileTextIcon, GlobeIcon,
  PencilIcon, RotateCcwIcon, SearchIcon, SquareTerminalIcon, UsersIcon, WrenchIcon,
} from "lucide-react"
import { Alert, AlertAction, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Button } from "@/components/ui/button"
import {
  MessageScroller, MessageScrollerButton, MessageScrollerContent, MessageScrollerItem,
  MessageScrollerProvider, MessageScrollerViewport,
} from "@/components/ui/message-scroller"
import { Spinner } from "@/components/ui/spinner"
import { Textarea } from "@/components/ui/textarea"
import { stripSkillNotes } from "./composer"
import {
  Trace, TraceCollapsible, TraceCollapsibleContent, TraceCollapsibleTrigger, TraceDescription,
  TraceIcon, TraceLine, TraceTitle,
} from "@/components/ui/trace"
import { EXPLAIN, isExplain, type Item, type WorkEntry } from "@/hooks/use-run"
import { Markdown } from "./markdown"
import { cn } from "cn"

const live = (s: string) => s === "in_progress" || s === "pending"

function toolIcon(title: string) {
  if (/^Read /.test(title)) return <FileTextIcon />
  if (/^(Write|Edit) /.test(title)) return <PencilIcon />
  if (/^Run /.test(title)) return <SquareTerminalIcon />
  if (/^Web search|^Fetch /.test(title)) return <GlobeIcon />
  if (/^(Search|Find) /.test(title)) return <SearchIcon />
  if (/^Subagent/.test(title)) return <UsersIcon />
  return <WrenchIcon />
}


/** One agent turn's thoughts and steps as one collapsible group. Collapsed it says what happened, with a preview of
 *  the latest thought; while live it names the running step. Expanded it lists every entry in order. */
function WorkGroup({ entries, active }: { entries: WorkEntry[]; active: boolean }) {
  const tools = entries.flatMap((en) => (en.kind === "tool" ? [en.row] : []))
  const thoughts = entries.flatMap((en) => (en.kind === "thought" ? [en] : []))
  const running = tools.filter((t) => live(t.status)).pop()
  const failed = tools.some((t) => t.status === "failed")
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`
  const counts = [thoughts.length && plural(thoughts.length, "thought"), tools.length && plural(tools.length, "step")].filter(Boolean).join(" · ")
  const preview = thoughts.at(-1)?.text.split("\n").find((l) => l.trim())?.trim().slice(0, 90) ?? ""
  return (
    <Trace>
      <TraceCollapsible>
        <TraceCollapsibleTrigger>
          <TraceLine status={running ? "running" : failed ? "error" : undefined}>
            <TraceIcon>{running ? <Spinner /> : failed ? <CircleXIcon /> : <CircleCheckIcon />}</TraceIcon>
            <TraceTitle>{running ? running.title : counts}</TraceTitle>
            {!running && preview && <TraceDescription>{preview}</TraceDescription>}
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent keepMounted>
          <Trace>
            {entries.map((en, i) => en.kind === "thought" ? (
              <Thought key={en.id} text={en.text} active={active && i === entries.length - 1} />
            ) : (
              <TraceLine key={en.row.id} status={live(en.row.status) ? "running" : en.row.status === "failed" ? "error" : undefined} className={en.row.sub ? "ps-4" : undefined}>
                <TraceIcon>{toolIcon(en.row.title)}</TraceIcon>
                <TraceTitle className="font-mono">{en.row.title}</TraceTitle>
              </TraceLine>
            ))}
          </Trace>
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

/** Agent reasoning: open and shimmering while it streams, folded once the agent moves on. */
function Thought({ text, active }: { text: string; active: boolean }) {
  const [open, setOpen] = React.useState(active)
  React.useEffect(() => setOpen(active), [active])
  return (
    <Trace>
      <TraceCollapsible open={open} onOpenChange={setOpen}>
        <TraceCollapsibleTrigger>
          <TraceLine status={active ? "running" : undefined}>
            <TraceIcon><BrainIcon /></TraceIcon>
            <TraceTitle>{active ? "Thinking" : "Thought"}</TraceTitle>
          </TraceLine>
        </TraceCollapsibleTrigger>
        <TraceCollapsibleContent>
          <Markdown text={text} className="mt-2 max-h-60 overflow-y-auto text-sm text-muted-foreground" />
        </TraceCollapsibleContent>
      </TraceCollapsible>
    </Trace>
  )
}

function AnswerSummary({ item }: { item: Extract<Item, { kind: "question" }> }) {
  if (item.cancelled || !item.answers) return <p className="text-center text-sm text-muted-foreground">Questions cancelled</p>
  const rows = Object.entries(item.answers)
  const discuss = rows.find(([, a]) => isExplain(a))
  return (
    <div className="ms-auto grid w-fit max-w-[85%] gap-2 rounded-md bg-muted px-3 py-2">
      {rows.map(([q, a]) => (
        <div key={q} className="grid gap-1">
          <span className="text-xs text-muted-foreground">{q}</span>
          <span className={cn("text-sm", a == null && "text-muted-foreground")}>
            {a == null ? (discuss ? "Later" : "Skipped")
              : a === EXPLAIN ? "Asked for an example first"
              : isExplain(a) ? <><span className="font-medium text-primary-ink">Let's discuss: </span>{String(a).replace(/^\s*explain\s*:\s*/i, "") || "explain this question"}</>
              : Array.isArray(a) ? a.join(", ") || "Skipped" : a}
          </span>
        </div>
      ))}
    </div>
  )
}

function copy(text: string) {
  navigator.clipboard?.writeText(text).catch(() => {})
}

function Notice({ item, onStop, onSetup }: { item: Extract<Item, { kind: "notice" | "error" }>; onStop: () => void; onSetup: () => void }) {
  const isError = item.kind === "error" || item.severity === "error"
  const title = item.kind === "error" ? (item.tag === "login" ? "Sign-in needed" : item.tag === "budget" ? "Budget reached" : item.tag === "not-installed" ? "Agent not found" : "The run stopped") : item.title
  const body = item.kind === "error" ? item.message : item.description
  const cmd = /`([^`]+)`/.exec(body)?.[1]
  const canStop = item.kind === "notice" && (isError || item.tag === "stall")
  return (
    <Alert variant={isError ? "destructive" : "default"}>
      <AlertTriangleIcon />
      <AlertTitle>{title}</AlertTitle>
      {body && <AlertDescription><pre className="max-h-48 overflow-auto font-mono text-xs whitespace-pre-wrap">{body}</pre></AlertDescription>}
      <AlertAction>
        {item.tag === "login" && cmd && <Button size="sm" onClick={() => copy(cmd)}><CopyIcon /> Copy `{cmd}`</Button>}
        {canStop && <Button size="sm" variant="outline" onClick={onStop}>Stop run</Button>}
        {(item.kind === "error" || canStop) && <Button size="sm" variant="outline" onClick={onSetup}>Back to setup</Button>}
        {body && <Button size="sm" variant="outline" onClick={() => copy(`${title}\n${body}`)}>Copy</Button>}
      </AlertAction>
    </Alert>
  )
}

/** Restore puts the run back to just before a message; Edit does the same, then sends the changed message. */
export type Rewind = { restore: (eid: string) => Promise<unknown>; edit: (eid: string, text: string) => Promise<unknown> }

const UNDO_NOTE = "Undoes the agent's file changes and the conversation from this message on. Installed skills stay."

/** A message the developer sent. While the run is live, Restore and Edit show on hover or focus. */
function UserBubble({ it, rewind }: { it: Extract<Item, { kind: "user" }>; rewind?: Rewind }) {
  const [mode, setMode] = React.useState<"view" | "confirm" | "edit">("view")
  const [draft, setDraft] = React.useState("")
  const [working, setWorking] = React.useState(false)
  const shown = stripSkillNotes(it.text)
  const can = Boolean(rewind && it.eid)
  const act = async (fn: () => Promise<unknown>) => {
    setWorking(true)
    try { await fn() } finally { setWorking(false); setMode("view") }
  }
  const send = () => { const t = draft.trim(); if (t && t !== shown) act(() => rewind!.edit(it.eid!, t)) }

  if (mode === "edit") {
    return (
      <div className="ms-auto grid w-full max-w-[85%] gap-2 rounded-md border border-input bg-card p-2 focus-within:border-ring">
        <Textarea
          autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Edit your message"
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send() }
            if (e.key === "Escape") { e.preventDefault(); setMode("view") }
          }}
          className="max-h-60 min-h-16 resize-none border-0 bg-transparent px-1.5 py-1 text-sm focus-visible:border-0 focus-visible:shadow-none"
        />
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="me-auto text-xs text-muted-foreground">{UNDO_NOTE}</span>
          <Button size="sm" variant="ghost" onClick={() => setMode("view")} disabled={working}>Cancel</Button>
          <Button size="sm" onClick={send} disabled={working || !draft.trim() || draft.trim() === shown}>
            {working ? <Spinner className="size-4" /> : null} Send
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="group/msg ms-auto grid w-fit max-w-[85%] justify-items-end gap-1">
      <div className="rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap [overflow-wrap:anywhere]">{shown}</div>
      {can && mode === "confirm" && (
        <div role="group" aria-label="Restore to this message" className="flex flex-wrap items-center justify-end gap-2 text-xs text-muted-foreground">
          <span>{UNDO_NOTE}</span>
          <Button size="xs" variant="ghost" onClick={() => setMode("view")} disabled={working}>Cancel</Button>
          <Button size="xs" variant="outline" onClick={() => act(() => rewind!.restore(it.eid!))} disabled={working}>
            {working ? <Spinner className="size-3" /> : <RotateCcwIcon />} Restore
          </Button>
        </div>
      )}
      {can && mode === "view" && (
        <div className="flex gap-0.5 opacity-0 transition-opacity group-hover/msg:opacity-100 group-focus-within/msg:opacity-100 [@media(hover:none)]:opacity-100">
          <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="Restore to before this message" title="Restore to before this message" onClick={() => setMode("confirm")}>
            <RotateCcwIcon />
          </Button>
          <Button size="icon-xs" variant="ghost" className="text-muted-foreground" aria-label="Edit this message" title="Edit this message" onClick={() => { setDraft(shown); setMode("edit") }}>
            <PencilIcon />
          </Button>
        </div>
      )}
    </div>
  )
}

/** One thing that happened in the run. */
function Entry({ it, active, onStop, onSetup, rewind }: { it: Item; active: boolean; onStop: () => void; onSetup: () => void; rewind?: Rewind }) {
  return (
    <>
      {it.kind === "sys" && it.notice === "limit" && (
        <div role="status" className="flex items-center gap-2 text-sm text-warn">
          <span aria-hidden="true">▲</span>
          <p>{it.text}</p>
          <button type="button" className="underline underline-offset-2 hover:no-underline" onClick={() => window.dispatchEvent(new Event("clearspec:open-model-picker"))}>
            Use a lighter model
          </button>
        </div>
      )}
      {it.kind === "sys" && it.notice === "start" && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          <p>{it.text}</p>
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>
      )}
      {it.kind === "sys" && it.notice !== "limit" && it.notice !== "start" && <p className="text-center text-xs text-muted-foreground">{it.text}</p>}
      {it.kind === "setup" && (
        <div className="flex gap-2 text-sm text-muted-foreground">
          <FolderCheckIcon className="mt-0.5 size-4 shrink-0" />
          <p><span className="font-medium text-foreground">Project set up.</span> Wrote {it.files.map((f, i) => <span key={f}>{i > 0 && ", "}<code className="font-mono text-xs">{f}</code></span>)}</p>
        </div>
      )}
      {it.kind === "attached" && (
        <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground">
          <PaperclipIcon className="size-4" /> Attached {it.files.map((f) => f.split("/").pop()).join(", ")}
        </p>
      )}
      {it.kind === "divider" && (
        <div className="flex items-center gap-3 text-xs text-muted-foreground">
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
          <span>{it.text}</span>
          <span className="h-px flex-1 bg-border" aria-hidden="true" />
        </div>
      )}
      {it.kind === "user" && <UserBubble it={it} rewind={rewind} />}
      {it.kind === "agent" && <Markdown text={it.text} />}
      {it.kind === "work" && <WorkGroup entries={it.entries} active={active} />}
      {it.kind === "question" && (it.answers === undefined && !it.cancelled
        ? null
        : <AnswerSummary item={it} />)}
      {it.kind === "approval" && (it.resolved === undefined && !it.cancelled
        ? null
        : <p className="text-center text-sm text-muted-foreground">{it.cancelled ? "Approval cancelled" : `${it.title}: ${it.resolved}`}</p>)}
      {(it.kind === "notice" || it.kind === "error") && <Notice item={it} onStop={onStop} onSetup={onSetup} />}
    </>
  )
}

/** The agent also writes its questions out as text. While the same questions follow in a box or a summary, drop that copy. */
function withoutAsked(items: Item[], idx: number): Item {
  const it = items[idx]
  if (it.kind !== "agent" || items.slice(idx + 1).find((x) => x.kind !== "work")?.kind !== "question") return it
  return { ...it, text: it.text.split("\n").filter((l) => !/^\W*(\u2753|\u27a1)/u.test(l)).join("\n") }
}

export function Timeline({ items, busy, working, onStop, onSetup, empty, rewind, top }: {
  items: Item[]
  /** Shown before the first entry, inside the scroll area (a chat's earlier runs). */
  top?: React.ReactNode
  /** Restore and Edit on the developer's messages; left out once the run has ended. */
  rewind?: Rewind
  busy: boolean
  working: string
  onStop: () => void
  onSetup: () => void
  empty?: React.ReactNode
}) {
  const lastWork = [...items].reverse().find((i) => i.kind === "work")
  const lastIdx = items.length - 1
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="min-h-0 flex-1">
        <MessageScrollerViewport aria-label="Conversation">
          <MessageScrollerContent className="mx-auto w-full max-w-3xl gap-3 px-3 py-3">
            {top}
            {items.length === 0 && empty}
            {items.map((it, idx) => (
              <MessageScrollerItem key={`${it.kind}-${it.id}`} messageId={`${it.kind}-${it.id}`} scrollAnchor={it.kind === "user"}>
                <Entry it={withoutAsked(items, idx)} active={busy && it === lastWork && idx === lastIdx} onStop={onStop} onSetup={onSetup} rewind={rewind} />
              </MessageScrollerItem>
            ))}
            {busy && (
              <div className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
                <Spinner className="size-4 text-primary" />
                <span className="shimmer truncate">{working}</span>
              </div>
            )}
          </MessageScrollerContent>
        </MessageScrollerViewport>
        <MessageScrollerButton />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}
