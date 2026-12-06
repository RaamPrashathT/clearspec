# Chat workspace: fix what the critique found

Status: ready-for-agent
Source: Impeccable critique of the chat workspace, 5 Dec 2026, scored 23/40 (saved at `.impeccable/critique/2026-12-05T18-08-25Z__web-app-ui-src-views-chat-tsx.md`). Finding IDs (F1–F40) below refer to that critique.

## Problem Statement

When I open a chat, I can't tell what's happening or what I'm meant to do next.

- **The sidebar is unreliable:**
  - Every chat in Recent shows the same grey "running" dot, even ones I abandoned days ago.
  - Most chats have the same name ("I have 10 react applicatio…").
  - A chat that is waiting for my answer looks exactly like a dead one.
- **The header gives no status:** the chat header and the browser tab never say whether the agent is working, waiting for me, or finished.
- **The transcript buries the answer:**
  - The same "Close to your plan limit (88%)" notice appears three times.
  - Empty "Thought >" rows and step groups split into "2 steps / 3 steps / 1 step" crowd out the agent's actual sentence.
  - That sentence is set smaller than my own message and runs about 115 characters per line.
  - The scroll-down button sits on top of a row, and a half-faded row is cut off at the bottom.
- **The main button is a trap:** when the reply box is empty, the most prominent button is a blue ▶. It silently sends "Continue." for me.
- **The right panel shows setup, not results:** it takes a third of the screen during the interview, with empty Spec and Mockups tabs and a skills form:
  - it says "No skills found" before I've searched;
  - its phase picker starts on "For mockups" whatever step the run is at;
  - it needs three controls to add one skill.
- **The screen talks in internals:** a raw model ID, "sign-in: Claude Code login", "Add-ons", a build stamp floating over the panel, an unlabelled computer name next to the title.
- **The core idea is invisible:** clearspec interviews me, writes a spec, then makes mockups, and nothing on screen shows which of those steps I'm in.

## Solution

The chat screen tells me, at a glance, where the run is and what it needs from me. The agent's words are the most readable thing on it.

- **Sidebar:** every chat shows its true state: working (animated), your turn (a distinct marker), or finished. Chats have short, distinct names. Section names say what they hold.
- **Header:** the chat header shows the run's state and which step it is in (Interview · Spec · Mockups), as text, not a progress bar. The browser tab title shows the state too, and screen readers hear state changes.
- **Transcript:**
  - Each agent turn is one tidy group with a one-line preview.
  - The plan-limit warning appears once, as a quiet indicator with an action.
  - The start line reads like a sentence.
  - Agent and user text share one size and a readable line length.
- **Composer:** Send stays in one place. Continue is a labelled, secondary choice that appears only when it makes sense.
- **Right panel:** it stays out of the way until there is a spec or mockup to show. Skills are added with one control that defaults to the current step.
- **Chrome:** debug details (build stamp, dev identity) leave the main screen.

## User Stories

