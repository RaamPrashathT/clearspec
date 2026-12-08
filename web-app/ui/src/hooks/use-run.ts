import * as React from "react"
import { notify } from "@/lib/api"
import type { Answers, Limit, ModelOption, Outputs, Question, ServerEvent, SessionSummary } from "@/lib/types"

export type ToolRow = { id: string; title: string; status: string; sub?: boolean }

export type Item =
  | { kind: "sys"; id: string; text: string; notice?: "limit" | "start" | "info" }
  /** eid: the runner's id for the message, which Restore and Edit name. */
  | { kind: "user"; id: string; text: string; eid?: string }
  | { kind: "agent"; id: string; text: string }
  /** One agent turn's thoughts and tool steps, in order, as one collapsible group. */
  | { kind: "work"; id: string; entries: WorkEntry[] }
  | { kind: "question"; id: string; questions: Question[]; nums: number[]; answers?: Answers | null; cancelled?: boolean }
  | { kind: "approval"; id: string; title: string; detail: string; options: { id: string; name: string; kind?: string }[]; resolved?: string | null; cancelled?: boolean }
  | { kind: "notice"; id: string; severity: string; title: string; description: string; tag?: string }
  | { kind: "error"; id: string; message: string; tag?: string }
  | { kind: "setup"; id: string; files: string[] }
  | { kind: "skills"; id: string; installed: string[]; refreshed: string[]; kept: { name: string; commit: string | null }[] }
  | { kind: "attached"; id: string; files: string[] }
  /** A new run in the same chat: "Continued with Codex · GPT-5". */
  | { kind: "divider"; id: string; text: string }

export type RunState = {
  session: SessionSummary | null
  status: string
  detail: string
  items: Item[]
  /** Stepper position: 0 Setup, 1 Idea, 2 Interview, 3 Spec, 4 Mockups. Derived from events only. */
  phase: number
  setup: "unknown" | "needed" | "done"
  rounds: number
  answered: number
  qCount: number
  qNums: Record<string, number>
  outputs: Outputs | null
  /** The name the agent gave the chat, "" until it has. */
  title: string
  /** Paths from the latest `attachments` event, and how many such events have arrived. */
  attached: { files: string[]; n: number }
  models: { current: string; options: ModelOption[] } | null
  limits: Limit[]
  usage: { costUsd: number; inputTokens: number; outputTokens: number; contextUsed?: number; contextSize?: number; budgetUsd?: number | null } | null
  working: string
  connected: boolean
}

export const PHASES = ["Setup", "Idea", "Interview", "Spec", "Mockups"] as const

export const isReady = (qs: Question[]) => qs.length === 1 && qs[0].header === "Ready"

const initial: RunState = {
  session: null, status: "starting", detail: "", items: [], phase: 0, setup: "unknown", rounds: 0, answered: 0, qCount: 0, qNums: {},
  outputs: null, title: "", attached: { files: [], n: 0 }, models: null, limits: [], usage: null, working: "Starting the agent…", connected: false,
}

/** Older runs sent this as the answer to "Explain with an example". Kept so their history still reads right. */
export const EXPLAIN =
  "Please explain this question first: what it decides, one short scenario with real names and numbers, and what each option would mean in practice. Then ask me the same question again."

/** An answer that starts with "explain:" pauses the interview: the agent stops asking and talks it through. */
export const isExplain = (v: unknown) => typeof v === "string" && (/^\s*explain\s*:/i.test(v) || v === EXPLAIN)

type Action = { type: "reset" } | { type: "event"; e: ServerEvent } | { type: "hello"; session: SessionSummary; events: ServerEvent[] } | { type: "closed" }

const advance = (s: RunState, phase: number) => (phase > s.phase ? { ...s, phase } : s)

function replaceItem(items: Item[], id: string, kind: Item["kind"], fn: (it: any) => Item): Item[] {
  const i = items.findIndex((x) => x.id === id && x.kind === kind)
  if (i < 0) return items
  const copy = items.slice()
  copy[i] = fn(items[i])
  return copy
}

export type WorkEntry = { kind: "thought"; id: string; text: string } | { kind: "tool"; row: ToolRow }

