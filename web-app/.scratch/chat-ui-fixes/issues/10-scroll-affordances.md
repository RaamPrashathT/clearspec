# Scroll button and bottom fade don't cover content

Status: ready-for-agent
Type: task
Findings: F13, F14

## Problem

The scroll-to-bottom button (`components/ui/message-scroller.tsx` ~100, `bottom-4` centred) floats over transcript rows with no backdrop. The bottom fade (`scroll-fade-b`, ~43) leaves a half-faded, cut-off row that looks like a glitch.

## Change

- **Scroll button:** make it a small pill ("↓ Latest") with the surface background and the float shadow, anchored just above the composer edge.
- **Fade:** shorten it to about 16px and add matching padding at the end of the scroll content, so the last row at rest is either fully visible or clearly scrolled.

## Acceptance

- **Browser, both themes:** scrolled up in a long chat, the pill doesn't overlap a row's text. Scrolled to the bottom, no half-faded row shows.
- **Done line:** passes.
