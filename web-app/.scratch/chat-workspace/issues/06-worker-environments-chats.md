# Worker: environments, chats, history, presence, agent switch

Status: resolved
Type: task

## Problem

The Worker only knows runs. There is no environment, no chat (a group of runs that continue one conversation), no capability cache per computer, and no way to mark runs interrupted when a computer reconnects without them.

## Change

- Environments and chats stored in UserHub SQLite (`CREATE TABLE IF NOT EXISTS`); chats backfilled lazily from `runs`.
- Chat routes: list (search, filters, cursor), detail with runs, update, delete (tombstone).
- Run state changes touch the owner's chat row through `UserHub.touchChat`.
- Connector `hello` marks runs missing from the helper's live list as `interrupted`.
- Capability cache written by `/api/agent-info`, read by `GET /api/devices/:id/capabilities`.
- `POST /api/sessions` accepts `chatId` and `seedFromRunId` (agent switch with a plain-text transcript seed).
- `/ws/connector` accepts `Authorization: Bearer <token>`.

Worker only (`web-app/worker/src`). Existing routes, messages and tables unchanged.

## Acceptance

- Every "Worker API" row and worker bullet in `contract.md` is implemented.
- `npx tsc --noEmit -p worker` passes in `web-app`.
- Existing routes keep working.
