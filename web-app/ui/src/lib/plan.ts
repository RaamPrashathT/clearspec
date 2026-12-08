// The plan block at the top of the spec file, between <!-- plan:start --> and <!-- plan:end -->.
// parsePlan never throws: anything it cannot read is skipped, and a missing block gives null.

export type PlanStatus = "todo" | "doing" | "done"

export type PlanPhase = { n: number; name: string }

export type PlanCell = {
  id: string
  phase: number
  module: string
  delivers: string
  /** The Spec column as written, e.g. "cells/p1-pipeline.md". */
  spec: string
  blockedBy: string[]
  status: PlanStatus
}

export type Plan = {
  /** Phases in order. Phases only seen in rows are appended in first-seen order. */
  phases: PlanPhase[]
  /** Module names in order. Modules only seen in rows are appended in first-seen order. */
  modules: string[]
  cells: PlanCell[]
  /** The master spec: the text after the end marker. */
  master: string
}

const START = "<!-- plan:start -->"
const END = "<!-- plan:end -->"

const isPipeRow = (line: string) => line.trim().startsWith("|")
const isSeparator = (row: string[]) => row.every((c) => /^:?-+:?$/.test(c))

/** Cells of one markdown table row, without the outer pipes. */
function cells(line: string): string[] {
  const t = line.trim().replace(/^\|/, "").replace(/\|$/, "")
  return t.split("|").map((c) => c.trim())
}

/** "1 · Foundations", "1 - Foundations", "1: Foundations" → { n: 1, name: "Foundations" }. */
function phaseOf(text: string, fallback: number): PlanPhase {
  const m = /^\s*(\d+)\s*[·\-:]?\s*(.*)$/.exec(text)
  if (!m) return { n: fallback, name: text.trim() }
  return { n: Number(m[1]), name: m[2].trim() }
}

function parseStatus(s: string): PlanStatus {
  const v = s.trim().toLowerCase()
  return v === "done" || v === "doing" ? v : "todo"
}

function parseBlockers(s: string): string[] {
  return s.split(/[\s,]+/).filter((x) => x && !/^[-–—]+$/.test(x))
}

/** The value of a "Phases:" or "Modules:" line, split on commas. */
function listLine(block: string, name: string): string[] {
  const m = new RegExp(`^[ \t]*${name}:[ \t]*(.*)$`, "im").exec(block)
  if (!m) return []
  return m[1].split(",").map((x) => x.trim()).filter(Boolean)
}

function parseBlock(block: string, master: string): Plan {
  const phases: PlanPhase[] = []
  const modules: string[] = []
  const rows: PlanCell[] = []

  listLine(block, "Phases").forEach((p, i) => {
    const ph = phaseOf(p, i + 1)
    if (!phases.some((x) => x.n === ph.n)) phases.push(ph)
  })
  listLine(block, "Modules").forEach((m) => {
    if (!modules.includes(m)) modules.push(m)
  })

  let head: string[] | null = null
  for (const line of block.split(/\r?\n/)) {
    if (!isPipeRow(line)) continue
    const row = cells(line)
    if (!head) {
      const lower = row.map((c) => c.toLowerCase())
      if (lower.includes("cell")) head = lower
      continue
    }
    if (isSeparator(row)) continue
    const at = (name: string) => {
      const i = head!.indexOf(name)
      return i >= 0 ? (row[i] ?? "").trim() : ""
    }
    const id = at("cell")
    if (!id) continue
    const ph = phaseOf(at("phase"), 0)
    const module = at("module")
    if (!phases.some((x) => x.n === ph.n)) phases.push(ph)
    if (!modules.includes(module)) modules.push(module)
    rows.push({
      id,
      phase: ph.n,
      module,
      delivers: at("delivers"),
      spec: at("spec"),
      blockedBy: parseBlockers(at("blocked by")),
      status: parseStatus(at("status")),
    })
  }

  return { phases, modules, cells: rows, master }
}

/** Reads the plan block of a spec. Returns null when there is no block. Never throws. */
export function parsePlan(specText: string): Plan | null {
  try {
    const text = typeof specText === "string" ? specText : ""
    const start = text.indexOf(START)
    const end = text.indexOf(END)
    if (start < 0 || end < 0 || end < start) return null
    const block = text.slice(start + START.length, end)
    const master = text.slice(end + END.length).trim()
    return parseBlock(block, master)
  } catch {
    return null
  }
}

/** A cell is ready when it is todo and every cell it is blocked by is done. */
export function readyCells(plan: Plan): Set<string> {
  const done = new Set(plan.cells.filter((c) => c.status === "done").map((c) => c.id))
  return new Set(plan.cells.filter((c) => c.status === "todo" && c.blockedBy.every((b) => done.has(b))).map((c) => c.id))
}
