# Plan: clearspec as a conductor over Matt Pocock's skills

Status: agreed in a grilling session on 2026-12-03 (Q1–Q15 below, all accepted). Not started.

## Goal

Replace clearspec's homemade interview and spec format with Matt Pocock's skills, unedited, and make the web app a good front end for them.

```
Open chat → CLI checks docs/agents/ → (missing) setup questions in the web UI
Idea + attachments → grill-with-docs rounds in the web UI → "Write the spec" → to-spec
→ .scratch/<slug>/spec.md  (+ GLOSSARY.md, docs/adr/ written during grilling)
```

Out of this cut: mockups, prior-art research, choosing Osmani or other skills, phases and modules (already removed).

## Decisions

| # | Decision |
|---|---|
| Q1 | Issue tracker is always **local markdown**; the conductor pre-answers setup's tracker question. Spec lands at `.scratch/<slug>/spec.md`. |
| Q2 | Remove the old engine: `check.mjs`, `requirements-template.md`, `questions.md` and trace checks. Wireframe scripts stay, parked, untouched. |
| Q3 | No prior-art web research step. Pure Pocock. Add back as an optional pre-step only if questions get shallow. |
| Q4 | Pocock skills are copied unedited into `skills/clearspec/vendor/mattpocock/`, commit pinned, shipped in the npm package (MIT, licence file kept). |
| Q5 | Setup may write the `## Agent skills` block to the user's `CLAUDE.md`/`AGENTS.md` and `docs/agents/*`. The web UI lists the files written. |
| Q6 | Grilling ends with a **Write the spec** button. `to-spec` runs only after it. |
| Q7 | Unanswered questions in a round come back next round. Each question has an **Accept recommendation** button. |
| Q8 | `/clearspec` still works in plain Claude Code: `ask_user` when present, otherwise the ❓/➡️ chat format. The app parses that format as a fallback. |
| Q9 | Preview pane tabs: **Spec** (`.scratch/<slug>/spec.md`), **Glossary** (`GLOSSARY.md`), **Decisions** (`docs/adr/*`), live from disk. |
| Q10 | Stepper: **Setup → Idea → Grilling → Spec**, each step set by a real event. Round counter during grilling ("Round 3 · 14 answered"). |
| Q11 | One question dock: shows options when a question has them, otherwise a text box plus **Accept recommendation**. Free text always available. |
| Q12 | Attachments: PNG/JPG, PDF, MD/TXT, CSV; 10 MB each, 5 per message; saved to `.scratch/<slug>/attachments/`. |
| Q13 | Attachments allowed on any message, including answers, not just the first idea. |
| Q14 | No question cap. The only limit is the per-run budget, with the running cost visible. |
| Q15 | A new chat in a set-up project skips setup, starts a new `.scratch/<new-slug>/`, and reuses the existing glossary and decisions. |

## Steps

Each step ends in something you can see working. Time is for one person who knows the repo.

### 1. Copy in the Pocock skills (1 h)
- `skills/clearspec/vendor/mattpocock/`: `setup-matt-pocock-skills`, `grill-with-docs`, `grilling`, `domain-modeling`, `to-spec`, plus their `LICENSE`.
- Record source repo and commit in `skills/clearspec/vendor/LOCK.json`.
- Done when: `cli-app/scripts/sync-skill.mjs` copies the vendor folder into the package (`npm pack --dry-run` lists it).

### 2. Remove the old engine (1 h)
- Delete `references/questions.md`, `references/critic.md`, `assets/requirements-template.md`, `scripts/check.mjs` and their mentions.
- Leave `scripts/wireframe/`, `assets/wireframe/`, `references/wireframe/` and the API/CLI mockup files in place, unused.
- Done when: CI's `node --check` loop and `cli-app` `npm test` pass.

### 3. Write the conductor `SKILL.md` (half a day)
Short, and only about wiring; the vendored skills hold the method.
1. **Setup:** if `docs/agents/issue-tracker.md` is missing, read `vendor/mattpocock/setup-matt-pocock-skills/SKILL.md` and run it, answering the tracker section with "Local markdown" yourself.
2. **Idea:** read the idea and every file under `.scratch/<slug>/attachments/`.
3. **Grill:** read `grill-with-docs`, then `grilling` and `domain-modeling`. Wherever a vendored skill says "Call the Skill tool with X", read `vendor/mattpocock/X/SKILL.md` instead.
4. **Ask:** send every round through `ask_user` (question, recommended answer, options only when the choice is closed). Without `ask_user`, use grilling's ❓/➡️ format in chat.
5. **Gate:** when the frontier is empty, ask one `ask_user` question with header `Ready` and options "Write the spec (Recommended)" / "Keep grilling". The UI draws it as the button (Q6).
6. **Spec:** read `to-spec` and publish to `.scratch/<slug>/spec.md`. Its seams check goes through `ask_user` too.
- Done when: a run in plain Claude Code (no app) goes setup → grilling → spec on a sample idea.

### 4. Question protocol (half a day)
- `cli-app/src/mcp-bridge.mjs`: `ask_user` question gets `recommended` (string); `options` becomes optional (0–4).
- Claude adapter (`cli-app/src/adapters/claude-sdk.mjs`): use the same `ask_user` tool (in-process SDK MCP server) instead of `AskUserQuestion`, so every agent has one channel with no 4-question limit.
- `cli-app/src/prompt.mjs`: `formatAnswers` marks unanswered questions "not answered, ask again next round" (Q7); fallback parser for the ❓/➡️ format.
- Done when: `test/smoke.mjs` covers an open question, an options question and a partly answered round.

### 5. CLI: setup check, kickoff, outputs, attachments (half a day)
- On run start, check `docs/agents/issue-tracker.md` in the project and emit a `setup` event (`done` / `needed`).
- Rewrite `buildKickoff` for the conductor.
- `session.scanOutputs`: report `.scratch/*/spec.md`, `GLOSSARY.md`, `docs/adr/*.md` instead of `clearspec/<name>/`.
- Attachment save: accept files from the app, check type and size (Q12), write to `.scratch/<slug>/attachments/`, add their paths to the message sent to the agent.
- Done when: smoke test sees outputs and a saved attachment.

### 6. Worker: attachments and file serving (half a day)
- Upload endpoint in `web-app/worker/src/index.ts` → relay to the runner over the existing WebSocket RPC.
- Serve `.scratch/`, `GLOSSARY.md` and `docs/adr/` through `/files/<run>/…`.
- Done when: `test/e2e.mjs` uploads a file and reads it back.

### 7. Web UI (1–2 days)
- **Question dock** (`question-dock.tsx`): whole round at once; options or text box + **Accept recommendation**; skip allowed; `Ready` question drawn as the **Write the spec** button.
- **Composer:** attach button, chips for attached files, limits from Q12.
- **Stepper** (`run-header.tsx`, `use-run.ts`): Setup → Idea → Grilling → Spec from real events; drop the text regexes. Round counter and running cost.
- **Preview pane:** Spec / Glossary / Decisions tabs.
- **Setup notice:** list the files setup wrote (Q5).
- Done when: a full run in the web app on the HRMS attendance idea reaches a spec.

### 8. End-to-end check (1 h)
- Run the HRMS attendance idea through the web app with Claude, and one non-Claude agent.
- Note: number of rounds, number of questions, cost, and whether anything stopped early.

## Total

About 4–5 days.

## Later (not this cut)

- Mockups back, after the spec (and the attendance-grid `matrix` / `custom` nodes).
- Choosing the interviewer: Pocock, Osmani, or another vendor folder.
- Optional prior-art research step.
- Web UI visual redesign.
