# Send stays put; Continue is a labelled choice

Status: ready-for-agent
Type: task
Findings: F15, F16, F17

## Problem

In `components/app/composer.tsx` (~185), an empty box swaps Send for a filled blue ▶ that immediately sends "Continue." (`run.tsx` ~242 wires `onContinue`). The primary-looking control sends a message the developer never wrote, and Send keeps changing identity. The agent/model picker is pulled into the composer with `margin: -45px 48px 7px 48px` (`index.css` ~249), and that collapses whenever an alert shows.

## Change

- **Send:** always the submit button, same place and same icon (arrow up), disabled when empty. It never turns into Play.
- **Continue:** a separate chip above the input, "Agent paused · Continue". It shows only when all of these hold:
  - the run is idle;
  - there is no pending question;
  - the last agent item isn't a question;
  - the box is empty.

  It is secondary (outline or ghost) and keyboard reachable.
- **Picker:** give `Composer` a footer slot prop for the agent/model picker, render it in the control row, and delete the negative-margin CSS and its `:has([role=alert])` variant.

## Acceptance

- **Browser:** with an empty box after the agent stops, Send is disabled in place and the Continue chip shows above. Clicking the chip sends "Continue."; nothing else sends it.
- **Typing:** typing hides the chip and enables Send.
- **Picker:** it sits in the control row, and showing an error alert doesn't shift it. Checked in both themes.
- **Done line:** passes.
