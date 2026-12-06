# Keyboard shortcuts for the chat workspace

Status: ready-for-agent
Type: task
Findings: F34
Blocked by: 11

## Problem

Ctrl+B (`views/workspace.tsx` ~171–184, `lib/sidebar-shortcut.ts`) is the only global shortcut. There is no keyboard way to search chats, start a chat, get back to the composer or move between chats.

## Change

Extend the existing shortcut handler (same pattern as the sidebar shortcut):

| Shortcut | Action |
| --- | --- |
| Ctrl/Cmd+K | Focus chat search (opens the sidebar if collapsed) |
| Ctrl/Cmd+Shift+O | New chat |
| Esc | In the transcript or the panel: focus the composer |
| Alt+↑ / Alt+↓ | Previous / next chat in sidebar order |
| Ctrl/Cmd+. | Toggle the right panel (from ticket 11) |

- **While typing:** none fire while focus is in a text input, except Esc and Ctrl/Cmd+K.
- **Discoverability:** show each shortcut in its control's tooltip (search, New chat, panel button).

## Acceptance

- **Browser:** each shortcut works from the transcript. Alt+↓ inside the composer does not switch chats. Tooltips show the keys.
- **Done line:** passes.
