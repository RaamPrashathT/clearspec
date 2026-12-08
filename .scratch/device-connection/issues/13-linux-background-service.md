# 13: Linux background service

**What to build:** On Linux, `clearspec login` installs a `systemd --user` unit that starts the supervisor and restarts it if needed, enables and starts it, and waits for "Connected". It asks "Keep clearspec running when you're logged out?" (default yes when there's no display) and turns on linger if the answer is yes. Where there's no user systemd (some containers, older WSL), `login` says so and shows how to run `clearspec daemon` in the foreground.

Spec: [Background service per OS](../spec.md#background-service-per-os)

**Blocked by:** 09

**Status:** needs-hands-on (code done; checklist not run on a real machine)

- [ ] The unit restarts always with a short delay and is wanted by the default target; enabling and starting needs no root.
- [ ] The linger question appears, defaults correctly, and `--yes`/`--no-linger` flags answer it without a prompt.
- [ ] No user systemd → a clear message and the foreground command; `login` still signs in.
- [ ] `stop`, `start`, `status` and uninstall (which disables and deletes the unit) work through the OS-service interface.
- [ ] The unit file is checked against a fixture file.
- [ ] Linux section of the hands-on checklist written and run on Ubuntu LTS, including a reboot with linger on and nobody logged in; results recorded under `## Comments`.
