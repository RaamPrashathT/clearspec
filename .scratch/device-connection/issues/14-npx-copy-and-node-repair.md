# 14: `npx` copy and Node-path repair

**What to build:** `npx clearspec login` works as well as a global install. When `login` runs from npm's temporary cache, it copies the package into `~/.clearspec/app/` and points the service there, so the service survives npm clearing its cache. When the Node the service points at no longer exists (a different version chosen with nvm or fnm), `clearspec status` says so and `clearspec login` rewrites the service entry.

Spec: [Files on the computer](../spec.md#files-on-the-computer-clearspec-or-clearspec_home), [Background service per OS](../spec.md#background-service-per-os)

**Blocked by:** 11

**Status:** resolved

- [ ] Running from the npx cache copies the package (with its dependencies) to `~/.clearspec/app/` and the service entry points at that copy; running from a global install points at the global install.
- [ ] A later `npx clearspec@<newer> login` replaces the copy and restarts the service on the new version.
- [ ] Deleting the npx cache after `login` leaves the service working (checked on Windows; macOS and Linux follow the same code).
- [ ] `status` reports "Service points at a Node that no longer exists, run `clearspec login` to repair" when the recorded Node path is gone, and `login` fixes it.
