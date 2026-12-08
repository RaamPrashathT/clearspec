# Git panel contract (UI ↔ Worker ↔ helper)

One run's git panel. Every operation runs on the developer's computer (`clearspec connect`), in that run's
project folder, with fixed git argv (no shell). Implementation: `cli-app/src/git.mjs`, wired through
`cli-app/src/server.mjs` (`POST /api/sessions/:sid/git`), `cli-app/src/remote.mjs` (connector rpc `git`),
`web-app/worker/src/user-hub.ts` (`rpcResult`) and `web-app/worker/src/index.ts` (`gitPanel`).

## Request

One endpoint for every op. Same cookie auth as the other run actions; only the run's owner gets an answer.

```
POST /api/sessions/:runId/git
Content-Type: application/json

{ "op": GitOp, "args"?: object }
```

`runId` is the run's id (`RunSummary.id`, `/^[a-f0-9]{8,24}$/`). Use the chat's latest run. `args` is
per op (below); omit it when the op takes none.

Success: HTTP 200, body is the op's response type below. Nothing else wraps it.

### Before the first message: an environment's folder

The new-chat screen has the same panel (Git tab only) for the selected environment on the selected computer:

```
POST /api/environments/:envId/git
Content-Type: application/json

{ "deviceId"?: string, "op": GitOp, "args"?: object }
```

Owner-only like the other environment routes (an environment or computer that isn't yours → `not-found`). The
Worker takes the folder from the environment's `targets[deviceId]` (`deviceId` may be left out when the environment
names exactly one computer; no folder there → `invalid`) and sends connector rpc `gitEnv` `{ projectDir, op, args }`
to that computer. Same ops, responses, errors and limits as the run route, except:

- `"not-allowed"` (403): the helper doesn't serve that folder (see below). Nothing ran.
- `"not-live"` never happens; `busy` is true only while a run of this helper in the same folder is `starting`/`running`.
- No `--agent` is passed to `entire enable` (no run, so no agent yet).
- An older helper without `gitEnv` → `unsupported`.

**Folder trust (helper side, `cli-app/src/server.mjs`, engine route `POST /api/env-git`).** The helper never takes
the cloud's word for a folder. `projectDir` is resolved with `realpath`; it must be an existing directory and equal
(case-insensitive on Windows) one of the folders this helper itself recorded: its default project (`clearspec connect
[project]`), the folder of every run it started, and every folder picked in its own folder dialog (`pick-folder`, i.e.
Browse in the environment flow). These are kept in `~/.clearspec/folders.json` (next to `connector.json`, or
`$CLEARSPEC_HOME`) so they survive a restart. A parent or child of a recorded folder doesn't count. A folder typed or
edited in the cloud without Browse on this computer is refused with `not-allowed` until it's picked there or a run
starts in it.

## Error

Any non-200:

```ts
type GitError = { error: string; code: GitErrorCode }
type GitErrorCode =
  | "invalid"      // 400: bad input (path outside the project, not in status, bad branch name, empty message…), or the op isn't possible (no upstream and no origin, detached HEAD, branch exists…)
  | "busy"         // 409: the agent is working; changes are refused. Reads still work.
  | "not-repo"     // 409: the folder isn't a git repository (offer `init`)
  | "git"          // 409: git itself failed; `error` is git's stderr (commit hook failed, checkout would lose changes, push rejected, nothing to commit…)
  | "entire"       // 409: the Entire CLI ran and failed; `error` is its output
  | "no-entire"    // 409: Entire isn't installed
  | "no-git"       // 409: git isn't installed on the computer
  | "timeout"      // 409: the command took too long and was stopped (30 s; commit 60 s; push and entire enable 120 s)
  | "offline"      // 409: the run's computer isn't connected
  | "not-live"     // 409: the run isn't open in `clearspec connect` any more (the helper was restarted since the run started)
  | "unsupported"  // 409: the computer runs an older clearspec without the git panel; `error` says how to update
  | "not-found"    // 404: no such run, or not yours
  | "not-allowed"  // 403: environment route only; the computer doesn't serve that folder
```

Show `error` as text (it can be several lines; keep whitespace, e.g. `white-space: pre-wrap`).
Unknown codes: treat like `"git"`.

## When the run is busy

