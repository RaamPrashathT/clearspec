# Workspace contract (shared by all four build tickets)

Implements both plans in docs/plans/2026-12-05-*.md. Storage stays in the existing Durable Objects: UserHub SQLite (per user) and Run (per run). No D1. Existing routes and messages keep working.

## Domain
- **Device** = existing Connector (id, name, online, lastSeen…).
- **Environment** `{ id, name, agentId, model, effort, targets: Record<deviceId, folder>, icon?, createdAt }`.
- **Chat** `{ id, title, envId: string|null, deviceId, agentId, agentName, model, projectDir, status, lastActivity, archived: boolean, pinned: boolean, icon: string, unread: boolean, runIds: string[] }`.
  - `id` = the first run's id. Every legacy run is its own chat (backfilled lazily from the `runs` table).
  - `status` = the latest run's state (`starting|running|waiting|idle|done|stopped|error|interrupted`). **Needs you** = `waiting`.
- **Run** = existing. Gains `chatId` and the `interrupted` state.

## Worker API (all owner-scoped, JSON)
| Method | Path | Body / query | Returns |
|---|---|---|---|
| GET | /api/environments | | Environment[] |
| POST | /api/environments | `{name, agentId?, model?, effort?, targets?}` | Environment |
| POST | /api/environments/:id | partial Environment | Environment |
| POST | /api/environments/:id/delete | | `{ok}` (chats keep `envId` but show under Recent) |
| GET | /api/chats | `q` (title/env name contains), `env`, `archived=1`, `pinned=1` or `0`, `needs=1`, `cursor`, `limit` (default 50) | `{ items: Chat[], next: string\|null }`, ordered by lastActivity desc |
| GET | /api/chats/:id | | `{ chat: Chat, runs: SessionSummary[] }` (oldest first) |
| POST | /api/chats/:id | `{ title?, archived?, pinned?, icon?, envId? }` (archiving unpins) | Chat |
| POST | /api/chats/:id/delete | | `{ok}`; stops a live run, deletes run storage + index row (tombstoned so a replay can't recreate it) |
| GET | /api/devices/:id/capabilities | | `{ agents: [{ id, name, available, signedIn?, models: [{id,label,efforts?}], defaultModel? }], at }`, cached; `{agents:[],at:0}` if never seen |
| POST | /api/sessions | existing body + optional `chatId`, `envId`, `seedFromRunId` | `{ id, chatId }` |
| GET | /api/sessions | unchanged | unchanged |

- `/api/agent-info` (existing) also writes its result into the capability cache for that device+agent.
- `POST /api/sessions` with `chatId` + `seedFromRunId`: the old run must not be `running`/`starting` (409 otherwise). The worker stops it, builds a plain-text transcript from that run's user/agent messages and Q&A, and sends it to the helper as `body.seed`. The new run's first event is `{type:"divider", label:"Continued with <agentName> · <model>"}`. Its chat row gets the new run appended.
- A chat row is updated on run state change (Run DO → UserHub `touchChat(runId, {status, lastActivity})`).
- `unread` is set when a chat's status becomes `idle` or `done`, and cleared by `GET /api/chats/:id` or `POST /api/chats/:id {read: true}`. The sidebar shows a dot: grey running, orange waiting, blue unread.
- Device presence: on the connector `hello`, the helper sends `runs: string[]` (its live run ids). The worker marks runs on that device that are `starting|running|waiting` and not in the list as `interrupted` (transcript kept).
- Device credentials can also be sent as `Authorization: Bearer <token>` on `/ws/connector`; the `?token=` query keeps working.

## Helper (cli-app)
- `hello` includes `runs: [...]`.
- Reconnect backoff: exponential, cap 30 s, full jitter. Rejected/replaced handling unchanged.
- `body.seed` (string) on start: prepend it to the kickoff as "Conversation so far (from another agent): …" and tell the agent to continue from it and from the files already in the folder.
- `clearspec service install|status|uninstall`: Windows uses a Task Scheduler logon task (`schtasks /Create /SC ONLOGON /TN clearspec-connect /RL LIMITED`) running `clearspec connect` via the installed node + script path. Restart on failure is handled by the connect loop. Other OSes print "not supported yet".

## UI (web-app/ui)
Routes (hash): `#/new` new chat · `#/c/<chatId>` chat · `#/setup` old setup page (kept) · `#<runId>` legacy → resolves to `#/c/<chatId>`. `""` → last chat or `#/new`.

`src/lib/workspace.tsx` (already written) exports `WorkspaceContext`. The shell (ticket 08) provides it; the center (ticket 09) consumes it.

Layout: left sidebar 264px, collapsible to a 48px rail (one-line device picker on top; New chat; Search; Pinned; environments with their chats; Recent; the account at the bottom, whose menu holds the theme, Archived and Sign out), center column max 720px with the composer at the bottom, and a right panel that appears only when there are artifacts or the user opens Skills. Below 768px the sidebar is a drawer and the panel is a sheet.
