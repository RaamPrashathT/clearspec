# Header shows which step the run is in

Status: ready-for-agent
Type: task
Findings: F37
Blocked by: 03

## Problem

clearspec's process (interview → spec → mockups) is never shown on the chat screen. The run hook already exports `PHASES` ("Setup", "Idea", "Interview", "Spec", "Mockups") and tracks the phase, but the chat view doesn't show it.

## Change

- **Marker:** in the chat header, next to the status from ticket 03, show "Interview · Spec · Mockups" as text. The current step is in ink with `aria-current="step"`, done steps are muted with a check, and future steps are muted. Setup/Idea show as "Interview" upcoming.
- **No bar, no dots track:** text only, per the user's direction.
- **Narrow widths:** show only the current step ("Step 1 of 3 · Interview").

## Acceptance

- **Browser:** a mock run moves the marker from Interview to Spec when the spec phase starts, and screen readers see the current step. Checked in both themes and at a narrow width.
- **Done line:** passes.
