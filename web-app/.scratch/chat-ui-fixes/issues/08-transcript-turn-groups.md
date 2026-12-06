# One work group per agent turn, with a preview

Status: ready-for-agent
Type: task
Findings: F10, F11
Blocked by: 01

## Problem

The run reducer (`hooks/use-run.ts`, `case "tool"`) merges tool rows only into a directly preceding `tools` item. Each thought becomes its own collapsed "Thought >" row with no content shown. Thoughts and system notices split the steps into "2 steps / 3 steps / 5 steps / 1 step", and empty Thought rows outnumber the answer.

## Change

- **Reducer:** thoughts and tool rows between a user message (or run start) and the next agent text item go into one `work` item that holds an ordered list of entries (thought | tool). System notices are kept outside it and don't split it.
- **Timeline:**
  - Collapsed, the group shows "3 thoughts · 10 steps" plus the first line of the latest thought, muted and truncated.
  - Expanded, it shows the entries in order, with the existing thought and trace rendering.
  - While the turn is live, the group shows the current working label.

## Acceptance

- **Browser:** a mock run with several thoughts and tool calls before one answer shows exactly one group above the answer, with counts and a preview. Expanding it shows every thought and step in the original order.
- **Notices:** a limit notice arriving mid-turn doesn't split the group.
- **Reload:** reloading (replayed history) gives the same grouping.
- **Done line:** passes.
