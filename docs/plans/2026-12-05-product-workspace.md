# ClearSpec workspace and chat history plan

Open ClearSpec and land in a workspace where old chats and saved environments are visible straight away. Start a new chat by picking an environment and typing the idea. ClearSpec should remember the device, project folder and agent defaults. Pairing, model selection and connection diagnostics should be available when the user needs them. This plan builds on the [device reconnection and storage plan](2026-12-05-device-reconnect-and-storage.md).

## What is missing today

| Today | Product change |
| --- | --- |
| The home screen is a computer, agent and folder form. Recent runs are below it. The server lists at most 30 and refreshes their status by calling each Run Durable Object. | Put chats and environments in persistent navigation. Load a paginated, indexed list from D1. Show **Needs you** for chats waiting on a question or approval. |
| The new-chat route relies on a setup object held in React memory. Reloading it takes the developer back to setup. Browser storage remembers some preferences and folder strings. | Save environment defaults to the account and save draft text on the current browser, scoped to the account and environment. Restore the draft on refresh. |
| Each run already stores an event log and file copies. The browser receives the whole history when its WebSocket connects. | Open transcripts, pending questions and artifacts through HTTP, even when the paired device is offline. Use the WebSocket for updates while a run is active and page older messages as needed. |
| Pairing and agent checks can interrupt the path to writing an idea. The draft probes the local agent for models on mount, and filing an attachment can fail without a clear error on first send. | Render the composer and restore the draft immediately. Probe capabilities in the background. Show failures where the user can fix them and hold the first send until its attachments are accepted or explicitly removed. |
| The right pane changes from skills to document tabs once outputs exist. Connection details live on setup. | Look like a chat app. Put the device picker and its connection status at the top of the sidebar. Open artifacts and skills in a side panel that slides in only when it has something to show. Keep ClearSpec’s interview and spec workflow in the center. |
| A run has one agent for its whole life. The model can change mid-run, but changing agent means starting over from setup. | One picker under the composer lists every agent’s models. A model from the same agent switches live. A different agent continues the same chat as a new run that starts from the transcript and the files already written. |

[Current app routes](../../web-app/ui/src/App.tsx) · [Setup and recent runs](../../web-app/ui/src/views/setup.tsx) · [Draft and run views](../../web-app/ui/src/views/run.tsx) · [Run event storage](../../web-app/worker/src/run.ts) · [Run list route](../../web-app/worker/src/index.ts)

## Workspace layout

It should look and feel like a chat app: chats on the left, the conversation in the middle with the composer at the bottom, and the pickers directly under the composer. Keep ClearSpec’s own emphasis on the interview, approval gates and artifacts.

```text
┌──────────────────────────┬────────────────────────────────────────┬──────────────────────┐
│ 🖥 Work laptop · online ▾ │ Attendance approval spec          [Me] │ Artifacts   Skills ✕ │
│ + New chat       Search  │                                        │ Spec · Mockups       │
│                          │ Chat timeline                          │ Glossary · Decisions │
│ HRMS                     │ Questions and approvals                │                      │
│   Attendance…   Needs you│ Ready to write the spec?               │ (opens when there is │
│   Weekly export          │                                        │  something to show)  │
│ Release Console          │ ┌────────────────────────────────────┐ │                      │
│   …                      │ │ Type an idea or reply…              │ │                      │
│                          │ └────────────────────────────────────┘ │                      │
│ Recent · Archived        │  [+] HRMS ▾       Codex · GPT-5 High ▾ │                      │
└──────────────────────────┴────────────────────────────────────────┴──────────────────────┘
```

