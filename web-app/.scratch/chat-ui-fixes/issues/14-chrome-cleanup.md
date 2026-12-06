# Debug details leave the main screen

Status: ready-for-agent
Type: task
Findings: F8, F27, F28

## Problem

- **Device name:** the chat header shows the device name ("Raam") next to the title with no label (`views/chat.tsx` ~308). It reads like an author.
- **Build stamp:** "v1.5 · de6ea78+ · 5 Dec, 23:30" is `fixed z-50` over the right panel on every screen, at 10px and about 3:1 contrast (`App.tsx` ~69–80).
- **Dev identity:** the account shows "Local dev / dev@localhost".

## Change

- **Device name:** show the device in the header as a monitor icon plus "on Raam", and only when the chat's device differs from the sidebar's selected device or is offline. Otherwise hide it.
- **Build stamp:** move it into the account menu as a muted footer line. Keep a fixed corner stamp only when `import.meta.env.DEV`, and at a contrast that passes.
- **Account identity:** the account button shows the login/avatar in production. The email line shows only in the menu, not in the button.

## Acceptance

- **Browser:**
  - The header no longer shows "Raam" for a chat on the selected online device.
  - Switching the device picker to another computer shows "on Raam".
  - The build stamp is in the account menu.
  - Checked in both themes.
- **Done line:** passes.