1. As a developer, I want each chat in the sidebar to show whether it is working, waiting for me, or finished, so that I know where to go next.
2. As a developer, I want chats whose run has ended on my computer to stop showing as "running", so that the sidebar doesn't lie.
3. As a developer, I want a working chat's dot to move, so that I can tell "working" apart from quiet grey text.
4. As a developer, I want a chat that is waiting for my answer to have its own marker, so that it doesn't look like a dead chat.
5. As a developer, I want a finished chat I haven't opened to stay visibly unread, so that I don't miss results.
6. As a developer, I want each chat to have a short, distinct name, so that I can tell my chats apart without opening them.
7. As a developer, I want a chat the agent never named to still get a useful short name, so that seven chats aren't all called "I have 10 react applicatio…".
8. As a developer, I want a second cue (time or folder) on chats with similar names, so that I can pick the right one.
9. As a developer, I want the sidebar section for chats without a folder to be named for what it holds, so that I'm not confused when a recent chat isn't under "Recent".
10. As a developer, I want folder sections to look like folders and show their path on hover, so that I know they are environments on my computer, not tags.
11. As a developer, I want the chat header to show the run's state, so that I don't have to infer it from which button the composer shows.
12. As a developer, I want the browser tab title to say "Your turn" or "Needs you", so that I notice from another tab.
13. As a developer, I want the header to show which step the run is in (Interview, Spec, Mockups), so that I understand where I am in clearspec's process.
14. As a screen reader user, I want state changes (agent finished, new question, limit warning) announced once, so that I know when it's my turn.
15. As a developer, I want the plan-limit warning to appear once and update in place, so that one warning doesn't read like three escalating alarms.
16. As a developer, I want the plan-limit warning to offer a next step (switch to a lighter model) and say when the limit resets, so that I can act on it.
17. As a developer, I want the run's start line to use the same model name as the picker and drop the sign-in source, so that it doesn't look like debug output.
18. As a developer, I want system notices to look different by severity, so that a warning stands out from a "started" line.
19. As a developer, I want each agent turn's thoughts and tool steps collapsed into one group, so that the transcript isn't mostly "Thought >" rows.
20. As a developer, I want a collapsed group to show a one-line preview and counts, so that I can see what the agent did without opening it.
21. As a developer, I want to expand a group and see every thought and step in order, so that nothing is hidden for good.
22. As a developer, I want the agent's text at the same size as mine, so that the answer isn't visually secondary to the question.
23. As a developer, I want agent paragraphs to wrap at a readable length with no single-word last lines, so that long answers are easy to read.
24. As a developer, I want step timing and description text to meet contrast guidelines, so that I can read it.
25. As a developer, I want the scroll-to-bottom button to sit clear of the content, so that it never covers a row.
26. As a developer, I want the last visible row to not be a half-faded fragment, so that the screen doesn't look broken.
27. As a developer, I want the Send button to stay in one place with one icon, so that the primary action never moves.
28. As a developer, I want "Continue" to be a labelled, secondary choice shown only when the agent paused without asking anything, so that I never send a message I didn't write by accident.
29. As a developer, I want the agent/model picker to sit inside the composer's own control row, so that the layout doesn't break when an alert shows.
30. As a developer, I want the right panel closed until there's a spec or mockup to show, so that the interview gets the space.
31. As a developer, I want Spec and Mockups tabs that are still empty to look empty and say what will appear, so that I don't open them for nothing.
32. As a developer, I want the empty Spec text to describe what will happen, not name a button I can't see yet, so that I'm not looking for it.
33. As a developer, I want the button that reopens the panel to be labelled and have a shortcut, so that I can find it again after closing it.
34. As a developer, I want "No skills found" to show only after a real search, so that the panel doesn't look broken before I type.
35. As a developer, I want to add a skill with one control that groups skills by step and defaults to the current step, so that I don't attach a skill to the wrong step.
36. As a developer, I want the run's skills listed as steps ("Interview uses grill-with-docs"), with the current step marked and a row for Mockups, so that the list reads as a plan, not a config dump.
37. As a developer, I want the skill search help text in plain words, so that I don't need to know skills.sh or owner/repo syntax.
38. As a developer, I want disabled buttons in the skills panel to look like every other disabled button, so that the UI is consistent.
39. As a developer, I want the computer name in the header to say "on Raam" with an icon, or be hidden when it adds nothing, so that it doesn't read like an author name.
40. As a developer, I want the build stamp out of the main screen (in the account menu), so that it doesn't float over the panel.
41. As a developer, I want my real account identity in production and the dev identity only in dev, so that the chrome doesn't show "dev@localhost".
42. As a developer, I want the sidebar collapse button to look the same in light and dark mode, so that the control is recognisable.
43. As a power user, I want shortcuts to search chats, start a new chat, jump to the composer and move between chats, so that I can work without the mouse.
44. As a power user, I want those shortcuts shown in tooltips, so that I can learn them.
45. As a first-time user, I want nothing on the chat screen to suggest I must configure something before replying, so that I just answer the agent.
46. As a developer using dark mode, I want every change above to work in both themes, so that dark mode doesn't regress.

## Implementation Decisions

- **Build on what's there; add little new.** No new storage, routes or dependencies unless a ticket says so. Use existing pieces: the status dot from the old run header, the run phases list the run hook already exports, the document-title code in the old run view, the hub's reconcile-on-hello logic, and the model label helper.
- **No progress bars** (user direction). The plan-limit indicator and the phase marker are text. The existing limit *bar* component is not reused for the chat view.
- **Plan-limit notice is one item, not a stream.**
  - The helper's Claude adapter gives the limit notice a stable id and emits it only when the rounded percentage band or the status changes.
  - The run reducer replaces an earlier limit notice in place instead of appending one.
  - Both sides change, so old helpers (which still send fresh ids) are still deduplicated by the UI.
  - Keep a marker the reducer can key on, such as a notice kind on system text events. This is an additive, optional field: old helpers omit it, and the UI falls back to matching the text prefix.
