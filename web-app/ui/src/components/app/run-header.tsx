import * as React from "react"
import { cn } from "cn"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { resetText } from "@/lib/api"
import type { Limit, Me } from "@/lib/types"

/** Run state as a dot and a word. "you" = the run is waiting on the developer. */
const STATUS: Record<string, { label: string; tone: "work" | "you" | "quiet" | "bad" }> = {
  starting: { label: "Starting", tone: "work" },
  reconnecting: { label: "Reconnecting…", tone: "quiet" },
  running: { label: "Working", tone: "work" },
  waiting: { label: "Needs you", tone: "you" },
  idle: { label: "Your turn", tone: "you" },
  done: { label: "Done", tone: "quiet" },
  stopped: { label: "Stopped", tone: "quiet" },
  interrupted: { label: "Interrupted", tone: "quiet" },
  error: { label: "Error", tone: "bad" },
  draft: { label: "New run", tone: "quiet" },
}

export function StatusDot({ status, className }: { status: string; className?: string }) {
  const st = STATUS[status] ?? { label: status, tone: "quiet" as const }
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-2 text-sm whitespace-nowrap", st.tone === "you" ? "font-medium text-primary" : st.tone === "bad" ? "text-destructive" : "text-muted-foreground", className)}>
      <span className={cn("size-2 rounded-full", st.tone === "work" ? "animate-pulse bg-primary" : st.tone === "you" ? "bg-primary" : st.tone === "bad" ? "bg-destructive" : "bg-muted-foreground/48")} aria-hidden="true" />
      {st.label}
    </span>
  )
}

export function LimitBar({ limit, compact }: { limit: Limit; compact?: boolean }) {
  const tone = limit.percent >= 90 ? "bg-destructive" : limit.percent >= 70 ? "bg-warn" : "bg-primary"
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex items-center gap-2 text-xs whitespace-nowrap text-muted-foreground" />}>
        <span className="text-foreground">{limit.label}</span>
        <span className="h-1 w-16 overflow-hidden rounded-full bg-secondary" aria-hidden="true">
          <span className={cn("block h-full", tone)} style={{ width: `${Math.min(100, limit.percent)}%` }} />
        </span>
        <span className="font-mono">{limit.percent}%</span>
        {!compact && <span>{resetText(limit.resetsAt)}</span>}
      </TooltipTrigger>
      <TooltipContent>{limit.label} plan usage · {resetText(limit.resetsAt)}</TooltipContent>
    </Tooltip>
  )
}

export const MeContext = React.createContext<Me | null>(null)

/**
 * The top of every page: the name on the left, the developer's avatar (with sign out) on the right.
 * On a run, the run's name and state follow the app name, so "needs you" is visible from anywhere on the screen.
 */
export function PageHeader({ onHome, title, status }: { onHome?: () => void; title?: string; status?: string }) {
  const me = React.useContext(MeContext)
  const name = "text-sm font-semibold tracking-tight"
  return (
    <header className="flex h-10 w-full shrink-0 items-center justify-between gap-2 border-b px-3">
      <div className="flex min-w-0 items-center gap-2">
        {onHome
          ? <button type="button" onClick={onHome} className={cn("h-8 shrink-0 rounded-md", name)} title="Back to setup">clearspec</button>
          : <span className={name}>clearspec</span>}
        {title && <><span aria-hidden="true" className="text-muted-foreground/64">/</span><span className="truncate" title={title}>{title}</span></>}
        {status && <StatusDot status={status} className="ms-2 text-xs" />}
      </div>
      {me && (
        <>
          <button type="button" popoverTarget="account" aria-label={`Account: ${me.login}`} className="grid size-8 place-items-center rounded-full">
            <span className="relative grid size-6 place-items-center overflow-hidden rounded-full bg-secondary text-xs font-medium uppercase">
              {me.login.slice(0, 1)}
              {me.avatar && <img src={me.avatar} alt="" className="absolute inset-0 size-full object-cover" onError={(e) => { e.currentTarget.hidden = true }} />}
            </span>
          </button>
          <div id="account" popover="auto" className="fixed inset-auto top-10 right-2 m-0 w-48 gap-2 rounded-md bg-popover p-3 text-popover-foreground shadow-float-lg open:grid">
            <p className="truncate font-medium">{me.login}</p>
            <a href="/auth/logout" className="flex h-8 items-center justify-center rounded-md border border-input font-medium hover:bg-muted">Sign out</a>
          </div>
        </>
      )}
    </header>
  )
}