/** Adds an entry to the open work group, or starts one. A notice never splits a group: see pushNotice. */
function addWork(items: Item[], entry: WorkEntry): Item[] {
  const last = items[items.length - 1]
  if (last?.kind === "work") return [...items.slice(0, -1), { ...last, entries: [...last.entries, entry] }]
  const key = entry.kind === "tool" ? entry.row.id : entry.id
  return [...items, { kind: "work", id: `w${key}`, entries: [entry] }]
}

/** A notice goes in front of an open work group, so the group stays whole. */
function pushNotice(items: Item[], notice: Item): Item[] {
  const last = items[items.length - 1]
  if (last?.kind === "work") return [...items.slice(0, -1), notice, last]
  return [...items, notice]
}

function apply(s: RunState, e: ServerEvent): RunState {
  switch (e.type) {
    case "status":
      return { ...s, status: e.state, detail: e.detail ?? "" }
    case "text": {
      if (e.role === "system") {
        // The plan-limit notice is one item that updates in place. Old helpers send fresh ids, so match the text too.
        const isLimit = e.notice === "limit" || /^(Close to your plan limit|Plan limit reached)/.test(e.text ?? "")
        if (isLimit) {
          const i = s.items.findIndex((it) => it.kind === "sys" && it.notice === "limit")
          const item: Item = { kind: "sys", id: "limit", text: e.text, notice: "limit" }
          if (i >= 0) { const copy = s.items.slice(); copy[i] = item; return { ...s, items: copy } }
          return { ...s, items: pushNotice(s.items, item) }
        }
        return { ...s, items: pushNotice(s.items, { kind: "sys", id: `s${e.seq}`, text: e.text, notice: e.notice === "start" || e.notice === "info" ? e.notice : undefined }) }
      }
      if (e.role === "user") return { ...s, items: [...s.items, { kind: "user", id: `u${e.seq}`, text: e.text, eid: e.id }] }
      return { ...s, working: "Writing…", items: [...s.items, { kind: "agent", id: e.id, text: e.text }] }
    }
    case "text-delta": {
      const last = s.items[s.items.length - 1]
      if (last?.kind === "agent" && last.id === e.id) {
        return { ...s, working: "Writing…", items: [...s.items.slice(0, -1), { ...last, text: last.text + e.text }] }
      }
      return { ...s, working: "Writing…", items: [...s.items, { kind: "agent", id: e.id, text: e.text }] }
    }
    case "thought":
    case "thought-delta": {
      // Thoughts and tool steps of one agent turn share one work item, in order.
      const last = s.items[s.items.length - 1]
      const lastEntry = last?.kind === "work" ? last.entries[last.entries.length - 1] : undefined
      if (last?.kind === "work" && lastEntry?.kind === "thought" && lastEntry.id === e.id) {
        const entries = [...last.entries.slice(0, -1), { ...lastEntry, text: lastEntry.text + e.text }]
        return { ...s, working: "Thinking…", items: [...s.items.slice(0, -1), { ...last, entries }] }
      }
      return { ...s, working: "Thinking…", items: addWork(s.items, { kind: "thought", id: e.id, text: e.text }) }
    }
    case "tool": {
      const row: ToolRow = { id: e.id, title: e.title, status: e.status, sub: e.sub }
      return { ...s, working: e.title, items: addWork(s.items, { kind: "tool", row }) }
    }
    case "tool-update": {
      const items = s.items.map((it) => it.kind === "work" && it.entries.some((x) => x.kind === "tool" && x.row.id === e.id)
        ? { ...it, entries: it.entries.map((x) => (x.kind === "tool" && x.row.id === e.id ? { kind: "tool" as const, row: { ...x.row, status: e.status, title: e.title ?? x.row.title } } : x)) }
        : it)
      return { ...s, items }
    }
    case "question": {
      // A question asked again (e.g. after "Explain") keeps its number.
      const qNums = { ...s.qNums }
      let qCount = s.qCount
      const nums = (e.questions as Question[]).map((q) => qNums[q.question] ?? (qNums[q.question] = ++qCount))
      const ready = isReady(e.questions)
      const grilling = s.setup !== "needed" && !ready
      const next = { ...s, qNums, qCount, rounds: grilling ? s.rounds + 1 : s.rounds, items: [...s.items, { kind: "question" as const, id: e.id, questions: e.questions, nums }] }
      return grilling ? advance(next, 2) : next
    }
    case "question-answered": {
      const q = s.items.find((x) => x.kind === "question" && x.id === e.id) as Extract<Item, { kind: "question" }> | undefined
      const given = e.value && typeof e.value === "object" ? Object.values(e.value as Answers).filter((v) => v != null && v !== "" && !isExplain(v) && !(Array.isArray(v) && !v.length)).length : 0
      const counts = q && !isReady(q.questions) ? given : 0
      return { ...s, answered: s.answered + counts, items: replaceItem(s.items, e.id, "question", (it) => ({ ...it, answers: e.value ?? null, cancelled: Boolean(e.cancelled) || !e.value })) }
    }
    case "skills": {
      const installed: string[] = e.installed ?? [], refreshed: string[] = e.refreshed ?? [], kept = e.kept ?? []
      if (!installed.length && !refreshed.length && !kept.length) return s // all up to date: nothing to say
      return { ...s, items: [...s.items, { kind: "skills" as const, id: `k${e.seq}`, installed, refreshed, kept }] }
    }
    case "setup": {
      if (e.state === "needed") return { ...s, setup: "needed", phase: 0 }
      const files = Array.isArray(e.files) ? (e.files as string[]) : []
      const items = files.length ? [...s.items, { kind: "setup" as const, id: `t${e.seq}`, files }] : s.items
      return advance({ ...s, setup: "done", items }, 1)
    }
    case "attachments": {
      const files = (e.files ?? []) as string[]
      return { ...s, attached: { files, n: s.attached.n + 1 }, items: [...s.items, { kind: "attached", id: `a${e.seq}`, files }] }
    }
    case "approval":
      return { ...s, items: [...s.items, { kind: "approval", id: e.id, title: e.title, detail: e.detail ?? "", options: e.options }] }
    case "approval-resolved":
      return { ...s, items: replaceItem(s.items, e.id, "approval", (it) => ({ ...it, resolved: e.value ?? null, cancelled: Boolean(e.cancelled) || !e.value })) }
    case "notice":
      return { ...s, items: [...s.items, { kind: "notice", id: `n${e.seq}`, severity: e.severity, title: e.title, description: e.description ?? "", tag: e.kind }] }
    case "error":
      return { ...s, items: [...s.items, { kind: "error", id: `e${e.seq}`, message: e.message, tag: e.kind }] }
    case "title":
      return { ...s, title: String(e.title ?? "") }
    case "outputs": {
      const o = (e.outputs ?? e) as Outputs
      const next = { ...s, outputs: { ...o, adrs: o.adrs ?? [], attachments: o.attachments ?? [], mockups: o.mockups ?? null, cells: o.cells ?? [] } }
      return o.mockups ? advance(next, 4) : o.spec ? advance(next, 3) : next
    }
    case "rewind": {
      // Restored to before a message: it and everything after it leave the chat.
      const i = s.items.findIndex((x) => x.kind === "user" && x.eid === e.to)
      return i < 0 ? s : { ...s, items: s.items.slice(0, i) }
    }
    case "slots":
      return s.session ? { ...s, session: { ...s.session, slots: { interview: e.interview, spec: e.spec, addons: e.addons ?? [] } } } : s
    case "models": {
      // A model change in the same agent is shown as a marker. The first report of the run is not a change.
      const prev = s.models?.current
      const changed = Boolean(prev && e.current && e.current !== prev)
      const options: ModelOption[] = e.options ?? []
      const name = options.find((m) => m.value === e.current)?.name ?? e.current
      const items = changed ? [...s.items, { kind: "sys" as const, id: `m${s.items.length}`, text: `Switched to ${name}` }] : s.items
      return { ...s, models: { current: e.current ?? "", options }, items }
    }
    case "divider":
      return { ...s, items: [...s.items, { kind: "divider", id: `d${e.seq ?? s.items.length}`, text: String(e.label ?? "") }] }
    case "limits":
      return { ...s, limits: e.limits }
    case "usage":
      return { ...s, usage: { costUsd: e.costUsd, inputTokens: e.inputTokens, outputTokens: e.outputTokens, contextUsed: e.contextUsed, contextSize: e.contextSize, budgetUsd: e.budgetUsd } }
    default:
      return s
  }
}

