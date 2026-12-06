import * as React from "react"
import { cn } from "cn"
import { SquareArrowOutUpRightIcon, XIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { OutputFile, Outputs } from "@/lib/types"
import { Markdown } from "./markdown"
import { sidebarShortcut } from "@/lib/sidebar-shortcut"

const fileUrl = (runId: string, rel: string) => `/files/${runId}/${rel.split("/").map(encodeURIComponent).join("/")}`

/** A markdown file served from the run, re-read whenever its mtime changes. */
function useFile(runId: string, file: OutputFile | null) {
  const [text, setText] = React.useState("")
  const path = file?.path
  const mtime = file?.mtime
  React.useEffect(() => {
    if (!path) return setText("")
    let off = false
    fetch(fileUrl(runId, path)).then((r) => (r.ok ? r.text() : "")).then((t) => { if (!off) setText(t) }).catch(() => {})
    return () => { off = true }
  }, [runId, path, mtime])
  return text
}

function Doc({ runId, file }: { runId: string; file: OutputFile }) {
  const text = useFile(runId, file)
  return text ? <Markdown text={text} className="text-sm" /> : <p className="text-xs text-muted-foreground">Loading {file.path}…</p>
}

const Blank = ({ children }: { children: React.ReactNode }) => <p className="text-muted-foreground">{children}</p>

type Tab = "spec" | "mockups" | "skills"

/**
 * The run's one right-hand panel: the spec, the UI mockups and the run's skills, one at a time, switched from a single
 * strip. It shows the skills until a document exists. The documents can appear while the interview is still going.
 */
export function DocPane({ runId, outputs, skills, onClose }: { runId: string; outputs: Outputs | null; skills: React.ReactNode; onClose?: () => void }) {
  const spec = outputs?.spec ?? null
  const mockups = outputs?.mockups ?? null
  // Until the developer picks a tab, show the furthest thing written.
  const [picked, setPicked] = React.useState<Tab | null>(null)
  const tab: Tab = picked ?? (mockups ? "mockups" : spec ? "spec" : "skills")
  const tabs: { id: Tab; label: string }[] = [{ id: "spec", label: "Spec" }, { id: "mockups", label: "Mockups" }, { id: "skills", label: "Skills" }]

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
            {tab === "spec" && (spec ? <Doc runId={runId} file={spec} /> : <Blank>The spec appears here after the interview. You'll be asked when to write it.</Blank>)}
            {tab === "mockups" && <Blank>After the spec, the agent draws the screens it needs. They show up here.</Blank>}
            {tab === "skills" && skills}
          </div>
        </div>
      )}
    </div>
  )
}
