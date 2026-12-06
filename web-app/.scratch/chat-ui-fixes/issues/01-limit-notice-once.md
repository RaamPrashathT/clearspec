# Plan-limit notice shows once and updates in place

Status: ready-for-agent
Type: task
Findings: F1, F32, F36 (limit part)

## Problem

Every `rate_limit_event` with `allowed_warning` makes the helper's Claude adapter emit a new system text event with id `rl${Date.now()}`. The run reducer appends each one as a new `sys` item. The transcript ends up with "Close to your plan limit (88%). Resets at 5:30 pm." three times, and each copy splits the step groups around it. The warning also offers no action.

## Change

- **Helper** (`cli-app/src/adapters/claude-sdk.mjs`):
  - Emit the limit notice with a stable id (`limit`) and an optional `notice: "limit"` field.
  - Emit only when the status changes or the rounded percentage moves to a new 5% band.
  - "Plan limit reached" (rejected) always emits.
- **Event contract:** add the optional `notice?: "start" | "limit" | "info"` field to system text events in the shared event type. It is additive: old helpers omit it.
- **Run reducer** (`ui/src/hooks/use-run.ts`, `apply` → `case "text"`):
  - When a system text is a limit notice, replace the existing limit item in place instead of appending.
  - A limit notice is one with `notice === "limit"`, or, for old helpers, text starting with "Close to your plan limit" or "Plan limit reached".
- **Rendering** (`ui/src/components/app/timeline.tsx`, sys item):
  - Render the limit item in the warn tone with an icon, left-aligned.
  - Phrase the reset time relatively ("resets in 2 h, at 5:30 pm").
  - Add a "Use a lighter model" text button that opens the agent/model picker.
  - Text only, no bar.

## Acceptance

- **e2e:** the mock agent (new option) emits three limit-style notices at 88%. The stream carries them with one stable id, and the chat view shows exactly one limit row.
- **Old helpers:** with an old helper (fresh ids), the UI still shows one row.
- **Browser:** the limit row is warn-toned with the action. Clicking the action opens the picker. Checked in light and dark mode.
- **Done line:** passes (see spec).
