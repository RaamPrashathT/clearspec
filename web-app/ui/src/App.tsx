import * as React from "react"
import { LaptopIcon, ShieldCheckIcon, FileTextIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { TooltipProvider } from "@/components/ui/tooltip"
import { api, listChats } from "@/lib/api"
import type { ChatPage, Config, Me, Pending } from "@/lib/types"
import { LogoMark } from "@/components/app/logo"
import { MeContext } from "@/components/app/run-header"
import { Setup } from "@/views/setup"
import { DraftView, RunView } from "@/views/run"
import { Workspace, type WorkspaceRoute } from "@/views/workspace"

function useHash() {
  const [hash, setHash] = React.useState(() => location.hash.slice(1))
  React.useEffect(() => {
    const on = () => setHash(location.hash.slice(1))
    window.addEventListener("hashchange", on)
    return () => window.removeEventListener("hashchange", on)
  }, [])
  return hash
}

type Route =
  | { kind: "root" }
  | WorkspaceRoute
  | { kind: "setup" }
  | { kind: "draft" }
  | { kind: "legacy"; runId: string }

/** "" root · "/new" · "/c/<chatId>" · "/setup" · "/draft" · "<runId>" legacy run. Unknown "/..." paths go to new chat. */
function parseRoute(hash: string): Route {
  if (hash === "") return { kind: "root" }
  if (hash === "new" || hash === "/new") return { kind: "new" }
  if (hash === "/setup") return { kind: "setup" }
  if (hash === "/draft") return { kind: "draft" }
  const chat = /^\/c\/([^/]+)$/.exec(hash)
  if (chat) return { kind: "chat", id: decodeURIComponent(chat[1]) }
  if (hash.startsWith("/")) return { kind: "new" }
  return { kind: "legacy", runId: hash }
}

const GithubIcon = () => (
  <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z"/></svg>
)

function SignIn() {
  return (
    <main className="m-auto flex max-w-md flex-col items-center gap-8 px-4 py-16 text-center">
      <div className="grid justify-items-center gap-2">
        <LogoMark className="size-14" />
        <h1 className="font-heading text-3xl font-semibold tracking-tight">clearspec</h1>
        <p className="text-base text-muted-foreground text-balance">
          Turn an idea into a spec a coding agent can build from, plus UI mockups. It asks only the questions that change what gets built.
        </p>
      </div>
      <Button size="lg" render={<a href="/auth/login" />}><GithubIcon /> Sign in with GitHub</Button>
      <ul className="grid gap-2 text-start text-sm text-muted-foreground">
        <li className="flex gap-2"><LaptopIcon className="size-4 shrink-0" /> Runs with the agent already on your computer: Claude Code, Codex, GitHub Copilot CLI or Cursor</li>
        <li className="flex gap-2"><ShieldCheckIcon className="size-4 shrink-0" /> No API key. Your agent logins never leave your computer</li>
        <li className="flex gap-2"><FileTextIcon className="size-4 shrink-0" /> Specs and mockups are written into your project folder and previewed here</li>
      </ul>
      <p className="text-sm text-muted-foreground">We only read your GitHub profile (name and avatar) and your email address.</p>
    </main>
  )
}

/** Small build stamp, bottom right, so you can tell which deploy you are looking at. */
function VersionLabel() {
  // The build stamp is for developers; production shows nothing over the workspace.
  if (!import.meta.env.DEV) return null
  const { release, commit, built } = __APP_VERSION__
  const when = new Date(built).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })
  return (
    <span
      className="pointer-events-none fixed right-2 bottom-1 z-50 text-[10px] leading-none text-muted-foreground tabular-nums select-none"
      title={`Built ${new Date(built).toLocaleString()}`}
    >
      v{release} · {commit} · {when}
    </span>
  )
}

/**
 * A legacy "#<runId>" link. Finds the chat whose runIds include it (active chats first, then archived),
 * replaces the hash with "#/c/<chatId>", and falls back to the old run view when no chat has it.
 */
function LegacyRun({ runId, onHome }: { runId: string; onHome: () => void }) {
  const [missing, setMissing] = React.useState(false)

  React.useEffect(() => {
    let alive = true
    ;(async () => {
      for (const archived of [false, true]) {
        let cursor: string | null = null
        for (let i = 0; i < 40; i++) {
          const page: ChatPage | null = await listChats({ archived, cursor, limit: 100 }).catch(() => null)
          if (!page) break
          const hit = page.items.find((c) => c.runIds.includes(runId))
          if (hit) {
            if (alive) location.replace(`#/c/${hit.id}`)
            return
          }
          if (!page.next) break
          cursor = page.next
        }
      }
      if (alive) setMissing(true)
    })()
    return () => { alive = false }
  }, [runId])

  if (missing) return <RunView key={runId} runId={runId} onHome={onHome} />
  return <Spinner className="m-auto size-6" />
}

/** Routes: "" → last chat or new chat · "/new" · "/c/<chatId>" · "/setup" (old setup) · "<runId>" legacy. Signed-out visitors see the sign-in page. */
export function App() {
  const hash = useHash()
  const route = parseRoute(hash)
  const [me, setMe] = React.useState<Me | null | undefined>(undefined)
  const [config, setConfig] = React.useState<Config | null>(null)
  const [error, setError] = React.useState("")
  // The setup choices live in memory only; reloading #/draft returns to setup.
  const [pending, setPending] = React.useState<Pending | null>(null)

  React.useEffect(() => {
    api<Me>("/api/me")
      .then((u) => { setMe(u); return api<Config>("/api/config").then(setConfig) })
      .catch((e) => (e.message === "unauthorized" ? setMe(null) : setError(e.message)))
  }, [])

  // Normalise the URL: "" goes to the last chat (or a new chat), "#new" to "#/new", and a draft with nothing pending to setup.
  React.useEffect(() => {
    if (!config) return
    if (hash === "new") location.replace("#/new")
    else if (route.kind === "draft" && !pending) location.replace("#/setup")
    else if (route.kind === "root") {
      listChats({ limit: 1 })
        .then((p) => location.replace(p.items[0] ? `#/c/${p.items[0].id}` : "#/new"))
        .catch(() => location.replace("#/new"))
    }
  }, [hash, route.kind, pending, config]) // eslint-disable-line react-hooks/exhaustive-deps

  const home = () => { location.hash = "/setup" }

  let body: React.ReactNode
  if (error) body = <p className="m-auto max-w-md p-6 text-center text-sm text-muted-foreground">{error}</p>
  else if (me === null) body = <SignIn />
  else if (!me || !config) body = <Spinner className="m-auto size-6" />
  else if (route.kind === "new" || route.kind === "chat") body = <Workspace config={config} route={route} />
  else if (route.kind === "draft" && pending) body = <DraftView config={config} pending={pending} onHome={home} onStarted={(id) => { setPending(null); location.hash = `/c/${id}` }} />
  else if (route.kind === "legacy") body = <LegacyRun key={route.runId} runId={route.runId} onHome={home} />
  else if (route.kind === "setup" || route.kind === "draft") body = <Setup config={config} onContinue={(p) => { setPending(p); location.hash = "/draft" }} />
  else body = <Spinner className="m-auto size-6" />

  return (
    <MeContext.Provider value={me ?? null}>
    <TooltipProvider>
      <div className="flex h-dvh flex-col bg-background text-foreground">{body}</div>
      <VersionLabel />
    </TooltipProvider>
    </MeContext.Provider>
  )
}

export default App
