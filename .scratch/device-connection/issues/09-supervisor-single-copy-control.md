# 09: Supervisor, single copy, control commands

**What to build:** `clearspec daemon` becomes a small supervisor that runs the real service as a child and restarts it if it exits (backoff from 1 s up to 60 s, reset after 10 minutes up; no restart on exit code 3). Only one copy runs per OS user: the supervisor holds a local control channel (a named pipe on Windows, a Unix socket only the user can use elsewhere), and a second copy exits quietly. This replaces the process-id lock behind "Already connected". `clearspec status`, `logs`, `stop`, `start` and `restart` talk to it, and `clearspec login` run a second time says "Already signed in" and prints the status. The service writes a rotating log with every secret redacted.

Spec: [The service process](../spec.md#the-service-process), [CLI commands](../spec.md#cli-commands-cli-appbinclearspecmjs)

**Blocked by:** 02

**Status:** resolved

- [ ] Killing the child brings it back after the backoff; exit code 3 stops the supervisor.
- [ ] A second `clearspec daemon` exits 0 without output; a stale Unix socket is removed and taken over; the old lock file is gone.
- [ ] `status` prints signed-in user, server, device name, connected or not and since when, service state, version, where the key is kept, and open runs; with no service running it says whether it's not installed, stopped or broken.
- [ ] `logs` prints the log, `logs -f` follows it; logs rotate at 5 MB keeping 3 files.
- [ ] Logs contain none of the token, signature, nonce, key or authorization code values used in a test run.
- [ ] `stop`, `start` and `restart` go through an OS-service interface; this ticket ships a fake implementation the tests use, and tickets 11–13 add the real ones.
- [ ] Sleep test: with a small ping interval, pausing and resuming the process (POSIX) makes it reconnect with a fresh token.

**Found while building 05–08:** a hard stop of the daemon (Windows `TerminateProcess`, `kill -9`) skips its exit handlers, so the agents it started keep running (each `cursor-agent acp` is about 180 MB; 30 of them used 3.5 GB). Agent probes and runs now use `killTree`/`track` from `cli-app/src/agents.mjs` on normal shutdown. The supervisor must still end the child's whole tree when it stops or restarts it (Windows `taskkill /T /F /PID`, elsewhere a process group), and the daemon must end its tracked agents on SIGTERM/SIGINT and on the control channel's `stop`.
