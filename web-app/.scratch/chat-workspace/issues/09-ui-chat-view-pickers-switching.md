# Chat view, pickers and switching (center column)

Status: resolved
Type: task

## Problem

The center of the chat-style workspace has no chat view. A new chat needs an empty column with the composer at the bottom, an environment picker and an agent/model picker. An existing chat needs its latest run live, earlier runs readable, switching between models and agents, and a right panel that shows artifacts or skills on demand.

## Change

- `src/views/chat.tsx`: `NewChatView` and `ChatView`, rendered by the shell inside `WorkspaceContext`.
- `src/components/app/env-picker.tsx`: environment picker under the composer.
- `src/components/app/model-picker.tsx`: one agent-grouped model menu (`AgentModelPicker`) with effort one level deeper. The legacy `ModelPicker` stays for the old routes.
- `src/views/run.tsx`: `RunView` body split into `RunBody` so `ChatView` reuses it without a page header.
- `src/hooks/use-run.ts` and `timeline.tsx`: `divider` events and a "Switched to" marker on model changes.
- `src/components/app/run-header.tsx`: `interrupted` status only.

## Acceptance

- New chat renders at once, with the cursor in the composer. The draft survives reload per login and environment.
- Send is blocked, with the reason shown, when the device is offline, no folder is set, or no agent is ready. The draft is kept.
- Same-agent model change sends the `model` command. A different agent starts a new run seeded from the chat, with a divider.
- Interrupted runs show the helper-restart line and a Continue button.
- Right panel opens for outputs or Skills, closes with the ✕ button and becomes a full-width sheet below 768px.
- `npx tsc -b --noEmit` passes.
