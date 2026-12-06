# Run start line reads like a sentence

Status: ready-for-agent
Type: task
Findings: F9, F36 (start part)
Blocked by: 01

## Problem

The init system line is "Model: claude-opus-5-5 · effort: medium · sign-in: Claude Code login". It uses the raw model id while the picker says "Opus 5.5", the sign-in source is noise, and it looks just like warnings.

## Change

- **Helper** (`claude-sdk.mjs` init handler): emit with `notice: "start"`. Keep the raw text for old UIs, but name the sign-in source only when it is not the normal login.
- **UI** (`timeline.tsx`): render `start` notices as a left-aligned divider: "Started with Claude Code · Opus 5.5 · medium effort".
  - The model name goes through the existing model label helper (`modelLabelOf`).
  - The "Started clearspec with …" and model lines merge into this one divider.
  - Keep plain `info` notices as they are today.

## Acceptance

- **Browser:** a new run shows one divider line with the friendly model name and no "sign-in" text. A limit notice below it looks clearly different.
- **Done line:** passes.
