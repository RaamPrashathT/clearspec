# Helper says "Online" only after the server answers

Status: ready-for-agent
Type: task

## Problem

`cli-app/src/remote.mjs` (~line 212) logs "Online." as soon as the socket opens, before `UserHub` has accepted the token and `hello`. A socket that opens and then gets rejected or stalls still reads "Online" in the helper window.

Reconnect, backoff, "replaced" (4000) and "rejected" (4401) already work. Leave them as they are.

## Change

- Worker (`web-app/worker/src/user-hub.ts`, where `hello` is handled at ~line 112): after recording the device, send `{ t: "ready" }`.
- Helper: on `open`, log "Connecting…". On `ready`, log "Online.". If no `ready` arrives within 10 s, log "Online." anyway, because an older Worker never sends it. Don't disconnect.
- Older helpers ignore the unknown `ready` message already (there's no `else` branch), so no other compatibility work is needed.

## Acceptance

- New helper + new Worker: "Connecting…" then "Online." within a second.
- New helper + Worker without the change: "Online." after 10 s, and runs still start.
- Removing the device from the web app still prints the "removed" message and exits.