- **System notices get a kind:** `start`, `limit` or `info`. The UI renders `start` as a left-aligned divider, `limit` in the warn tone with an icon and an action, and `info` as it is today.
- **Status in the header and the tab title** come from the run state the chat view already has. A single polite live region announces transitions (working → your turn, new question, limit warning), once each.
- **Stale chat status is fixed in the Worker, not hidden in the UI.**
  - When the sidebar's chat list is read, any chat still marked starting/running/waiting whose latest run has had no activity for a timeout is checked against its run object, using the existing interrupt-and-report path. If it can't be checked, it is shown as ended, not running.
  - The list response marks unknown status explicitly, so the UI never guesses "running".
- **Fallback chat titles are made by the Worker.** When the first turn ends with no title event from the agent, the Worker derives a short title (up to 40 characters) from the idea's distinctive words. It drops filler such as "I have", "we need", "please" and leading numbers-with-nouns where that leaves a meaningful phrase. A title the developer typed is never replaced, the same rule as today. The UI adds a relative time as a second cue on hover or as a subline.
- **Sidebar row states** are working (animated dot in the primary tone, honouring reduced motion), your turn (hollow primary ring), unread finished (filled dot, as today) and none. Each has an sr-only label.
- **"Recent" is renamed** to say what it holds ("Other chats"). Its contents don't change.
- **Composer:**
  - Send is always the submit button in the same spot, disabled when empty.
  - Continue becomes a separate labelled chip ("Agent paused · Continue") above or beside the input. It shows only when the run is idle, the last agent turn did not end on a question, and the box is empty.
  - The agent/model picker becomes a real child of the composer's control row (a footer slot), replacing the negative-margin CSS overlay.
- **Transcript grouping happens in the run reducer:**
  - Thoughts and tool steps between one user message (or run start) and the next agent text item belong to one "work" group.
  - System notices no longer split groups.
  - The group's collapsed row shows counts ("3 thoughts · 10 steps") and the first line of the latest thought.
  - Expanding shows thoughts and steps interleaved in their original order.
- **Reading styles:**
  - One chat body size: 14px with a 20px line height, for both user and agent.
  - Agent prose gets a ~70ch measure and `text-wrap: pretty`.
  - Step description text stops using reduced opacity on the muted token.
- **Right panel:** it starts closed for a chat with no spec and no mockups. It opens on its own the first time a spec or mockup arrives, and stays as the developer last left it after that. Empty tabs are muted with a "not yet" hint. The reopen button is labelled "Spec & skills" and has the shortcut Ctrl+. (Cmd+. on Mac).
- **Skills panel:**
  - "No skills found" shows only when a search for 2+ characters has finished with no hits.
  - Adding a skill is one combobox, grouped by step, that defaults to the run's current step and adds on select.
  - The run's skills are listed as steps (Interview, Spec, Mockups, plus extra skills), with the current one marked and names at regular weight.
  - The custom disabled style is removed.
- **Phase marker:** "Interview · Spec · Mockups" in the chat header, current step in ink and the others muted. It is derived from the run hook's phase, and Setup/Idea map to before Interview.
- **Chrome:**
  - The build stamp moves into the account menu (shown fixed only in dev builds, if at all).
  - The header shows the device as "on <name>" with a monitor icon only when it differs from the selected device or is offline.
  - The sidebar collapse button uses the ghost variant in both themes.
- **Shortcuts:**
  - Ctrl/Cmd+K focuses chat search.
  - Ctrl/Cmd+Shift+O starts a new chat.
  - Esc in the transcript focuses the composer.
  - Alt+↑/↓ moves to the previous/next chat in sidebar order.
  - Ctrl/Cmd+. toggles the right panel.
  - Ctrl/Cmd+B stays.
  - None of them fire while typing in an input, except Esc and Ctrl/Cmd+K.
- **Both themes:** every visual change is checked in light ("Reading Desk") and dark (neutral black).

## Testing Decisions

- **A good test** checks what the developer sees or what the API returns, not how a component is built. Assert on visible text, ARIA state, status values in API responses and event streams. Don't assert on class names or internal state shapes.
- **Seam 1: the existing end-to-end script** (Worker + Durable Objects + real helper + mock ACP agent). It is the highest seam and already exercises pairing → run → question. Extend it for the behaviour that lives in the Worker and helper:
  - a stale "running" chat is reported as ended after reconcile;
  - a chat with no agent title gets a short fallback title, and a developer-typed title is never replaced;
  - a repeated limit notice arrives with a stable id.
  The mock agent may need an option to skip its title event and to emit limit-style notices; that is the only new test hook.
