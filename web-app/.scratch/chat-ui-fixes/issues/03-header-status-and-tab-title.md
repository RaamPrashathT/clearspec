# Chat header and browser tab show run status

Status: ready-for-agent
Type: task
Findings: F2, F3, F33

## Problem

The chat header (`ui/src/views/chat.tsx` ~305–317) shows the title and device but no run state. `ChatView` never sets `document.title`, which the old `run.tsx` (~264) did. Screen readers only hear the busy line (`timeline.tsx` ~643), so the switch to "your turn" is silent.

## Change

- **Header:** put `StatusDot` (from `components/app/run-header.tsx`) plus a short text label after the chat title: Working / Your turn / Needs you / Ended.
- **Tab title:** port the `document.title` effect from `run.tsx` into `ChatView`, with the same strings and a reset on unmount.
- **Announcements:** add one polite live region in the chat view that announces transitions once each:
  - "Agent finished. Your turn."
  - "The agent has a question."
  - "Run ended."
  - "Close to your plan limit."

  Don't announce every tool step.

## Acceptance

- **Browser:** while the mock agent works, the header reads Working and the tab says "Working… · clearspec". When it asks a question, both say "Needs you". After it answers, they say "Your turn".
- **Live region:** the live region text changes once per transition (check its text with read_page).
- **Done line:** passes.
