# Contract: conductor wiring between CLI, Worker and UI

The single source of truth for steps 4–7 of `2026-12-03-pocock-conductor.md`. All three parts (cli-app, web-app/worker, web-app/ui) build against this. Do not change a shape here without changing all three.

The skill itself is `skills/clearspec/SKILL.md` (conductor) + `skills/clearspec/vendor/mattpocock/*` (unedited). The old `REQUIREMENTS.md` / `clearspec/<name>/` / mockups outputs are gone from the flow.

## 1. Questions

`ask_user` tool input (MCP bridge, and the in-process tool for Claude):

```ts
type Question = {
  question: string            // one full sentence
  header?: string             // topic chip, ≤ 12 chars. "Ready" = the Write-the-spec gate
  recommended?: string        // the agent's recommended answer (grilling: "yes" accepts it)
  multiSelect?: boolean       // only meaningful with options
  options?: { label: string; description?: string; preview?: string }[] // 0 or 2–4. Absent = open question
}
ask_user({ questions: Question[] })   // 1–12 questions per call (one grilling round)
```

- The `question` event the CLI emits is unchanged in shape: `{ type: "question", id, questions: Question[] }`.
- Answer from the UI: `POST /api/sessions/:id/answer { id, value }` where `value` is `{ [questionText]: string | string[] | null }`. `null` (or missing) = skipped.
- The UI sends the literal recommended text when the developer presses **Accept recommendation**.
- `formatAnswers` (cli-app/src/prompt.mjs) renders a skipped question as `→ (not answered: ask it again next round)` and ends with `Continue the clearspec skill from here.`
- Fallback when an agent writes a round in chat instead of calling `ask_user`: a message containing lines `❓ **Q<n>** - **<title>**: <body>` each followed by `➡️ <recommended>` is parsed into `Question[]` (header = title, recommended = the ➡️ text, no options) and emitted as a `question` event, same as `clearspec-questions` blocks today.

## 2. Session start, slug, setup

- On `POST /api/sessions` the CLI picks `slug` = 2–4 words from the idea's first line, filler words dropped (a–z0–9, ≤ 40 chars), suffixed `-2`, `-3`… if `.scratch/<slug>/` exists. Stored on the session; `summary()` includes `slug`.
- The CLI checks `<projectDir>/docs/agents/issue-tracker.md` and emits at start:
  `{ type: "setup", state: "done" | "needed" }`.
  While `needed`, when that file appears, emit `{ type: "setup", state: "done", files: string[] }` where `files` lists, relative to projectDir, whichever exist of `CLAUDE.md`, `AGENTS.md`, `docs/agents/*.md`.
- Kickoff (`buildKickoff`) tells the agent: skill dir, project dir, `slug`, setup state, attachments already saved, and the idea. Claude is told to use the `ask_user` tool (not AskUserQuestion).

## 3. Outputs

`outputs` event, replacing the old shape:

```ts
type Outputs = {
  type: "outputs"
  spec: { path: string; mtime: number } | null        // ".scratch/<slug>/spec.md"
  glossary: { path: string; mtime: number } | null    // "GLOSSARY.md"
  adrs: { path: string; mtime: number }[]             // "docs/adr/0001-x.md", sorted by path
  attachments: string[]                               // ".scratch/<slug>/attachments/<file>"
}
```

All paths are relative to projectDir, with forward slashes. Only files that this run created or changed are listed, except `glossary` and `adrs`, which are always listed if present (they are shared across features).

## 4. Files to the cloud

The runner (cli-app/src/remote.mjs `syncFiles`) uploads, with the existing `{ t: "file", path, data, mtime }` message, every file in the outputs plus files under `docs/agents/`. `path` is relative to projectDir (e.g. `.scratch/hrms/spec.md`, `GLOSSARY.md`). The Worker serves them at `GET /files/<runId>/<path>` unchanged.

## 5. Attachments

Allowed: `.png .jpg .jpeg .pdf .md .txt .csv`; ≤ 10 MB each; ≤ 5 per message. Checked in the UI, the Worker and the CLI.

1. UI: `POST /api/sessions/:runId/attach` as `multipart/form-data`, field `files` (repeatable). Response `{ files: [{ name, size }] }`, names sanitised (`[^a-zA-Z0-9._-]` → `-`).
2. Worker: stores each file in the Run DO `files` table at path `.attachments-in/<name>` and forwards to the runner `{ t: "cmd", cmd: "attach", body: { files: [{ name, size }] } }`.
3. Runner (remote.mjs): on `cmd: "attach"`, downloads each with `GET <server>/runner/<runId>/attachment/<name>?token=<runToken>` (Worker endpoint, run-token auth, returns the bytes), then calls engine `POST /api/sessions/:id/attach { files: [{ name, base64 }] }`.
4. Engine (server.mjs): re-checks type/size, writes to `<projectDir>/.scratch/<slug>/attachments/<name>` (suffix `-2` on clash), emits `{ type: "attachments", files: string[] }` (paths relative to projectDir) and refreshes outputs. It does not message the agent.
5. UI then sends the message (or answer) as usual; the composer appends a line `Attached: .scratch/<slug>/attachments/a.png, …` to the text it sends, using the paths from the `attachments` event. The first idea is different: see §6.

## 6. First message with attachments

The idea is sent as part of `POST /api/sessions` today (kickoff). With attachments, the UI: creates the run with the idea, then immediately uploads attachments; the CLI holds the kickoff until either 30 s pass with no `attach` command or the first `attach` has been saved, whichever is first, if the create body has `attachments: n > 0`. Kickoff then lists the saved attachment paths.

## 7. Stepper (UI only, from events)

| Step | Becomes current when |
|---|---|
| Setup | `setup` event with `needed` (skipped → marked done if first `setup` event is `done`) |
| Idea | `setup` `done` |
| Grilling | first `question` event after setup is done |
| Spec | `outputs.spec` is non-null |

Round counter: rounds = number of `question` events after setup done (excluding the `Ready` question); answered = non-null answers. Cost from the existing `usage` event.

## 8. Ready gate

A `question` event whose single question has `header === "Ready"` is drawn as a prominent **Write the spec** button plus a smaller **Keep grilling** button, not as the normal dock. Clicking sends the matching option label as the answer.

## 9. Skills installed into the project

Before the kickoff the CLI (`src/install-skills.mjs`) copies the conductor (without `vendor/`) and `setup-matt-pocock-skills`, `grill-with-docs`, `grilling`, `domain-modeling`, `to-spec`, `to-tickets` into `<project>/.claude/skills/` and `.agents/skills/`, with entries in `skills-lock.json` (npx skills format, plus `installedBy: "clearspec"`). Missing → installed; ours at an older commit → refreshed; present without our lock entry → kept untouched. The kickoff's skill dir is the project's `clearspec` copy. Event: `{ type: "skills", installed: string[], refreshed: string[], kept: { name, commit }[], current: string[] }`.
