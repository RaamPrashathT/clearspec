# Draft text survives a reload

Status: ready-for-agent
Type: task

## Problem

The `#new` route depends on a setup object held in React memory (`web-app/ui/src/App.tsx` ~line 74). A reload sends the developer back to setup and loses whatever they typed.

## Change

- Save the draft idea text to `localStorage` as it's typed (debounced), keyed by the signed-in login: `clearspec:draft:<login>`.
- On setup and on the draft view, pre-fill the idea box from that key. Clear the key once the run starts.
- Attachments are not saved. If there were any, show "Re-attach your files" once after a reload.

UI only. No Worker or helper change, no new route.

## Acceptance

- Type an idea, reload, and the text is back.
- Start the run, then open a new draft: the box is empty.
- Signing in as a different GitHub user doesn't show the first user's draft.
