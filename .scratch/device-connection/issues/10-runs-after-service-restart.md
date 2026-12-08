# 10: Runs after the service restarts

**What to build:** A run that was live when the service restarted (crash, update, reboot) shows "Stopped: the computer restarted" in the chat, and the existing **Continue** button starts a new run seeded with the conversation. The service keeps a small list of the runs it's relaying, and on start it reports any run still listed as interrupted.

Spec: [Runs when the service restarts](../spec.md#runs-when-the-service-restarts)

**Blocked by:** 09

**Status:** resolved

- [ ] The service updates its run list whenever a run starts or ends.
- [ ] On start, each listed run is reported to the Worker as `interrupted` with "Stopped: the computer restarted", then removed from the list.
- [ ] If the service can't reach a run, the Worker's existing live-run check on `hello` still ends it.
- [ ] The chat shows the message and **Continue** works, using the mock ACP agent.
- [ ] A test kills the child mid-run and checks both the run's status and that Continue starts a seeded run.
