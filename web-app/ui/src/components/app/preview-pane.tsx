import * as React from "react"
import { cn } from "cn"
import { ExternalLinkIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { OutputFile, Outputs } from "@/lib/types"
import { Markdown } from "./markdown"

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

/** "…/mockups/SCR-add-bill.html" → "Add bill"; index and compare get their own names. */
function screenName(path: string) {
  const f = path.split("/").pop() ?? path
  if (f === "index.html") return "Overview"
  if (f === "compare.html") return "Compare"
  const words = f.replace(/^SCR-/, "").replace(/\.html$/, "").replace(/-/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

const ago = (mtime: number) => {
  const s = Math.round((Date.now() - mtime) / 1000)
  return s < 60 ? "Updated just now" : s < 3600 ? `Updated ${Math.round(s / 60)} min ago` : ""
}

type Tab = "spec" | "mockups" | "skills"

/**
 * The run's one right-hand panel once a document exists: the spec, the UI mockups, and the run's skills, one at a time.
 * The documents can appear while the interview is still going.
 */
export function DocPane({ runId, outputs, skills }: { runId: string; outputs: Outputs; skills: React.ReactNode }) {
  const spec = outputs.spec ?? null
  const mockups = outputs.mockups ?? null
  // Until the developer picks a tab, show the furthest thing written.
  const [picked, setPicked] = React.useState<Tab | null>(null)
  const tab: Tab = picked ?? (mockups ? "mockups" : "spec")
  const tabs: { id: Tab; label: string }[] = [{ id: "spec", label: "Spec" }, { id: "mockups", label: "Mockups" }, { id: "skills", label: "Skills" }]

  // One screen at a time; the overview (index) only when there are no screens of their own.
  const screens = mockups ? [...mockups.pages.filter((p) => /\/SCR-[^/]+$/.test(p.path)), ...mockups.pages.filter((p) => !/\/SCR-[^/]+$/.test(p.path))] : []
  const [screenPath, setScreenPath] = React.useState<string | null>(null)
  const screen = screens.find((p) => p.path === screenPath) ?? screens[0] ?? null
  const [phone, setPhone] = React.useState(false)
  const [, tick] = React.useReducer((n: number) => n + 1, 0)
  React.useEffect(() => { const t = setInterval(tick, 30_000); return () => clearInterval(t) }, [])

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 flex-wrap items-center gap-2 px-4 py-2">
        <nav aria-label="Panel" className="inline-flex gap-1 rounded-lg bg-muted p-0.5">
          {tabs.map((t) => (
            <button
              key={t.id} type="button" onClick={() => setPicked(t.id)} aria-current={tab === t.id ? "page" : undefined}
              className={cn("h-7 rounded-md px-3 text-[13px] font-medium", tab === t.id ? "bg-background text-foreground shadow-[0_0_0_1px_var(--border)]" : "text-muted-foreground hover:text-foreground")}
            >
              {t.label}
            </button>
          ))}
        </nav>
        {tab === "spec" && spec && <span className="ms-2 text-xs text-muted-foreground">{ago(spec.mtime)}</span>}
        <span className="flex-1" />
        {tab === "spec" && spec && (
          <Button size="sm" variant="outline" nativeButton={false} render={<a href={fileUrl(runId, spec.path)} target="_blank" rel="noreferrer" />}><ExternalLinkIcon /> Open file</Button>
        )}
        {tab === "mockups" && screen && (
          <>
            <div role="group" aria-label="Preview width" className="inline-flex gap-1">
              <Button size="sm" variant="outline" aria-pressed={!phone} className={cn(!phone && "bg-muted")} onClick={() => setPhone(false)}>Desktop</Button>
              <Button size="sm" variant="outline" aria-pressed={phone} className={cn(phone && "bg-muted")} onClick={() => setPhone(true)}>Phone</Button>
            </div>
            <Button size="sm" variant="outline" nativeButton={false} render={<a href={fileUrl(runId, screen.path)} target="_blank" rel="noreferrer" />}><ExternalLinkIcon /> Open in new tab</Button>
          </>
        )}
      </div>

      {tab === "mockups" && screen ? (
        <>
          {screens.length > 1 && (
            <nav aria-label="Screens" className="flex shrink-0 flex-wrap gap-1 px-4 pb-2">
              {screens.map((p) => (
                <button
                  key={p.path} type="button" onClick={() => setScreenPath(p.path)} aria-current={p.path === screen.path ? "page" : undefined}
                  className={cn("h-7 rounded-md px-3 text-[13px]", p.path === screen.path ? "bg-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
                >
                  {screenName(p.path)}
                </button>
              ))}
            </nav>
          )}
          <div className="flex min-h-0 flex-1 justify-center px-4 pb-4">
            <iframe key={`${screen.path}-${screen.mtime}`} title={`Mockup: ${screenName(screen.path)}`} src={fileUrl(runId, screen.path)} className={cn("h-full rounded-lg border bg-white", phone ? "w-[390px] max-w-full" : "w-full")} />
          </div>
        </>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid w-full max-w-3xl gap-4 px-6 pt-2 pb-8">
            {tab === "spec" && (spec ? <Doc runId={runId} file={spec} /> : <Blank>The spec shows up here once you choose "Write the spec".</Blank>)}
            {tab === "mockups" && <Blank>After the spec, the agent draws the screens it needs. They show up here.</Blank>}
            {tab === "skills" && skills}
          </div>
        </div>
      )}
    </div>
  )
}
