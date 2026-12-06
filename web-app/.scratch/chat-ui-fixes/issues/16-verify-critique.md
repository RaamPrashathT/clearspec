# Verify: detector and critique re-run

Status: ready-for-agent
Type: task
Blocked by: 01, 02, 03, 04, 05, 06, 07, 08, 09, 10, 11, 12, 13, 14, 15

## Change

No product code. Check the whole spec:

- **Tests:** run the done line (dev server, typecheck, UI build, cli smoke test, e2e).
- **Detector:** run `impeccable detect --json http://localhost:8787 --viewport 1917x967` on a chat with a long answer and record the result here under `## Comments`.
- **Critique:** re-run `/impeccable critique web-app/ui/src/views/chat.tsx`. Its "Since last run" list should mark F1–F40 fixed or explain any still open.
- **Themes:** take screenshots of the chat screen in light and dark mode and attach their paths under `## Comments`.

## Acceptance

- The critique scores at least 30/40 with no P1 findings.
- Detector: no line-length, low-contrast or straggler findings from app code.
- Every ticket 01–15 is marked done, or has a comment explaining what's left.
