import * as React from "react"
import { BookOpenIcon, ExternalLinkIcon, FileTextIcon, LayoutTemplateIcon, ScaleIcon } from "lucide-react"
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/components/ui/empty"
import { Separator } from "@/components/ui/separator"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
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

function Blank({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return <Empty><EmptyHeader><EmptyMedia variant="icon">{icon}</EmptyMedia><EmptyTitle>{title}</EmptyTitle><EmptyDescription>{children}</EmptyDescription></EmptyHeader></Empty>
}

/** The spec, glossary, decision records and UI mockups, read live from the run. They can appear while the interview is still going. */
export function PreviewPane({ runId, outputs }: { runId: string; outputs: Outputs | null }) {
  const spec = outputs?.spec ?? null
  const glossary = outputs?.glossary ?? null
  const adrs = outputs?.adrs ?? []
  const mockups = outputs?.mockups ?? null
  // reload the compare page whenever any generated page changes
  const mockupsVersion = mockups ? Math.max(...mockups.pages.map((p) => p.mtime)) : 0
  const [tab, setTab] = React.useState("spec")
  const hadMockups = React.useRef(false)
  // Jump to the mockups the first time they exist.
  React.useEffect(() => {
    if (mockups && !hadMockups.current) setTab("mockups")
    hadMockups.current = Boolean(mockups)
  }, [mockups])
  const hadSpec = React.useRef(false)
  // Jump to the spec the first time it exists.
  React.useEffect(() => {
    if (spec && !hadSpec.current) setTab("spec")
    hadSpec.current = Boolean(spec)
  }, [spec])
  // Until a spec exists, open on whatever there is.
  React.useEffect(() => {
    if (!spec && tab === "spec") setTab(glossary ? "glossary" : adrs.length ? "decisions" : "spec")
  }, [spec, glossary, adrs.length, tab])

  return (
    <Tabs value={tab} onValueChange={(v) => setTab(String(v))} className="flex min-h-0 flex-1 flex-col gap-0">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b px-3">
        <TabsList>
          <TabsTrigger value="spec"><FileTextIcon /> Spec</TabsTrigger>
          <TabsTrigger value="glossary"><BookOpenIcon /> Glossary</TabsTrigger>
          <TabsTrigger value="decisions"><ScaleIcon /> Decisions{adrs.length > 0 && ` (${adrs.length})`}</TabsTrigger>
          <TabsTrigger value="mockups"><LayoutTemplateIcon /> Mockups{mockups && ` (${mockups.pages.length - 1})`}</TabsTrigger>
        </TabsList>
        {tab === "mockups" && mockups && (
          <a href={fileUrl(runId, mockups.index)} target="_blank" rel="noreferrer" className="ml-auto inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ExternalLinkIcon className="size-3.5" /> Open in new tab
          </a>
        )}
      </div>
      <TabsContent value="spec" className="min-h-0 flex-1 overflow-y-auto">
        {spec
          ? <div className="mx-auto max-w-3xl px-6 py-6"><Doc runId={runId} file={spec} /></div>
          : <Blank icon={<FileTextIcon />} title="No spec yet">It shows up here once you choose "Write the spec".</Blank>}
      </TabsContent>
      <TabsContent value="glossary" className="min-h-0 flex-1 overflow-y-auto">
        {glossary
          ? <div className="mx-auto max-w-3xl px-6 py-6"><Doc runId={runId} file={glossary} /></div>
          : <Blank icon={<BookOpenIcon />} title="No glossary yet">Terms the interview settles are written to GLOSSARY.md.</Blank>}
      </TabsContent>
      <TabsContent value="decisions" className="min-h-0 flex-1 overflow-y-auto">
        {adrs.length
          ? (
            <div className="mx-auto grid max-w-3xl gap-6 px-6 py-6">
              {adrs.map((a, i) => (
                <React.Fragment key={a.path}>
                  {i > 0 && <Separator />}
                  <div className="grid gap-2"><p className="font-mono text-xs text-muted-foreground">{a.path}</p><Doc runId={runId} file={a} /></div>
                </React.Fragment>
              ))}
            </div>
          )
          : <Blank icon={<ScaleIcon />} title="No decisions yet">Hard-to-reverse choices are recorded as ADRs in docs/adr.</Blank>}
      </TabsContent>
      <TabsContent value="mockups" className="min-h-0 flex-1">
        {mockups
          ? <iframe key={mockupsVersion} title="UI mockups" src={fileUrl(runId, mockups.index)} className="size-full border-0 bg-white" />
          : <Blank icon={<LayoutTemplateIcon />} title="No mockups yet">After the spec, the agent draws the screens it needs. They show up here.</Blank>}
      </TabsContent>
    </Tabs>
  )
}
