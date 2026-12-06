# Keep the device list when a refresh fails

Status: ready-for-agent
Type: task

## Problem

`web-app/ui/src/views/setup.tsx` turns a failed `/api/connectors` call into an empty list (`.catch(() => [])`, lines ~72 and ~150). When Wi-Fi blips or the session expires, every paired computer disappears and the selected one is cleared. That makes it look like the pairing was lost.

## Change

- On a failed refresh, keep the last list and the current selection. Show one quiet line, "Couldn't refresh devices", with a Retry button.
- If the response is 401, say "Signed out. Sign in again" and link to sign-in. Don't show the empty "Add a computer" state.
- Refresh again when the window regains focus or comes back online (`focus`, `online` events).

Only `setup.tsx` changes, plus `lib/api.ts` if it needs to expose the status code.

## Acceptance

- Paired computer is listed. Stop the dev Worker and refocus the tab: the computer stays listed and the "Couldn't refresh" line shows.
- Start the Worker again and refocus: the line goes away and the status updates.
- An expired session shows the sign-in message, not an empty list.
