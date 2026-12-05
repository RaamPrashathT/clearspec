# Attachment cap of 6 MiB everywhere

Status: ready-for-agent
Type: task

## Problem

Attachments are capped at 10 MiB per file, but each file is stored in one Durable Object SQLite row (Cloudflare caps a row at about 8 MB). A 9 MiB file passes the UI check and then fails on write.

The cap is defined in three places:
- `web-app/ui/src/lib/api.ts:16`
- `web-app/worker/src/index.ts:171`, plus the "larger than 10 MB" message at ~185
- `cli-app/src/session.mjs:10`

## Change

Change those three constants to `6 * 1024 * 1024` and update the messages to "6 MB". Nothing else changes. The 900 KiB preview cap in `remote.mjs` stays as it is.

## Acceptance

- A 5 MiB file attaches and reaches the helper intact.
- A 7 MiB file is refused in the UI with the 6 MB message, and refused by the Worker before any storage write (test with curl).
- Files attached before the change still open.
