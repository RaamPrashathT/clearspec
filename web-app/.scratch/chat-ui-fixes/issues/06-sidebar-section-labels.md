# Sidebar sections say what they hold

Status: ready-for-agent
Type: task
Findings: F29, F30, F31

## Problem

"Recent" (`sidebar.tsx` ~243) only holds chats with no environment, so a recent chat in a folder never appears there. Environment sections ("dummy") look identical to Pinned and Recent, so they read like tags. The collapse button is outlined in code but forced borderless in light mode (`index.css` ~226), while the rail buttons stay outlined.

## Change

- **Rename "Recent"** to "Other chats". Contents unchanged.
- **Environment sections:** add a small "Folders" super-heading above them and show the environment's path as the section header's tooltip.
- **Collapse button:** use the ghost variant for it and the rail buttons in both themes, and remove the light-mode override.

## Acceptance

- **Browser, both themes:** the section reads "Other chats", folders sit under "Folders", hovering "dummy" shows its path, and the collapse button looks the same in light and dark.
- **Done line:** passes.
