import * as React from "react"
import { cn } from "cn"
import { Button } from "@/components/ui/button"
import type { OutputFile } from "@/lib/types"
import { type Plan, type PlanCell, type PlanStatus, readyCells } from "@/lib/plan"
import { Markdown } from "./markdown"
import { useFile } from "./use-file"

const STATUS_LABEL: Record<PlanStatus, string> = { todo: "todo", doing: "doing", done: "done" }

function StatusMark({ status }: { status: PlanStatus }) {
  return (
    <span className={cn("inline-flex items-center gap-1 text-[11px]", status === "doing" ? "text-primary" : "text-muted-foreground")}>
      {status === "done" ? (
        <span aria-hidden className="size-1.5 rounded-full bg-ok" />
      ) : status === "doing" ? (
        <span aria-hidden className="size-1.5 rounded-full bg-primary" />
      ) : (
        <span aria-hidden className="size-1.5 rounded-full border border-muted-foreground" />
      )}
      {STATUS_LABEL[status]}
    </span>
  )
}

/** The output file that holds a cell's spec, matched by the Spec column ("cells/p1-pipeline.md"). */
function specFile(cell: PlanCell, files: OutputFile[]): OutputFile | null {
  const want = cell.spec.replace(/\\/g, "/").replace(/^\.?\//, "")
  if (!want) return null
  return files.find((f) => { const p = f.path.replace(/\\/g, "/"); return p === want || p.endsWith("/" + want) }) ?? null
}

function CellCard({ cell, file, ready, onOpen }: { cell: PlanCell; file: OutputFile | null; ready: boolean; onOpen: () => void }) {
  const body = (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <span className="font-mono text-[11px] text-muted-foreground">{cell.id}</span>
        <div className="flex items-center gap-1.5">
          {ready && <span className="rounded bg-primary-soft px-1.5 py-0.5 text-[10px] font-medium text-primary-ink">ready</span>}
          <StatusMark status={cell.status} />
        </div>
      </div>
      {cell.delivers && <p className="text-[13px] font-medium leading-snug">{cell.delivers}</p>}
      {cell.blockedBy.length > 0 && <p className="text-xs text-muted-foreground">after {cell.blockedBy.join(", ")}</p>}
      {!file && <p className="text-xs italic text-muted-foreground">spec pending</p>}
    </>
  )
  const classes = cn(
    "flex h-full min-w-0 flex-1 flex-col gap-1 break-words rounded-lg border bg-background p-2 text-left [overflow-wrap:anywhere]",
    ready && "border-primary-ink/40",
  )
  if (!file) return <div className={classes}>{body}</div>
  return (
    <button type="button" onClick={onOpen} className={cn(classes, "cursor-pointer hover:bg-muted/50")}>
      {body}
    </button>
  )
}

/** One cell's spec, read live from its file. */
function CellSpec({ runId, cell, file, onBack }: { runId: string; cell: PlanCell; file: OutputFile; onBack: () => void }) {
  const text = useFile(runId, file)
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2">
        <Button size="sm" variant="outline" onClick={onBack}>← Table</Button>
        <span className="font-mono text-[11px] text-muted-foreground">{cell.id}</span>
        <StatusMark status={cell.status} />
      </div>
      {text ? <Markdown text={text} className="text-sm" /> : <p className="text-xs text-muted-foreground">Loading {file.path}…</p>}
    </div>
  )
}

/**
 * The plan as a phases × modules grid, with the master spec under it. A cell with a spec file opens that spec in place
 * of the grid. The plan and the cell files are read by the panel; this view only lays them out.
 */
export function PhasesView({ runId, plan, cells }: { runId: string; plan: Plan; cells: OutputFile[] }) {
  const [open, setOpen] = React.useState<string | null>(null)
  const ready = React.useMemo(() => readyCells(plan), [plan])

  const openCell = open ? plan.cells.find((c) => c.id === open) : undefined
  const openFile = openCell ? specFile(openCell, cells) : null
  if (openCell && openFile) {
    return <CellSpec runId={runId} cell={openCell} file={openFile} onBack={() => setOpen(null)} />
  }

  const { phases, modules } = plan
  const done = plan.cells.filter((c) => c.status === "done").length
  const cols = Math.max(1, modules.length)

  return (
    <div className="space-y-6">
      <p className="text-xs text-muted-foreground">
        {`${phases.length} phases · ${modules.length} modules · ${plan.cells.length} cells · ${done} done`}
      </p>

      {phases.length > 0 && (
        <div className="overflow-x-auto pb-1">
          <div
            className="grid items-stretch gap-2"
            style={{ gridTemplateColumns: `5.5rem repeat(${cols}, minmax(9rem, 1fr))` }}
          >
            <div />
            {Array.from({ length: cols }, (_, i) => (
              <div key={`head-${i}`} className="px-0.5 text-xs text-muted-foreground">
                {modules[i] || "Module"}
              </div>
            ))}
            {phases.map((ph) => (
              <React.Fragment key={ph.n}>
                <div className="min-w-0 space-y-0.5 px-0.5 py-1">
                  <p className="whitespace-nowrap text-xs font-medium">Phase {ph.n}</p>
                  {ph.name && <p className="text-[11px] leading-snug text-muted-foreground [overflow-wrap:anywhere]">{ph.name}</p>}
                </div>
                {Array.from({ length: cols }, (_, i) => {
                  const module = modules[i] ?? ""
                  const here = plan.cells.filter((c) => c.phase === ph.n && c.module === module)
                  if (!here.length) {
                    return <div key={`empty-${ph.n}-${i}`} className="rounded-lg border border-dashed border-muted-foreground/25" />
                  }
                  return (
                    <div key={`slot-${ph.n}-${i}`} className="flex h-full min-w-0 flex-col gap-2">
                      {here.map((c) => (
                        <CellCard
                          key={c.id}
                          cell={c}
                          file={specFile(c, cells)}
                          ready={ready.has(c.id)}
                          onOpen={() => setOpen(c.id)}
                        />
                      ))}
                    </div>
                  )
                })}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      {plan.master && (
        <section className="space-y-2">
          <h3 className="text-xs font-medium text-muted-foreground">Master spec</h3>
          <Markdown text={plan.master} className="text-sm" />
        </section>
      )}
    </div>
  )
}