The helper refuses `init`, `stage`, `unstage`, `commit`, `checkout`, `createBranch`, `push`,
`entireEnable`, `entireInstall` with `code: "busy"` while the run's state is `"starting"` or `"running"`. `status`,
`branches`, `refs`, `log`, `entireExplain` always work.

The UI already has the run's state: the run WebSocket's `status` events (`{ type: "status", state }`) and
`RunSummary.state`. Treat `state === "starting" || state === "running"` as busy: disable the change buttons
and show why. `"waiting"` (agent asked a question), `"idle"`, `"done"`, `"stopped"`, `"error"`,
`"interrupted"` are not busy. The helper is the authority; handle `"busy"` anyway (a race). Refresh `status`
when the state leaves busy, and after every successful change.

Ops on one folder run one at a time on the helper; a second click waits for the first.

## Ops

```ts
type GitOp =
  | "status" | "init" | "stage" | "unstage" | "commit" | "branches" | "checkout"
  | "createBranch" | "refs" | "log" | "push" | "entireEnable" | "entireExplain" | "entireInstall"

/** ISO 8601 date with offset, e.g. "2026-12-07T10:12:00+05:30". */
type IsoDate = string
```

### status — `args`: none

```ts
type EntireState = {
  installed: boolean        // `entire --version` (or `entire version`) ran: from PATH, else from the installers'
                            // folders (~/.local/bin; Windows also Scoop shims; else Homebrew bins), so a fresh install
                            // is seen without restarting the helper
  version: string | null    // first line of its output
  installCommand: string    // the exact command entireInstall would run on this computer (shown before installing)
  configured: boolean       // .entire/settings.json or .entire/settings.local.json exists at the repo root
  hooks: boolean            // a git hook (prepare-commit-msg, commit-msg, post-commit, pre-push) mentions "entire"
  enabled: boolean          // configured && hooks && settings don't say "enabled": false
}

type GitFile = {
  path: string              // repo-root relative, "/" separators, unquoted; a folder of untracked files ends in "/"
  origPath?: string         // renames/copies: the old path
  index: string             // one char: "." unchanged, M A D R C T U, "?" untracked
  worktree: string          // one char, same alphabet
  staged: boolean           // has staged changes (will be in the next commit)
  unstaged: boolean         // has unstaged changes (true for conflicts)
  untracked: boolean
  conflicted: boolean       // merge conflict
}

type StatusResponse =
  | { isRepo: false; root: null; projectDir: string; entire: EntireState }
  | {
      isRepo: true
      root: string              // repo top-level folder (absolute, on the developer's computer)
      projectDir: string        // the run's folder; may be inside root
      branch: string | null     // null when detached
      detached: boolean
      head: string | null       // full sha; null before the first commit
      upstream: string | null   // e.g. "origin/main"
      ahead: number | null      // null without an upstream
      behind: number | null
      files: GitFile[]          // at most 1000
      truncated: boolean        // more changes than listed
      entire: EntireState
    }
```

Paths are relative to `root`. If `projectDir` is a subfolder, files outside it are listed (a commit takes
everything staged) but can't be staged or unstaged from the panel.

### init — `args`: none

`git init` in `projectDir`. Refused (`invalid`) if it's already inside a repo.
```ts
type InitResponse = { output: string }
```

### stage / unstage — `args: { paths: string[] }`

1–1000 paths, exactly as `status` listed them (`path`, or `origPath` of a rename). Each must be relative,
inside `projectDir` (after resolving symlinks), and currently listed with something to stage
(`unstaged || untracked || conflicted`) or unstage (`staged`). Otherwise `invalid`, and nothing changes.
`git add -A -- …` / `git restore --staged -- …` (`git rm --cached -r` before the first commit).
```ts
type StageResponse = { paths: string[] }   // the paths acted on, deduplicated
```

### commit — `args: { message: string }`

