# Sidebar shows each chat's true state

Status: ready-for-agent
Type: task
Findings: F4, F5, F6

## Problem

The chat status in UserHub only changes on run events or when a device says hello (`reconcileLive` in `worker/src/user-hub.ts`). Runs that were abandoned stay "running" for good. The row's running dot (`chat-row.tsx` ~289) is a static grey that looks like quiet text. A chat that is idle and waiting for the developer gets no marker once read.

## Change

- **Worker:** when the chat list is read, take each chat still in starting/running/waiting whose `last_activity` is older than 10 minutes:
  - ask its latest run object for its state (the existing interrupt-and-report path, or a read-only state call if one exists);
  - write that state back;
  - if the run can't be reached, mark the chat `ended`.

  Do this in the background (`waitUntil`) so the list call stays fast. The next list read or hub push carries the fix.
- **Row markers** (`chat-row.tsx`):
  - working (starting/running): animated dot in the primary tone, `motion-reduce` static;
  - your turn (idle, not unread): hollow primary ring;
  - needs you (waiting): filled primary dot;
  - unread finished: as today;
  - ended/unknown: none.

  Each gets an sr-only label.

## Acceptance

- **e2e:** start a run, kill the helper without a clean stop, and age the chat's `last_activity` (test hook or a short timeout via env). The chat list then reports the chat as ended, not running.
- **Browser:** the 8 old "running" chats no longer show a running dot. A live mock run shows an animated dot. After the agent finishes and the chat is opened, it shows the ring.
- **Done line:** passes.
