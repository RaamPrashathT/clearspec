# 11: Windows background service

**What to build:** On Windows, `clearspec login` installs a per-user Task Scheduler task that starts the supervisor when the user logs in, with no console window and no admin rights, starts it, and waits for "Connected". The computer then stays online after the terminal closes, through sleep, reboot and network changes. `clearspec logout` removes the task; `stop`, `start` and `status` use it.

Spec: [Background service per OS](../spec.md#background-service-per-os)

**Blocked by:** 09

**Status:** resolved

- [ ] The task is created from XML: logon trigger for this user, no time limit, runs on battery and keeps running when going on battery, ignores a second start, hidden.
- [ ] The action starts node with no visible window (the spec's small launcher script, kept in the user's local app data).
- [ ] No admin prompt at any step.
- [ ] `stop`, `start`, `status` and uninstall work through the OS-service interface from ticket 09.
- [ ] The task XML is checked against a fixture file.
- [ ] Hands-on checklist written to `.scratch/device-connection/os-checklist.md` (Windows section) and run on Windows 11: close the terminal, log out and in, sleep overnight, reboot, switch Wi-Fi, remove the computer in the web app, `logout`. Results recorded under `## Comments`.