Trimmed, non-empty, at most 5000 characters. Commits only what is staged; git hooks (Entire's) run.
Nothing staged, missing `user.name`/`user.email`, or a failing hook → `git` with git's message.
```ts
type CommitResponse = {
  sha: string; shortSha: string; subject: string
  checkpoint: string | null   // the commit's Entire-Checkpoint trailer (comma-joined if several)
  output: string              // git's output, including hook output
}
```

### branches — `args`: none

Newest first, at most 200.
```ts
type BranchesResponse = {
  current: string | null
  branches: { name: string; current: boolean; sha: string; subject: string; date: IsoDate | null; upstream: string | null }[]
  truncated: boolean
}
```

### checkout — `args: { name: string }`

An existing local branch. git refuses if uncommitted changes would be overwritten → `git` with its message.
```ts
type CheckoutResponse = { branch: string; output: string }
```

### createBranch — `args: { name: string; checkout?: boolean }`

Name checked with `git check-ref-format --branch`; may not start with `-` or contain `@{` or spaces.
Without `checkout` it branches from HEAD (needs a first commit); with `checkout: true` it switches to it.
```ts
type CreateBranchResponse = { branch: string; checkedOut: boolean }
```

### refs — `args`: none

Each group newest first, at most 200 each.
```ts
type Ref = { ref: string; name: string; sha: string; subject: string; date: IsoDate | null }
type RefsResponse = {
  groups: {
    branch: Ref[]   // refs/heads, minus entire/*
    tag: Ref[]      // refs/tags
    remote: Ref[]   // refs/remotes, minus */HEAD and */entire/*
    entire: Ref[]   // refs/entire/** (checkpoint refs), refs/heads/entire/** (legacy entire/checkpoints/v1, shadow branches), refs/remotes/*/entire/checkpoints/v1
  }
  truncated: { branch: boolean; tag: boolean; remote: boolean; entire: boolean }
}
```
`name` is the short name (`main`, `origin/main`, `v1`, `entire/checkpoints/v1`).

### log — `args: { limit?: number }`

Current branch, newest first. `limit` 1–50, default 20. Empty before the first commit.
```ts
type LogResponse = {
  branch: string | null
  commits: { sha: string; shortSha: string; subject: string; author: string; date: IsoDate; checkpoint: string | null }[]
}
```

### push — `args`: none

Current branch to its upstream; with no upstream and an `origin` remote, to `origin/<branch>` and sets it as
upstream. Never forces. No credential prompts: a push that needs one fails with git's message (`git`);
tell the developer to push once from a terminal.
```ts
type PushResponse = { branch: string; upstream: string; setUpstream: boolean; output: string }
```

### entireEnable — `args`: none

Only on an explicit click; never automatic. Runs
`entire enable --yes --telemetry=false --no-init-repo [--agent <run's agent>]` at the repo root
(`--agent` for Claude Code, Codex, Copilot, Cursor, OpenCode). If it fails or waits for input, the error
says to run `entire enable` in a terminal. Show before running that Entire captures agent transcripts into
git refs that repository readers can see.
```ts
type EntireEnableResponse = { output: string; entire: EntireState }
```

### entireExplain — `args: { id: string }`

A checkpoint id or a commit sha (`/^[0-9A-Za-z]{6,64}$/`), e.g. a `checkpoint` from `log`.
Runs `entire checkpoint explain <id> --no-pager`. Text capped at 256 KB (ANSI colours stripped).
```ts
type EntireExplainResponse = { id: string; text: string }
```

### entireInstall — `args`: none

Installs the Entire CLI for this user on this computer (all projects). Any `args` (non-empty object, array,
string) are refused with `invalid`; refused with `busy` while the run is busy. The command is a fixed argv per
platform, from Entire's README, never built from input; it's `entire.installCommand` from `status`:
- Windows: `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "irm https://entire.com/install.ps1 | iex"`
- macOS/Linux with `brew` on PATH: `brew install --cask entireio/tap/entire`
- otherwise: `bash -c "curl -fsSL https://entire.com/install.sh | bash"`

No shell, stdin closed, 300 s timeout, output capped at 256 KB. A non-zero exit is `entire` with the output.
Afterwards the helper detects Entire again (cache dropped).
```ts
type EntireInstallResponse = { output: string; installed: boolean; version: string | null }
```

## Limits

- Text outputs (`output`, `text`, error messages) are cut at 256 KB with "… (output cut)".
- Request `args` over 200 KB are refused by the Worker.
- Worker waits up to 45 s (commit and explain 75 s, push and entireEnable 150 s, entireInstall 330 s) before answering
  `timeout`.