- **Top of the sidebar: device picker.** It sits above everything else in the sidebar because the device decides which folders, agents and models are available. It shows the device name and status, with familiar names, last seen, **Add a device** and **Manage devices** in its menu. When something blocks progress, show the fix in the same menu: **Show reconnect command**, **Choose folder** or **Check agent sign-in**. Expand it for folder, helper version, agent availability and sign-in status when the adapter can report them. Choosing a device changes the draft target when the environment has a mapped folder there, and affects new work only. In an existing chat, the header shows the device actually running it.
- **Sidebar.** **New chat** and **Search** sit under the device picker. Below them are environments with their recent chats, plus **Recent** and **Archived**. Click a chat to reopen it without losing the current environment or asking for a connection. Use a text label for **Needs you** on chats waiting on a question or approval.
- **Center.** A centred conversation column with the composer at the bottom, as in any chat app. A new chat shows an empty column and the composer, with the cursor already in it. A chat shows the timeline, the existing question dock and approval dock. Keep the **Ready** and **Mockups** decisions visible in the timeline.
- **Under the composer.** The environment picker on the left, with its resolved folder in the menu. The agent and model picker on the right (see [Switching models and agents](#switching-models-and-agents)). Effort, budget and skill settings sit one level deeper in the same menu.
- **Right panel.** Hidden until there is an artifact, or until the user opens **Skills**. Holds **Artifacts** and **Skills**. The user can close it. Open wide mockups in an expanded preview. On smaller screens the sidebar becomes a drawer and the panel becomes a sheet. Both return focus to the control that opened them.

## Switching models and agents

There are two cases, and the code already supports most of both.

**A different model from the same agent switches live.** All three adapters list their models and change model mid-conversation ([Claude SDK](../../cli-app/src/adapters/claude-sdk.mjs) · [ACP](../../cli-app/src/adapters/acp.mjs) · [Copilot](../../cli-app/src/adapters/copilot-sdk.mjs)). The run already accepts a `model` command. The switch applies from the next turn. Add a small "Switched to Sonnet 5.5" marker in the timeline. Show effort only when the chosen model supports it.

**A different agent continues the same chat as a new run.** An agent can’t be swapped in place, because the conversation’s memory lives in that agent’s own session. The helper already restarts an agent from a transcript after Restore, so reuse that ([session restore](../../cli-app/src/session.mjs)):

1. Allow the switch only while the current agent is idle, not mid-reply or mid-command.
2. End the current run and start a new run on the same device and folder with the new agent. Seed it with the transcript and point it at the files already written: spec, glossary and decisions.
3. Show a divider in the timeline, such as "Continued with Codex · GPT-5", so it is clear who wrote what.
4. If a question was still waiting, the new agent asks it again.

The new agent loses the old agent’s internal context, such as tool results and reasoning, and spends a little time re-reading. **Continue in a new chat** remains only for moving work to a different device, where the folder may differ.

**The picker** is one menu, grouped by agent:

```text
Claude Code   ✓ Opus 5.5 · Sonnet 5.5 · Haiku 5.5
Codex           GPT-5 · GPT-5 mini
Copilot         Auto · …
Cursor          Not signed in · Check sign-in
```

- **Source.** Cache each device’s agents, sign-in status and models on the account, from the last `models` event or capability check. Show the cached list at once and refresh it in the background. The current check can take up to 160 seconds and must not block the composer.
- **Defaults.** The environment stores a default agent and model. Choosing in the picker changes only the current chat or draft, with **Make default for HRMS** in the menu.
- **Changing device.** Models are per device, because agent sign-ins are per device. If the chosen model isn’t available on the new device, fall back to that agent’s default and say so next to the picker.
- **Restore across runs.** Restoring to a message from an earlier run that used another agent starts a new run with the current agent, seeded with the transcript up to that message. Restore inside the current run works as it does today.

## What an environment remembers

Use **Environment** for the saved place where a developer works, such as HRMS. The term refers to ClearSpec’s workspace model. The Release Console example in the repository has its own glossary for deployment environments. [Example glossary](../../web-app/GLOSSARY.md)

| Term | Meaning in ClearSpec |
| --- | --- |
| **Device** | A paired computer with a stable ID. Its registration persists while its connection comes and goes. |
| **Environment** | A named place to start work, with agent defaults and at least one configured target before it can run a chat. The name and chat history follow the account. |
| **Target** | A folder mapped to one device in an environment. An environment can map the HRMS folder on both a laptop and a desktop. Each computer keeps its own validated path. |
| **Chat** | The conversation the developer can find and reopen. It has a title, environment, timeline and artifacts. It holds one or more runs: a new run starts when the developer switches agent or restores across runs. An old run can become one chat without changing its original ID or outputs. |
| **Run** | The actual execution on a particular target and agent. It can handle multiple turns and model changes. Capture the assigned device, folder and agent at start so later default changes leave the execution context intact. |

Start with one target per environment in onboarding. Allow a user to add a second mapping from the device picker. On a device without a mapping, offer **Choose folder** and keep the draft. Validate the path on that device when it is selected and at send time. Treat repository names and folder names as display labels. Use explicit mappings for similarly named folders, worktrees, different checkouts and cross-platform paths. An environment rename or an offline or revoked device leaves its old chats readable. Record the actual path and agent on each run so the history can show where the work happened.

## The paths people should be able to take

| Scenario | What happens |
| --- | --- |
| **First visit** | After GitHub sign-in, show the workspace and an empty sidebar. **New chat** opens the composer. Pair one computer and save a folder from the device picker when ready. Suggest an available signed-in agent and make the selected target visible. Keep anything already typed. |
| **Returning developer** | Open the last environment and show a ready composer or the last chat. A saved environment starts a chat with its preferred device and agent in **New chat → type → Send**. Users can change the defaults once for future chats or override them on the current draft. If the preferred agent is unavailable, show the reason and let the developer choose an available agent or fix sign-in. |
| **Switch model or agent mid-chat** | Pick another model from the same agent and it applies from the next turn. Pick another agent while the current one is idle and the chat continues as a new run, with a divider in the timeline. The spec files already written stay where they are. |
| **Find and reopen work** | Find an old chat by title or environment. Open it directly from the sidebar or a stable URL. Read the transcript and inspect the spec with the paired device offline. Keep the draft intact when navigating away or refreshing on the same browser. |
| **Use another computer** | Choose a device at the top of the sidebar. If the selected environment has a mapped folder, show the resolved target. If it needs one, open **Choose folder**. Existing work keeps its original target. |
| **Device drops mid-chat** | Keep the timeline and existing files visible. Surface **Reconnecting** with last known state. Keep unsent text available for an explicit retry. Recover missed updates when the same helper and run return. |
| **Helper process exits or agent becomes unavailable** | Preserve the chat and mark the run **Interrupted**. Offer reconnect or agent sign-in guidance. Where provider resume is unverified, continue in the same chat as a new run seeded with the transcript, the same way an agent switch works. Offer **Continue in a new chat** only when the device or folder changes, with a visible recap, a link to the original chat, and explicit target selection. |
| **Two chats need attention** | Show pending questions across environments in the sidebar. Opening one chat does not stop or move another. Before promising simultaneous writes, test current adapter behavior. Use a clear busy state for concurrent runs targeting the same folder and a single-writer guard before allowing background concurrency. |
| **Browser goes offline or sign-in expires** | Keep account-scoped drafts and the last confirmed UI state. Show that the history list is stale. Ask for sign-in before returning private server data, then return the user to the chat or draft they were viewing. |

## How history should be stored

**Store the history you want users to reopen. ClearSpec already saves most of it.** Extend the existing run store with a browser-readable projection of user and agent messages, question rounds and answers, approval outcomes, visible tool summaries, and artifact references. Show the current timeline after Restore or Edit. Keep raw provider diagnostics and credentials out of the user-facing history. Agent execution can still require its own local state.

| Store | Data and access pattern |
| --- | --- |
| **D1** | Owner-scoped devices, environments and mappings, saved defaults, and chat index rows. Chat rows hold the title, environment ID, latest run reference, status, last activity and archive state. Index recent lists by owner, and environment lists by owner and environment. Page with a last-activity and ID cursor. |
| **Existing Run Durable Object** | Ordered transcript, current question or approval, execution state, file copies and output references. Get the latest page over HTTP, with an older-page cursor, a current snapshot of pending work and a revision for live updates. |
| **Browser** | Account-scoped draft text, layout preferences, and the last workspace selection. Restore drafts on the same browser. Show an explicit reattach state if a selected file did not survive refresh. |
| **Helper** | Paired credential, agent login, execution process and project working files. A fresh helper can authenticate as the same device. Resuming a provider session after exit needs adapter-specific evidence and a local checkpoint. |

Put history and real-time delivery behind one run interface. It should open the latest saved state, page older items and reconcile newer changes when the socket reconnects. Use stable message IDs and ordered revisions to reconcile overlaps between the first HTTP response and WebSocket events. Include rewind or edit revisions so removed messages and stale artifact references cannot reappear after replay. Publish D1 status and activity updates on durable milestones such as a saved message, new pending question or completed run. Coalesce streamed deltas in the run store. Document what happens when the history index is briefly stale and revalidate on focus or reconnect. [Run replay and state](../../web-app/worker/src/run.ts) · [Browser event reducer](../../web-app/ui/src/hooks/use-run.ts) · [File restore behavior](../../cli-app/src/snapshots.mjs)

Start search with chat titles and environment names. Add filters for environment, **Needs you**, and archive state. Include rename, archive and unarchive. Plan a clear deletion flow before wider use. It should verify ownership, hide the chat immediately, and clear the hosted transcript, file copies and searchable index entries through a retryable operation. Explain that the project files are on the developer’s device and that deleting their cloud history leaves those project files in place. If users need cross-chat content search later, evaluate an owner-scoped full-text index for visible messages and test update, rewind and deletion behavior. Cloudflare documents the read, write and storage trade-offs for D1 full-text indexes. [D1 indexing guidance](https://developers.cloudflare.com/d1/best-practices/use-indexes/) · [Existing owner checks](../../web-app/worker/src/run.ts)

### Migration and compatibility

1. Backfill each existing run as one chat using its current ID as the legacy reference. Use the first line of the idea as its initial title and retain the original timestamp and run reference. Backfill from the stored index with cursor-based pages so the older history is included. Keep legacy hash links working.
2. Show prior chats under **Recent** until they are assigned to an environment. Suggest a match only when the owner, known device and saved folder can be verified, and let the owner confirm or adjust it. Keep older chats that lack device identifiers readable.
3. Backfill summary rows idempotently. Reconcile concurrent updates with revisions before switching sidebar reads to D1. Authorize each history, file, device and chat action against the signed-in owner. Use a retryable tombstone so a concurrent event, replay or migration cannot resurrect deleted chats.
4. Keep existing runner messages and `/api/sessions` routes working through the transition. Build the new sidebar and history reads alongside them, then change how new chats are created. A stable chat URL should work after refresh, browser back/forward navigation and sign-in.

[Run index implementation](../../web-app/worker/src/user-hub.ts) · [Current browser routing](../../web-app/ui/src/App.tsx) · [D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/)

## Implementation order

| Release slice | Scope | Done when |
| --- | --- | --- |
| **1. Workspace and history** | Add the chat-app layout: sidebar with the device picker on top, centred conversation with the composer at the bottom, and a side panel for artifacts. Add stable chat routes. Add the D1 chat index, backfill, title search and a paged history read. Reuse current timeline and artifact previews. Keep the existing setup flow reachable during rollout. | A user can open an old chat from a fresh browser, read it with the helper disconnected, and find an older chat outside the current 30-run list. A legacy link still opens the same work. |
| **2. Saved environments and fast new chats** | Add account-owned environments and device-folder mappings, default agent/model settings, draft recovery and contextual setup in the device picker. Add the grouped agent and model picker with cached capability information, probing in the background. Add live model switching and agent switching as a new run in the same chat. | An existing paired user starts with **New chat → type → Send**. After refresh or an attachment failure, the draft is still available. Switching between two mapped devices runs a new chat in the correct folder every time. Switching from Claude Code to Codex mid-chat keeps one chat, shows the divider, and the new agent continues from the transcript and spec files. |
| **3. Reliable connections and runs** | Land the reconnection fixes before enabling the new picker for all users. Preserve registration in D1, add opt-in Windows startup, and implement acknowledged starts, replay and interrupted-run status. | Hosted tests cover online/offline transitions, Wi-Fi loss, sleep and helper restart. The same registration survives. Repeated send or retry does not launch the same run twice. An old approval can’t be applied to a replacement run. |
| **4. History management and release readiness** | Finish rename, archive, deletion and recovery paths. Add redacted connection diagnostics, empty/error states, keyboard and responsive checks, and run the integration suite against the current helper. | Long histories page smoothly. Two distinct accounts cannot access each other’s chats or files. Deletes survive replay and index backfill. Setup and return flows work with keyboard navigation and at phone width. The showcase can be rehearsed against the hosted configuration. |

Slices 1 and 2 can use the existing connector registry for device IDs and ownership while reliability work proceeds. Slices 2 and 3 can finish in either order if the environment mapping uses the existing registry interface and preserves those IDs. The public release should gate on the reconnect acceptance checks and use the same CLI release the web app advertises. Track time to first send for first-time and returning users, attachment and target-validation failures, the share of restored drafts, and reconnect success. Use a small rehearsal set covering one online device, one offline device, two devices mapped to the same environment, an old chat, and an interrupted run. Keep message text and local folder paths out of product telemetry. [Current CLI pairing route](../../web-app/worker/src/index.ts) · [Existing integration test](../../web-app/test/e2e.mjs)

## Showcase walkthrough

Open an existing HRMS chat and show the saved spec while its original laptop is offline. Start a new chat from the same environment, choose the online desktop in the device picker at the top of the sidebar and point to the resolved folder. Send an idea immediately and answer a questionnaire round. Switch from Claude Code to Codex and show the chat carrying on. Open the generated artifact. Then return to the earlier chat from the sidebar. That demonstrates persistence, quick setup, correct device routing and ClearSpec’s core spec workflow in a single sequence.
