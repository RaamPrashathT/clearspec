// Types and the one call helper for the run's git panel. Contract: docs/agents/git-panel-contract.md

export type GitOp =
  | "status" | "init" | "stage" | "unstage" | "commit" | "branches" | "checkout"
  | "createBranch" | "refs" | "log" | "push" | "entireEnable" | "entireExplain" | "entireInstall"

/** ISO 8601 date with offset, e.g. "2026-12-07T10:12:00+05:30". */
export type IsoDate = string

export type GitErrorCode =
  | "invalid" | "busy" | "not-repo" | "git" | "entire" | "no-entire" | "no-git" | "timeout"
  | "offline" | "not-live" | "unsupported" | "not-found" | "not-allowed"

/** Whose folder the panel works on: a run's, or (before the first message) an environment's folder on one computer. */
export type GitTarget = { runId: string } | { envId: string; deviceId: string }
export const gitTargetKey = (t: GitTarget) => ("runId" in t ? `run:${t.runId}` : `env:${t.envId}:${t.deviceId}`)

/** A failed call. `code` is the contract's code; unknown codes are kept as sent and shown like "git". */
export class GitCallError extends Error {
  readonly code: GitErrorCode | (string & {})
  readonly status: number
  constructor(message: string, code: string, status: number) {
    super(message)
    this.name = "GitCallError"
    this.code = code
    this.status = status
  }
}

export type EntireState = {
  installed: boolean
  version: string | null
  /** The exact installer command entireInstall would run on this computer. */
  installCommand: string
  configured: boolean
  hooks: boolean
  enabled: boolean
}

export type GitFile = {
  path: string
  origPath?: string
  index: string
  worktree: string
  staged: boolean
  unstaged: boolean
  untracked: boolean
  conflicted: boolean
}

export type StatusResponse =
  | { isRepo: false; root: null; projectDir: string; entire: EntireState }
  | {
      isRepo: true
      root: string
      projectDir: string
      branch: string | null
      detached: boolean
      head: string | null
      upstream: string | null
      ahead: number | null
      behind: number | null
      files: GitFile[]
      truncated: boolean
      entire: EntireState
    }

export type InitResponse = { output: string }
export type StageResponse = { paths: string[] }

export type CommitResponse = {
  sha: string
  shortSha: string
  subject: string
  checkpoint: string | null
  output: string
}

export type BranchInfo = {
  name: string
  current: boolean
  sha: string
  subject: string
  date: IsoDate | null
  upstream: string | null
}

export type BranchesResponse = {
  current: string | null
  branches: BranchInfo[]
  truncated: boolean
}

export type CheckoutResponse = { branch: string; output: string }
export type CreateBranchResponse = { branch: string; checkedOut: boolean }

export type Ref = { ref: string; name: string; sha: string; subject: string; date: IsoDate | null }

export type RefGroup = "branch" | "tag" | "remote" | "entire"

export type RefsResponse = {
  groups: { branch: Ref[]; tag: Ref[]; remote: Ref[]; entire: Ref[] }
  truncated: { branch: boolean; tag: boolean; remote: boolean; entire: boolean }
}

export type LogCommit = {
  sha: string
  shortSha: string
  subject: string
  author: string
  date: IsoDate
  checkpoint: string | null
}

export type LogResponse = { branch: string | null; commits: LogCommit[] }

export type PushResponse = { branch: string; upstream: string; setUpstream: boolean; output: string }
export type EntireEnableResponse = { output: string; entire: EntireState }
export type EntireExplainResponse = { id: string; text: string }
export type EntireInstallResponse = { output: string; installed: boolean; version: string | null }

/** The contract's op → response map, so callers get the right type from the op name. */
export type GitResponses = {
  status: StatusResponse
  init: InitResponse
  stage: StageResponse
  unstage: StageResponse
  commit: CommitResponse
  branches: BranchesResponse
  checkout: CheckoutResponse
  createBranch: CreateBranchResponse
  refs: RefsResponse
  log: LogResponse
  push: PushResponse
  entireEnable: EntireEnableResponse
  entireExplain: EntireExplainResponse
  entireInstall: EntireInstallResponse
}

/**
 * POST /api/sessions/:runId/git with { op, args }, or POST /api/environments/:envId/git with { deviceId, op, args }.
 * Same cookie auth as the other actions, so no headers beyond the JSON content type. Resolves with the op's response;
 * rejects with a GitCallError carrying the contract's code.
 */
export async function gitCall<K extends GitOp>(target: GitTarget, op: K, args?: Record<string, unknown>): Promise<GitResponses[K]> {
  const url = "runId" in target ? `/api/sessions/${target.runId}/git` : `/api/environments/${encodeURIComponent(target.envId)}/git`
  const body: Record<string, unknown> = args === undefined ? { op } : { op, args }
  if (!("runId" in target)) body.deviceId = target.deviceId
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    const error = typeof data?.error === "string" && data.error ? data.error : `HTTP ${res.status}`
    const code = typeof data?.code === "string" ? data.code : "git"
    throw new GitCallError(error, code, res.status)
  }
  return data as GitResponses[K]
}

/**
 * The text to show for a failed call. The contract's own text is shown for most codes; offline and not-live have no
 * text of their own, so they get a plain sentence.
 */
export function gitErrorText(e: unknown): string {
  if (!(e instanceof GitCallError)) return e instanceof Error ? e.message : "Something went wrong."
  if (e.code === "offline") return "This computer is not connected. Git works again when it reconnects."
  if (e.code === "not-live") return "This run isn't open on that computer any more. Start a new run in this folder to use git here."
  return e.message || "Git failed."
}
