# UI shell: routes, sidebar, device picker

Status: resolved
Type: task

## Problem

The web UI still opens on the old setup-then-run flow. A chat app needs a workspace shell: a sidebar with the device picker, environments and their chats, and routes for `#/new` and `#/c/<chatId>`.

## Change

- `App.tsx`: routes `#/new`, `#/c/<chatId>`, `#/setup` (old setup + draft flow), legacy `#<runId>` resolved to its chat, `""` to the last chat or `#/new`.
- `views/workspace.tsx`: 264px sidebar + centre. `WorkspaceContext` provided here (devices, environments, capabilities, selection persisted per login).
- `components/app/device-picker.tsx`, `components/app/sidebar.tsx`: device picker, New chat, search, environments, Recent, Archived, chat row menu (rename, archive, delete).
- Below 768px the sidebar is a drawer behind a 40px top bar.
- Helper dialogs and menus in `components/ui` (popover, menu, dialog) built on Base UI.

## Acceptance

- `#/new` and `#/c/<id>` render the workspace; a legacy `#<runId>` becomes `#/c/<chatId>`.
- Device picker shows the selected device, status word, and switches devices; Add, Manage, Choose folder, and Show reconnect command work.
- Sidebar lists environments with chats, Recent, and Archived; rename, archive, and delete work; "Needs you" shows for waiting chats.
- Below 768px the sidebar opens as a drawer and focus returns to the menu button on close.
- `npx tsc -b --noEmit` passes.
