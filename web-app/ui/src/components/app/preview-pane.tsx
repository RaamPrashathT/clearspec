import * as React from "react"
import { cn } from "cn"
import { SquareArrowOutUpRightIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Outputs } from "@/lib/types"
import { parsePlan } from "@/lib/plan"
import { Markdown } from "./markdown"
import { PhasesView } from "./phases-view"
import { GitPanel } from "./git-panel"
import { fileUrl, useFile } from "./use-file"
import { sidebarShortcut } from "@/lib/sidebar-shortcut"

type Tab = "spec" | "mockups" | "phases" | "git" | "skills"

/**
 * The run's one right-hand panel: the spec, the UI mockups and the run's skills, one at a time, switched from a single
 * strip. It shows the skills until a document exists. The documents can appear while the interview is still going.
 */
export function DocPane({ runId, outputs, skills, busy = false, onClose }: { runId: string; outputs: Outputs | null; skills: React.ReactNode; busy?: boolean; onClose?: () => void }) {
  const spec = outputs?.spec ?? null
  const mockups = outputs?.mockups ?? null
  const cells = outputs?.cells ?? []
  // The spec is read once here and shared: the Spec tab shows its master part, the Phases tab its plan block.
  // It updates when the file's mtime does. A spec with no plan block has no Phases tab.
  const specText = useFile(runId, spec)
  const plan = React.useMemo(() => (specText ? parsePlan(specText) : null), [specText])
  // A tab shows only once it has something; Skills is always there. Until the developer picks one, show the furthest thing written.
  const [picked, setPicked] = React.useState<Tab | null>(null)
  const tabs: { id: Tab; label: string }[] = [
    ...(spec ? [{ id: "spec" as const, label: "Spec" }] : []),
    ...(mockups ? [{ id: "mockups" as const, label: "Mockups" }] : []),
    ...(plan ? [{ id: "phases" as const, label: "Phases" }] : []),
    // Always there, never picked by default: see `furthest` below.
    { id: "git", label: "Git" },
    { id: "skills", label: "Skills" },
  ]
  const furthest: Tab = plan ? "phases" : mockups ? "mockups" : spec ? "spec" : "skills"
  const tab: Tab = picked && tabs.some((t) => t.id === picked) ? picked : furthest
  // The mockups open on their index, which links to every screen. The page being looked at is remembered, so it
  // survives the pages being redrawn, and "Open in new tab" opens that page.
  const index = mockups ? fileUrl(runId, mockups.index) : ""
  const drawn = Math.max(0, ...(mockups?.pages.map((p) => p.mtime) ?? []))
  const [page, setPage] = React.useState("")
  const [shown, setShown] = React.useState({ drawn, src: index })
  if (shown.drawn !== drawn || (!shown.src && index)) {
    // A redraw can drop or rename the screen being looked at; then go back to the index.
    const kept = mockups?.pages.some((p) => new URL(fileUrl(runId, p.path), location.href).pathname === page.split(/[?#]/)[0])
    if (!kept && page) setPage("")
    setShown({ drawn, src: kept ? page : index })
  }

  const watch = (frame: HTMLIFrameElement) => {
    const w = frame.contentWindow
    if (!w) return
    try {
      const note = () => setPage(`${w.location.pathname}${w.location.search}${w.location.hash}`)
      w.addEventListener("hashchange", note)
      w.addEventListener("keydown", sidebarShortcut, true)
      note()
    } catch { /* the frame left this site */ }
  }

  return (
    <div className="app-inspector @container flex min-h-0 flex-1 flex-col">
      <div className="panel-head flex h-11 shrink-0 items-center gap-1 px-2">
        <nav aria-label="Panel" className="panel-tabs inline-flex gap-1 rounded-lg bg-muted p-0.5">
          {tabs.map((t) => (
            <button
              key={t.id} type="button" onClick={() => setPicked(t.id)} aria-current={tab === t.id ? "page" : undefined}
              className={cn("h-7 rounded-md px-2.5 text-[13px] font-medium @max-[300px]:px-1.5", tab === t.id ? "bg-background text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </button>
          ))}
        </nav>
        <span className="flex-1" />
        {tab === "mockups" && mockups && (
          <Button
            size="sm" variant="outline" nativeButton={false} aria-label="Open in new tab" title="Open in new tab"
            className="@max-[440px]:w-7 @max-[440px]:px-0"
            render={<a href={page || index} target="_blank" rel="noreferrer" />}
          >
            <SquareArrowOutUpRightIcon /> <span className="@max-[440px]:hidden">Open in new tab</span>
          </Button>
        )}
        {onClose && <Button variant="ghost" size="icon-sm" aria-label="Close panel" title="Close panel" onClick={onClose}><XIcon /></Button>}
      </div>

      {tab === "mockups" && mockups ? (
        <div className="flex min-h-0 flex-1 px-2 pb-2">
          <iframe key={shown.drawn} title="Mockups" src={shown.src || index} onLoad={(e) => watch(e.currentTarget)} className="size-full rounded-lg border bg-white" />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-8">
            {tab === "spec" && spec && (specText ? <Markdown text={plan ? plan.master : specText} className="text-sm" /> : <p className="text-xs text-muted-foreground">Loading {spec.path}…</p>)}
            {tab === "phases" && (plan ? <PhasesView runId={runId} plan={plan} cells={cells} /> : <p className="text-xs text-muted-foreground">Loading the plan…</p>)}
            {tab === "git" && <GitPanel target={{ runId }} busy={busy} />}
            {tab === "skills" && skills}
          </div>
        </div>
      )}
    </div>
  )
}

/**
 * The right-hand panel before the first message: only the Git tab, on the selected environment's folder on the selected
 * computer. Nothing is running yet, so git changes are never paused here (the helper still says "busy" if a run in that
 * folder is working).
 */
export function EnvGitPane({ envId, deviceId, onClose }: { envId: string; deviceId: string; onClose?: () => void }) {
  return (
    <div className="app-inspector @container flex min-h-0 flex-1 flex-col">
      <div className="panel-head flex h-11 shrink-0 items-center gap-1 px-2">
        <nav aria-label="Panel" className="panel-tabs inline-flex gap-1 rounded-lg bg-muted p-0.5">
          <button type="button" aria-current="page" className="h-7 rounded-md bg-background px-2.5 text-[13px] font-medium text-foreground shadow-[0_0_0_1px_var(--border)]">Git</button>
        </nav>
        <span className="flex-1" />
        {onClose && <Button variant="ghost" size="icon-sm" aria-label="Close panel" title="Close panel" onClick={onClose}><XIcon /></Button>}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="grid w-full max-w-3xl grid-cols-[minmax(0,1fr)] gap-4 px-4 pt-2 pb-8">
          <GitPanel key={`${envId}:${deviceId}`} target={{ envId, deviceId }} busy={false} />
        </div>
      </div>
    </div>
  )
}
