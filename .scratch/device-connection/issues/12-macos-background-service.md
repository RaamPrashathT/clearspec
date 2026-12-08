# 12: macOS background service

**What to build:** On macOS, `clearspec login` installs a per-user LaunchAgent that starts the supervisor at login and keeps it alive, starts it, and waits for "Connected". `login` tells the user up front that macOS will show "Background item added" and may ask for permission the first time clearspec reads Documents, Desktop or Downloads. `logout` removes the agent.

Spec: [Background service per OS](../spec.md#background-service-per-os)

**Blocked by:** 09

**Status:** needs-hands-on (code done; checklist not run on a real machine)

- [ ] The plist runs at load and keeps the process alive; it's loaded into the user's GUI session; logs go to clearspec's own log, not the system log.
- [ ] `stop`, `start`, `status` and uninstall work through the OS-service interface.
- [ ] The plist is checked against a fixture file.
- [ ] The two macOS notices are printed during `login`.
- [ ] macOS section of the hands-on checklist written and run on a current macOS; results recorded under `## Comments`.