function reducer(s: RunState, a: Action): RunState {
  switch (a.type) {
    case "reset": return initial
    case "hello": return a.events.reduce(apply, { ...initial, session: a.session, status: a.session.state, connected: true })
    case "event": return apply(s, a.e)
    case "closed": return { ...s, connected: false }
  }
}

/** Live state of one run, fed by the server's WebSocket (history replays on connect). */
export function useRun(id: string | null) {
  const [state, dispatch] = React.useReducer(reducer, initial)

  React.useEffect(() => {
    dispatch({ type: "reset" })
    if (!id) return
    // A run outlives one socket: idle timeouts, Wi-Fi changes and a sleeping laptop all kill it, often without a
    // close event. So: ping every 20 s, treat a connection that answered nothing for a full interval as dead,
    // and reconnect with backoff. Every connect starts with a "hello" that replays the run, so nothing is missed.
    let ws: WebSocket | null = null
    let beat: ReturnType<typeof setInterval> | undefined
    let retry: ReturnType<typeof setTimeout> | undefined
    let attempt = 0
    let finished = false
    let disposed = false
    let lastReply = 0

    const lost = (sock: WebSocket) => {
      if (ws !== sock) return
      clearInterval(beat)
      sock.onclose = sock.onmessage = null
      try { sock.close() } catch { /* already gone */ }
      ws = null
      dispatch({ type: "closed" })
      if (disposed || finished) return
      retry = setTimeout(connect, Math.min(15_000, 1000 * 2 ** Math.min(attempt++, 4)))
    }

    const connect = () => {
      if (disposed) return
      const sock = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws?session=${id}`)
      ws = sock
      let awaiting = false // a ping is out and nothing has come back
      sock.onopen = () => {
        attempt = 0
        beat = setInterval(() => {
          if (sock.readyState !== WebSocket.OPEN) return
          if (awaiting) return lost(sock)
          awaiting = true
          sock.send("ping")
        }, 20_000)
      }
      sock.onmessage = (m) => {
        awaiting = false
        lastReply = Date.now()
        if (m.data === "pong") return
        const e = JSON.parse(m.data) as ServerEvent
        if (e.type === "hello") {
          finished = ["done", "stopped", "error"].includes(e.session.state)
          return dispatch({ type: "hello", session: e.session, events: e.events })
        }
        if (e.type === "status") finished = ["done", "stopped", "error"].includes(e.state)
        dispatch({ type: "event", e })
        if (e.type === "question") notify("clearspec needs your answer", e.questions?.[0]?.question ?? "")
        if (e.type === "approval") notify("clearspec needs your approval", e.title)
        if (e.type === "error") notify("clearspec stopped", String(e.message).split("\n")[0])
      }
      sock.onclose = () => lost(sock)
    }

    // Back on the tab or the network: reconnect now, or probe a socket that may have died while asleep.
    const wake = () => {
      if (disposed || finished || document.hidden) return
      if (!ws) { clearTimeout(retry); return connect() }
      const sock = ws
      if (sock.readyState !== WebSocket.OPEN) return
      const asked = Date.now()
      sock.send("ping")
      setTimeout(() => { if (ws === sock && lastReply < asked) lost(sock) }, 5_000)
    }
    window.addEventListener("online", wake)
    document.addEventListener("visibilitychange", wake)

    connect()
    return () => {
      disposed = true
      clearInterval(beat)
      clearTimeout(retry)
      window.removeEventListener("online", wake)
      document.removeEventListener("visibilitychange", wake)
      if (ws) { ws.onclose = ws.onmessage = null; ws.close() }
    }
  }, [id])

  return { state }
}

/** The question or approval still waiting on the developer, if any. */
export function pendingItem(items: Item[]) {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === "question" && it.answers === undefined && !it.cancelled) return it
    if (it.kind === "approval" && it.resolved === undefined && !it.cancelled) return it
  }
  return null
}
