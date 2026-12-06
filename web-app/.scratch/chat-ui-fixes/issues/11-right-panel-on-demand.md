# Right panel waits until there's something to show

Status: ready-for-agent
Type: task
Findings: F18, F19, F20, F35

## Problem

The preview pane (`components/app/preview-pane.tsx` ~43, opened in `views/chat.tsx` ~198/300) opens at about 38% width on every chat, even with no spec or mockups. That gives a third of the screen to an empty Spec tab and a skills form during the interview. The empty tabs look like full tabs. The empty Spec text tells you to choose "Write the spec", which isn't on screen. Once closed, the panel comes back only from an unlabelled icon.

## Change

- **Default state:** closed for a chat with no spec and no mockups. It opens on its own the first time a spec or mockup arrives. After that, it remembers the developer's choice per chat (the existing storage the split uses).
- **Empty tabs:** muted, with a "not yet" hint in the tab tooltip.
- **Empty Spec text:** "The spec appears here after the interview. You'll be asked when to write it."
- **Reopen button:** labelled "Spec & skills" (icon plus text at wide widths, tooltip at narrow), with a Ctrl/Cmd+. toggle.

## Acceptance

- **Browser:**
  - A fresh chat opens with the panel closed and the transcript using the width.
  - "Spec & skills" opens it, and Ctrl+. toggles it.
  - When a spec arrives (mock agent writes one), the panel opens once on its own.
  - Empty tabs are visibly muted.
  - Checked in both themes.
- **Done line:** passes.
