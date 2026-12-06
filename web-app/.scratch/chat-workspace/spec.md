# Reliable devices and drafts: small fixes first

Source: [device reconnect plan](../../../docs/plans/2026-12-05-device-reconnect-and-storage.md) and [workspace plan](../../../docs/plans/2026-12-05-product-workspace.md).

The current system works: pairing, the per-user `UserHub`, per-run `Run` storage, connector reconnect with backoff, and the question and approval docks. These tickets fix the specific gaps the plans found. They don't replace any of it.

## Rules for every ticket

- Change only the files the ticket names. No new storage, routes, protocols or dependencies unless the ticket says so.
- Old helpers keep working with the new Worker, and the new helper keeps working with the old Worker.
- Done means: `npm run dev` in `web-app` still works, the cli smoke test passes (`node cli-app/test/smoke.mjs`), and pairing → start run → answer a question works with the mock ACP agent.

## Tickets

| # | Ticket | Area |
| --- | --- | --- |
| 01 | Keep the device list when a refresh fails | ui |
| 02 | Pairing command points at the current helper release | worker |
| 03 | Helper says "Online" only after the server answers | cli + worker |
| 04 | Attachment cap of 6 MiB everywhere | ui + worker + cli |
| 05 | Draft text survives a reload | ui |
| 06 | Worker: environments, chats, history, presence, agent switch | worker |
| 07 | Helper: background service, jittered reconnect, interrupted runs, seeded runs | cli |
| 08 | UI shell: sidebar, device picker, routes | ui |
| 09 | UI center: new chat, chat view, agent/model picker, switching, side panel | ui |

Tickets 06–09 build the whole workspace plan on the existing Durable Object storage. The shared shapes are in [contract.md](contract.md).

## Decided against
- D1 and a storage migration. UserHub already keeps a SQLite database per user, and each run's history stays in its Run object, so moving them gains nothing here.
