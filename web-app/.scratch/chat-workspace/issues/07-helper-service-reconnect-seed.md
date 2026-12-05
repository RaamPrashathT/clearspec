# Helper: reconnect backoff, live-run hello, seeded start, service install

Status: resolved
Type: task

## Problem

The helper (`cli-app`) can't tell the web app which runs it is still bridging, so the Worker can't mark lost runs `interrupted`. Its reconnect loops retry with a fixed-ish schedule and no jitter. A chat continued on another agent has no way to hand over its transcript. And there is no way to run `clearspec connect` at logon on Windows.

## Change

- `hello` carries `runs: [...]` (ids of runs this process is bridging). Connect with `Authorization: Bearer` and keep `?token=`.
- Both reconnect loops use `random(0, min(30 s, 1 s * 2^attempt))`, reset when a connection opened. Rejected/replaced/revoked handling is unchanged.
- A start body with a non-empty `seed` adds the conversation-so-far block to the kickoff; `idea` may be empty.
- `clearspec service install|status|uninstall` (Windows: Task Scheduler logon task). `connect` takes `~/.clearspec/connect.lock` so a second window exits instead of fighting the first.

## Acceptance

- `node --check` passes on every changed file; `node test/smoke.mjs` passes.
- `clearspec service status` runs on Windows and reports whether the task exists.
- Starting a run with `seed` and an empty `idea` builds a kickoff containing the seed block.
- A second `clearspec connect` prints "Already connected in another window (pid N)." and exits 0.
