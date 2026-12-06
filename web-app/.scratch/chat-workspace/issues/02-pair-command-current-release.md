# Pairing command points at the current helper release

Status: ready-for-agent
Type: task

## Problem

`web-app/worker/src/index.ts` (~line 100) generates `npx -y clearspec@0.2`, but `cli-app/package.json` is `0.3.0`. In production, users pair with an older helper than the one this code was tested with.

## Change

- Set the pinned range to the published minor that matches `cli-app` (`clearspec@0.3`), once 0.3 is published to npm.
- Add a one-line comment next to it: bump this when `cli-app` gets a new minor.

No logic changes.

## Acceptance

- In production mode, the "Add a computer" command shows `clearspec@0.3`.
- `npx -y clearspec@0.3 --version` resolves (check before merging).
- Dev mode still uses the local `CLEARSPEC_CLI`.