- **Seam 2: the in-app browser** against `npm run dev` on port 8787, for everything visual. Each UI ticket's acceptance lists what to see in light and dark mode at 1917×967 and at a narrow width.
- **Seam 3: the design detector and a critique re-run** as the final gate.
  - `impeccable detect` on the live URL should no longer report line-length, low-contrast or straggler findings from app code.
  - A re-run of `/impeccable critique` on the chat view should score at least 30/40 with no P1 findings left.
- **No unit test framework is added to the UI** for this work. The run reducer's grouping and notice dedupe are checked through seams 1 and 2.
- **Prior art:** `web-app/test/e2e.mjs`, `cli-app/test/smoke.mjs`, `cli-app/test/mock-acp-agent.mjs`.
- **Every ticket's done line:**
  - `npm run dev` in `web-app` still works;
  - `npm run typecheck` (worker) and the UI build pass;
  - `node cli-app/test/smoke.mjs` passes;
  - the e2e script passes.

## Out of Scope

- Showing the live spec in the right panel from the first answer (a critique question, not a decided change). It needs its own design pass.
- Moving skills configuration into New chat setup.
- Hiding thoughts entirely or replacing them with a "Worked for 40s" summary. This spec only groups and previews them.
- Sorting the sidebar by needs-me / working / done.
- Changing why the agent ends turns that need a "Continue" nudge (agent prompt work).
- Production sign-in and account identity work beyond not showing the dev identity in prod.
- The old run view and setup view, except where a shared component changes.

## Tickets

| # | Ticket | Area | Findings | Blocked by |
| --- | --- | --- | --- | --- |
| 01 | [Plan-limit notice shows once and updates in place](issues/01-limit-notice-once.md) | cli + ui | F1, F32, F36 | — |
| 02 | [Run start line reads like a sentence](issues/02-start-line-readable.md) | cli + ui | F9, F36 | 01 |
| 03 | [Chat header and browser tab show run status](issues/03-header-status-and-tab-title.md) | ui | F2, F3, F33 | — |
| 04 | [Sidebar shows each chat's true state](issues/04-sidebar-status-truth.md) | worker + ui | F4, F5, F6 | — |
| 05 | [Chats get short, distinct names](issues/05-distinct-chat-titles.md) | worker + ui | F7 | — |
| 06 | [Sidebar sections say what they hold](issues/06-sidebar-section-labels.md) | ui | F29, F30, F31 | — |
| 07 | [Send stays put; Continue is a labelled choice](issues/07-composer-send-and-continue.md) | ui | F15, F16, F17 | — |
| 08 | [One work group per agent turn, with a preview](issues/08-transcript-turn-groups.md) | ui | F10, F11 | 01 |
| 09 | [Agent text is readable: size, measure, contrast](issues/09-transcript-reading-styles.md) | ui | F12, F38, F39, F40 | — |
| 10 | [Scroll button and bottom fade don't cover content](issues/10-scroll-affordances.md) | ui | F13, F14 | — |
| 11 | [Right panel waits until there's something to show](issues/11-right-panel-on-demand.md) | ui | F18, F19, F20, F35 | — |
| 12 | [Skills panel: one control, right defaults, plain words](issues/12-skills-panel-simplify.md) | ui | F21–F26 | — |
| 13 | [Header shows which step the run is in](issues/13-phase-marker.md) | ui | F37 | 03 |
| 14 | [Debug details leave the main screen](issues/14-chrome-cleanup.md) | ui | F8, F27, F28 | — |
| 15 | [Keyboard shortcuts for the chat workspace](issues/15-keyboard-shortcuts.md) | ui | F34 | 11 |
| 16 | [Verify: detector and critique re-run](issues/16-verify-critique.md) | all | — | 01–15 |

## Further Notes

- The tickets are in `issues/`, one per file, in the order to do them. `Blocked by:` lines mark the real dependencies. Everything else can go in any order.
- Each ticket lists the critique findings it closes, so the final critique re-run can check them off.
- The root `GLOSSARY.md` describes the product idea used in the test chat (Release Console), not clearspec itself, so its terms are not used here. The terms used are the ones in this app's code and the chat-workspace contract: chat, run, environment (shown as a folder), device/computer, helper, agent, phase.
