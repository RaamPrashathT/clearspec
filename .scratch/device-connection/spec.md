# Device connection: sign in once, stay connected

Status: draft
Spec 2 (what the website may make the computer do: folder approval, agent permissions, file sync, previews) is separate and depends on this one.

## Tickets

| # | Ticket | Blocked by |
| --- | --- | --- |
| [01](issues/01-sign-in-required-by-default.md) | Sign-in required by default | None |
| [02](issues/02-sign-in-with-link-and-code.md) | Sign in a computer with a link and code (tracer bullet) | 01 |
| [03](issues/03-sign-in-by-returning-to-cli.md) | Sign in by returning to the CLI (main path) | 02 |
| [04](issues/04-run-connections-use-device-token.md) | Run connections use the device token | 02 |
| [05](issues/05-removing-a-computer-and-rechecks.md) | Removing a computer, and regular re-checks | 02, 04 |
| [06](issues/06-re-adding-a-known-computer.md) | Re-adding a known computer | 05 |
| [07](issues/07-anti-phishing-and-rate-limits.md) | Anti-phishing Allow page and rate limits | 02 |
| [08](issues/08-key-in-os-secure-storage.md) | Key in the OS's secure storage | 02 |
| [09](issues/09-supervisor-single-copy-control.md) | Supervisor, single copy, control commands | 02 |
| [10](issues/10-runs-after-service-restart.md) | Runs after the service restarts | 09 |
| [11](issues/11-windows-background-service.md) | Windows background service | 09 |
| [12](issues/12-macos-background-service.md) | macOS background service | 09 |
| [13](issues/13-linux-background-service.md) | Linux background service | 09 |
| [14](issues/14-npx-copy-and-node-repair.md) | `npx` copy and Node-path repair | 11 |
| [15](issues/15-computer-states-in-web-app.md) | Computer states in the web app | 05, 06 |

## Problem Statement

A developer has to keep a terminal open running `clearspec connect` for the web app to reach their computer. Closing the window, sleeping the laptop or rebooting drops the computer offline, and getting it back means opening a terminal again.

Reconnecting is unreliable:
- A hidden copy started by `clearspec service install` holds a process-id lock, so a manual `connect` exits with "Already connected" ([remote.mjs:216](../../cli-app/src/remote.mjs:216)).
- The lock survives Ctrl+C and crashes. Windows reuses process ids, so a leftover lock can block a valid start.
- A second `connect` replaces the first (close code 4000), which then quietly stops taking runs.
- Requests that reach the computer during these gaps fail with errors such as "Couldn't read the project's skills".

Pairing again creates a brand-new device id ([user-hub.ts:103](../../web-app/worker/src/user-hub.ts:103)). Environment folders are stored per device id, so every re-pair loses that computer's environment setup.

Security problems in this area:
- The Worker skips sign-in unless `MODE` is exactly `prod`, and puts everyone else into a shared dev account, pairing included ([auth.ts:19](../../web-app/worker/src/auth.ts:19)).
- The device secret is a plain JSON file (`~/.clearspec/connector.json`).
- The device secret and the per-run tokens travel in URL query strings (`?token=`), which end up in logs.
- An open connection is trusted for as long as it stays open.
- Removing a device closes its main connection but not the run connections it already holds.

## Solution

The developer runs one command, once:

```
npm i -g clearspec        (or: npx clearspec login)
clearspec login
```

1. `clearspec login` opens the browser on the web app's **Allow this computer** page. The page shows the computer's name, operating system and approximate location.
2. One click on **Allow** returns the browser to the CLI on `127.0.0.1`. No code is typed.
3. On a machine without a browser (SSH, servers), the CLI prints a link and an 8-character code to approve from any other device.
4. The CLI creates an Ed25519 key pair. The private key stays on the computer, in the OS's secure storage where available. The Worker stores only the public key.
5. `clearspec login` installs a per-user background service, starts it, prints "Connected", and exits.

From then on the operating system starts the service when the user logs in and keeps it running. The service:
- keeps one outbound connection to the Worker;
- proves its identity with a fresh signature on every connect, and again every few hours;
- reconnects on its own after sleep, network changes and reboots.

The browser shows each computer as Online, Reconnecting, Offline, Needs update or Removed. It no longer tells the user to run a terminal command, except when the computer has never been added or was removed.

The computer has a stable identity. Signing in again from the same machine and OS user, even after deleting `~/.clearspec`, reconnects to the same device id, so its environments, folders and chats come back.

Removing a computer in the web app takes effect immediately: every connection it holds closes, its key stops working, and the service uninstalls itself. Its environments are kept for a later re-add.

## User Stories

1. As a developer, I run `npm i -g clearspec` and `clearspec login` once and never need a terminal for clearspec again.
2. As a developer, I run `npx clearspec login` without a global install, and the background service still works after npm clears its cache.
3. As a developer, I click **Allow** in my already-signed-in browser and the terminal says "Connected", without copying any code.
4. As a developer on an SSH session or a server, I see a link and a code, approve from my laptop or phone, and the server connects.
5. As a developer, I close the terminal and the computer stays online.
6. As a developer, I close the lid overnight, open it in the morning, open the web app, and the computer shows Online within about 30 seconds without me doing anything.
7. As a developer, I restart my computer, log in, and the computer comes back online by itself.
8. As a developer, I switch Wi-Fi networks or my VPN drops, and the computer reconnects by itself.
9. As a developer, I run `clearspec status` and see who I'm signed in as, which server, whether I'm connected, since when, the service's state, the clearspec version, and the open runs.
10. As a developer, I run `clearspec logs` to see recent service output, with no secrets in it.
11. As a developer, I run `clearspec restart`, `clearspec stop` or `clearspec start` to control the service. `stop` lasts until the next login or `start`.
12. As a developer, I run `clearspec login` a second time and get "Already signed in as raamt on RAAM-LAPTOP" plus the status, not an error.
13. As a developer, I run `clearspec logout` and the service is removed, the key deleted, and the computer shown as Removed in the web app.
14. As a developer, I remove a computer in the web app and it disconnects at once, including any runs it was relaying.
15. As a developer, I re-add a computer I removed (or whose `~/.clearspec` I deleted), the Allow page says "Reconnect RAAM-LAPTOP", and its environments and folders are back.
16. As a developer, two OS users on the same laptop appear as two separate computers.
17. As a developer, a run in progress when the service restarts shows "Stopped: the computer restarted" with a **Continue** button, and the conversation is kept.
18. As a developer, an out-of-date helper shows "Needs update" in the web app with the one command to fix it.
19. As a developer on Linux with no screen, `clearspec login` asks whether to keep clearspec running while I'm logged out, defaulting to yes.
20. As a developer without admin rights (a work laptop), every step works.
21. As a developer, if I'm tricked into opening an Allow page for someone else's computer, the page shows enough (name, OS, location, time, "only approve a code from your own terminal") for me to notice. A code typed from another device expires within 10 minutes.
22. As the person deploying the Worker, a missing or misspelled `MODE` stops the Worker with a clear configuration error instead of turning sign-in off.

## Implementation Decisions

### Terms

- **Device:** one OS user on one computer. It replaces "connector" in new code and UI text. The existing `connectors` table becomes `devices`.
- **Device key:** an Ed25519 key pair made by the CLI at sign-in.
- **Service:** the background process (`clearspec daemon`), started by the OS.
- **Supervisor:** a small parent process that starts the service and restarts it if it exits.

### CLI commands (cli-app/bin/clearspec.mjs)

| Command | Behaviour |
| --- | --- |
| `clearspec login [--server URL] [--no-browser]` | Sign in (if not already), install the service, start it, wait for "Connected", exit. `--no-browser` forces the link and code |
| `clearspec logout` | Tell the Worker to revoke this device, stop and uninstall the service, delete the key and state |
| `clearspec status` | Print sign-in, connection, service and run state from the running service. If no service is reachable, say why: not installed, stopped, or broken install |
| `clearspec logs [-f]` | Print the service log. `-f` follows it |
| `clearspec start`, `stop`, `restart` | Control the service through the OS service manager |
| `clearspec daemon` | The service entry point. Not for people. Prints a hint if run by hand |

`connect`, `service install|status|uninstall` and the pairing-code flow are removed. There are no users to migrate.

The default server is the production web app URL, and `--server` overrides it. `CLEARSPEC_HOME` still moves all state (tests use it).

### Files on the computer (`~/.clearspec/`, or `CLEARSPEC_HOME`)

| Path | Contents |
| --- | --- |
| `device.json` | `{ server, deviceId, login, name, alg: "ed25519", keyStore: "os" \| "file" }`. No secret when `keyStore` is `"os"` |
| `device.key` | The private key, only when the OS has no secret store. Readable only by the user (mode 0600 on Linux and macOS; ACL restricted to the user on Windows) |
| `app/` | A copy of the running clearspec package, made when `login` runs from npm's `npx` cache. The service always points at `~/.clearspec/app/`, or at the global install if `login` ran from one |
| `runs.json` | Runs the service is relaying: `[{ runId, sessionId, projectDir, startedAt }]` |
| `folders.json` | Unchanged (trusted folders) |
| `logs/clearspec.log` | Rotated at 5 MB, 3 files kept |

### Device key storage

- Private key in the OS secret store through `@napi-rs/keyring`: Windows Credential Manager, macOS Keychain, Linux Secret Service. It's a new dependency and has prebuilt binaries for all three OSes.
- If the store is missing (headless Linux, containers), use `device.key` and say so in `clearspec status`.
- The spec is honest about what this protects. The secret store stops the key from being copied off disk, out of backups or by other OS users. It does not stop a program running as the same user. Agent shell access is the remaining risk, and Spec 2 handles it.

### Signing in: localhost return (main path)

Follows RFC 8252 (OAuth for native apps) with PKCE.

1. The CLI makes the key pair and a PKCE `verifier` plus `challenge = base64url(sha256(verifier))`. It listens on `127.0.0.1` on a random port, for one request, for at most 10 minutes.
2. The CLI opens `GET /device/authorize?port=P&state=S&challenge=C&pub=PUBKEY&name=N&platform=PL&fp=FP`.
3. The Allow page requires sign-in, and that sign-in must be recent: within 12 hours, otherwise GitHub sign-in runs again first. It shows:
   - the device name and platform;
   - approximate location from Cloudflare's request data;
   - the time;
   - "Reconnect <name>" when the fingerprint or key matches a device this user already has;
   - **Allow** and **Deny**.
4. **Allow** is a form POST, protected by a same-origin check and a CSRF token tied to the session. The Worker stores a one-time authorization code bound to `{ uid, challenge, pub, name, platform, fp }` for 2 minutes. It then redirects to `http://127.0.0.1:P/callback?code=X&state=S`.
5. The CLI checks `state`, then calls `POST /api/device/token { grant: "authorization_code", code, verifier }`. The Worker checks `sha256(verifier) == challenge`, uses up the code, creates or reuses the device, and answers `{ deviceId, login }`.

The redirect only ever goes to `127.0.0.1` with the port the CLI chose. The Worker never redirects anywhere else.

### Signing in: link and code (no browser)

Follows RFC 8628 (OAuth device flow).

1. `POST /api/device/code { pub, name, platform, fp }` returns `{ device_code, user_code, verification_uri, interval: 5, expires_in: 600 }`.
   - `user_code` is 8 characters from the existing 32-character alphabet, shown as `WXYZ-1234`.
   - `device_code` is 32 random bytes.
   - The Worker records the caller's approximate location, from `request.cf`, for the Allow page.
2. The CLI prints the link and code and keeps polling `POST /api/device/token { grant: "device_code", device_code }`. The answers are `authorization_pending`, `slow_down`, `access_denied` and `expired_token`, as in the RFC, or `{ deviceId, login }`.
3. The user opens `/link`, types the code, and gets the same Allow page. The page adds a line: "Only approve a code from your own terminal. If someone sent you this code, click Deny."

The CLI uses this path when `--no-browser` is given, when there's no display (`DISPLAY` and `WAYLAND_DISPLAY` empty on Linux, or an SSH session), or when opening a browser fails. It always prints the link and code as a fallback while waiting on the localhost path.

### Rate limits (Worker)

- `POST /api/device/code`: 10 per IP per hour.
- Code entry on `/link`: 5 failed attempts per user per 15 minutes, then a 15-minute lockout.
- `POST /api/device/token` polling: faster than `interval` gets `slow_down`.
- Challenge requests: 30 per device per hour.

The limits are stored in the `Pairing` Durable Object, renamed `DeviceAuth`, which already holds short-lived codes.

### Device identity and re-adding

- **Fingerprint:** `fp = base64url(sha256("clearspec-device-v1\0" + osMachineId + "\0" + osUsername))`.
  - `osMachineId` is the Windows `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`, the macOS `IOPlatformUUID`, or the Linux `/etc/machine-id`.
  - The raw machine id never leaves the computer.
  - The Worker stores `HMAC(DEVICE_FP_SECRET, uid + fp)`, so the same machine can't be linked across users.
- **Matching when a device is approved:**
  - A device of this user with the same public key, or the same stored fingerprint, is **reused**: same `deviceId`, the new public key replaces the old one, `revoked` is cleared, and the name and platform are updated.
  - Otherwise a new device is created.
  - So environments (`targets[deviceId]`), chats (`device_id`) and capabilities (`caps.device_id`) carry over unchanged.
- **Removing a device** sets `revoked_at` and clears `public_key`. The row, its id and its fingerprint stay so a later re-add finds them. Environments and chats are kept. The UI shows removed devices under "Removed computers", where they can also be deleted for good.

### Worker schema (UserHub)

```
devices (
  id TEXT PRIMARY KEY,          -- unchanged format (hex)
  name TEXT, platform TEXT, version TEXT, cwd TEXT,
  alg TEXT,                     -- "ed25519"; room for a post-quantum algorithm later
  public_key TEXT,              -- base64url raw key; NULL when revoked
  fp_hash TEXT,                 -- HMAC(DEVICE_FP_SECRET, uid + fp)
  created REAL, last_seen REAL, revoked_at REAL
)
```

`connectors` and its `secret_hash` go away; there's no data to keep.

### Proving identity on connect: signed challenge and short-lived token

The standard shape is RFC 7523 (sign-in with a private key), using a compact signed message rather than a full JWT library.

1. `POST /api/device/challenge { deviceId }` returns `{ nonce, exp }`: 32 random bytes, single use, valid 60 s, stored in the device's UserHub.
2. The CLI signs the UTF-8 bytes of `clearspec-device-v1\n<server origin>\n<deviceId>\n<nonce>` with its private key.
3. `POST /api/device/session { deviceId, nonce, sig }`. The Worker verifies with `crypto.subtle` Ed25519 against the stored public key, uses up the nonce, and answers `{ access, exp }`.
   - `access` is an HMAC-signed token with `{ uid, deviceId, exp: now + 15 min, v: 1 }`, signed with `DEVICE_TOKEN_SECRET`.
   - It's a different secret from the session cookie's.
4. Every device request and WebSocket uses `Authorization: Bearer <access>`. Nothing secret goes in a URL. Node's `ws` sends the header on the upgrade.
5. The CLI gets a new access token before the old one expires, with a new challenge.

**Re-check on open connections.** Every 6 hours the UserHub sends `{ t: "reauth", nonce }` on the device socket. The service answers `{ t: "reauth", sig }` within 30 s or the socket closes with 4401. A revoked device fails at once.

**Run connections.** The runner socket (`/ws/runner/:runId`) and attachment downloads use the same device bearer token. The Run object accepts them only when the token's `deviceId` equals the run's `connectorId` (renamed `deviceId`) and its `uid` equals the run's owner. The separate per-run `runToken` and the `?token=` query are removed.

### Revocation

`POST /api/devices/:id/remove`, or `logout` from the CLI (which signs a revoke request with its key):

1. Sets `revoked_at` and clears `public_key`, so new challenges fail at once.
2. Sends `{ t: "revoked" }` and closes the device socket with 4401.
3. For every run of this device in a live state, calls `run.revokeRunner(deviceId)`. That closes its runner sockets with 4401 and marks the run `stopped` with detail "Computer removed".
4. Access tokens already issued die within 15 minutes at most. The Worker also checks `revoked_at` on every token use, so in practice they stop working at once.

On `revoked`, the service deletes its key and `device.json`, uninstalls its own OS service entry, and exits.

### The service process

- **Supervisor.** The OS starts `clearspec daemon`, which is the supervisor. It spawns the real service as a child and restarts it on any exit, with backoff from 1 s up to 60 s, reset after 10 minutes of uptime. It stops only on `clearspec stop` or `logout`, or when the child exits with code 3 ("revoked, don't restart"). This gives the same restart behaviour on all three OSes and doesn't depend on Task Scheduler's restart rules.
- **Single instance.** The supervisor listens on a local control channel:
  - Windows: named pipe `\\.\pipe\clearspec-<sha256(osUser)[0..12]>`.
  - macOS and Linux: Unix socket `~/.clearspec/control.sock`, mode 0600.
  - If it can't bind because a live instance answers, it exits with code 0 and prints nothing. A Unix socket that refuses connections is stale, so it's removed and bound again. The process-id lock file goes away.
- **Control commands** (`status`, `restart`, `stop`, `logs-path`) go over this channel as one JSON line each. `clearspec status` and `clearspec login` use it to detect a running service.
- **Connection.** One WebSocket to `/ws/device` with the bearer token. It keeps today's keepalive (ping every 20 s, and the "this process was frozen" check after sleep) and today's full-jitter reconnect backoff.
  - On every reconnect it gets a new access token first.
  - On `hello` it sends `{ name, platform, version, runs: [...] }` as today, plus `folders: [{ path, exists }]` for every folder the Worker has listed for this device's environments, so missing folders show as "Folder not found on this computer".
- **Network changes.** No special handling. A dead socket is caught by the keepalive within about 30 s, and reconnecting handles the rest.
- **Logs.** Each line has a timestamp and a level. Bearer tokens, signatures, nonces, private keys and authorization codes are never logged: a helper replaces any of them with `[redacted]`.

### Runs when the service restarts

- The service writes `runs.json` whenever a run starts or ends.
- On start, any run listed there isn't live any more, because the agent died with the old process. The service reconnects to each such run and sends `status: "interrupted"` with detail "Stopped: the computer restarted", then removes it from `runs.json`.
- The Worker's existing `reconcileLive` on `hello` covers the case where the service can't do this.
- The chat view's existing **Continue** path (a new run seeded with the transcript) is the way forward. No automatic resume in this spec.

### Background service per OS

All three install for the current user only, need no admin rights, and run `"<node>" "<clearspec>/bin/clearspec.mjs" daemon`. `<node>` is `process.execPath` when `login` runs. If Node later moves (a different version selected with nvm or fnm), `clearspec status` reports "Service points at a Node that no longer exists, run `clearspec login` to repair", and `login` rewrites the entry.

| | Windows | macOS | Linux |
| --- | --- | --- | --- |
| Mechanism | Task Scheduler task `clearspec`, created from XML with `schtasks /Create /XML /F` | LaunchAgent `~/Library/LaunchAgents/dev.clearspec.agent.plist`, loaded with `launchctl bootstrap gui/<uid>` | `~/.config/systemd/user/clearspec.service`, `systemctl --user enable --now clearspec` |
| Starts | `LogonTrigger` for this user | `RunAtLoad` | `WantedBy=default.target` |
| Restarts | Supervisor | Supervisor, plus `KeepAlive` set to true | Supervisor, plus `Restart=always`, `RestartSec=5` |
| Runs while logged out | No | No | Only with linger: `login` asks "Keep clearspec running when you're logged out?" (default yes when there's no display) and runs `loginctl enable-linger` |
| No window | Action is `wscript.exe "%LOCALAPPDATA%\clearspec\run-hidden.vbs"`, which starts node with a hidden window | Not needed | Not needed |
| Power | `DisallowStartIfOnBatteries=false`, `StopIfGoingOnBatteries=false`, `ExecutionTimeLimit=PT0S`, `MultipleInstancesPolicy=IgnoreNew` | Default | Default |
| stop / start | `schtasks /End` and `/Run` | `launchctl kill TERM` and `kickstart` | `systemctl --user stop` and `start` |
| Uninstall | `schtasks /Delete /F` | `launchctl bootout`, delete the plist | `systemctl --user disable --now`, delete the unit |

Where the OS has no service manager (no systemd: some containers, older WSL), `login` says so and prints how to run `clearspec daemon` in the foreground.

On macOS the first time the service reads `~/Documents`, `~/Desktop` or `~/Downloads`, macOS asks for permission. `login` says this up front, and Ventura and later show "Background item added". Both are expected.

Each OS lives in its own module behind one interface: `cli-app/src/os-service/{windows,macos,linux}.mjs`, each exporting `install({ node, entry })`, `uninstall()`, `start()`, `stop()` and `status()`. Everything else is shared.

### Worker sign-in default (P0)

- `MODE` must be `prod` or `dev`. Anything else, including missing, answers every request with 500 "Server misconfigured: MODE must be prod or dev" and logs the reason. The Worker never runs with sign-in off by accident.
- `MODE=prod` also requires `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `DEVICE_TOKEN_SECRET` and `DEVICE_FP_SECRET`, each secret at least 32 bytes. Otherwise it gives the same 500 with the missing names.
- `MODE=dev` keeps the shared dev user and `/auth/dev-login`, but only when the request's host is `localhost` or `127.0.0.1`. Any other host gets 403. `.dev.vars` sets `MODE=dev`, and `wrangler.jsonc` keeps `MODE: "prod"`.
- The session cookie gains `iat` (issued at) for the Allow page's recent sign-in check.
- Every cookie-authenticated state-changing request (POST to `/api/*`) must carry an `Origin` header equal to the app's own origin, or it gets 403. This is CSRF protection for the whole API, not only the Allow page.

### Web app

- The device picker shows each device's state:
  - **Online:** socket open.
  - **Reconnecting:** socket closed less than 2 minutes ago.
  - **Offline · last seen …**
  - **Needs update:** the version reported in `hello` is below the Worker's `MIN_HELPER_VERSION`.
  - **Removed.**
- **Add a computer** shows `npm i -g clearspec` and `clearspec login --server <origin>`, the latter only when the origin isn't the default. It no longer shows a pairing code.
- The Offline text says: "It reconnects by itself when the computer is on and you're logged in. If it doesn't, run `clearspec status` on it."
- New pages: `/device/authorize` (Allow) and `/link` (enter a code). They're server-rendered by the Worker, so they work before the SPA loads, and set `frame-ancestors 'none'` so they can't be shown inside another site.
- The hardcoded `npx -y clearspec@0.3` strings in [index.ts:119](../../web-app/worker/src/index.ts:119) and [device-picker.tsx:13](../../web-app/ui/src/components/app/device-picker.tsx:13) go away.

### Worker routes

| Route | Auth | Purpose |
| --- | --- | --- |
| `GET /device/authorize` | Cookie, recent sign-in | Allow page, localhost return |
| `POST /device/authorize` | Cookie, CSRF | Allow or Deny, then redirect to `127.0.0.1` |
| `GET /link`, `POST /link` | Cookie, recent sign-in, CSRF | Enter a code, then the Allow page |
| `POST /api/device/code` | None, rate-limited | Start the link-and-code flow |
| `POST /api/device/token` | None (code plus verifier, or device_code) | Finish sign-in, returning `{ deviceId, login }` |
| `POST /api/device/challenge` | None, rate-limited | Nonce for a device |
| `POST /api/device/session` | Signature | Short-lived access token |
| `POST /api/device/revoke` | Signature | `clearspec logout` |
| `GET /ws/device` | Bearer | The service's connection (replaces `/ws/connector`) |
| `GET /ws/runner/:runId` | Bearer, device owns run | Replaces `?token=` |
| `GET /runner/:runId/attachment/:name` | Bearer, device owns run | Replaces `?token=` |
| `POST /api/devices/:id/remove` | Cookie, CSRF | Revoke (replaces `/api/connectors/:id/remove`) |

`/api/connectors/claim`, `/api/connectors/pair`, `/api/runner/:id/body` and the `Pairing` code-claim flow are removed.

### Post-quantum note

The connection is encrypted by Cloudflare's TLS, which already uses post-quantum key exchange. Device keys are Ed25519. A signature only has to hold at the moment of signing, so a future quantum computer can't use one recorded today. `devices.alg` and the `v1` in every signed message allow a switch to ML-DSA later without re-adding devices: the service signs with both during the changeover.

## Testing Decisions

Good tests here drive the system from the outside: the CLI's commands, the Worker's HTTP and WebSocket routes, and the files on disk. They check what a user or an attacker would see, not internal functions.

- **Worker auth tests** (new, in `web-app/test/`, run against `wrangler dev` like the existing `e2e.mjs`):
  - Missing or invalid `MODE` answers 500.
  - `MODE=dev` from a non-localhost host answers 403.
  - A POST without a matching `Origin` answers 403.
  - Localhost-return flow: a wrong verifier, a reused code or a wrong `state` is rejected.
  - Link-and-code flow: pending, slow_down, denied and expired answers, plus the code-entry lockout.
  - Signed challenge: a wrong key, a reused nonce, an expired nonce or a signature for another device id is rejected. Tokens in a query string are ignored.
  - Re-add: the same fingerprint, the same key, and a different user each produce the right device id.
  - Revocation: device and runner sockets close with 4401, live runs become `stopped`, and an already-issued access token fails.
  - Re-check: a missing or wrong `reauth` answer closes the socket.
  - Runner socket: a token for another device or another owner is rejected.
- **CLI tests** (extending `cli-app/test/smoke.mjs`, with `CLEARSPEC_HOME` set to a temp folder and a fake OS-service module that records calls instead of touching the real OS):
  - `login` against a test Worker, through both paths; `status`, `stop`, `start`, `restart`, `logout`.
  - Single instance: a second `daemon` exits 0. A stale Unix socket is replaced.
  - Supervisor: killing the child brings it back; exit code 3 does not.
  - Sleep: with a small `CLEARSPEC_PING_MS`, pausing the process (SIGSTOP and SIGCONT on POSIX) makes it reconnect and get a new token.
  - Restart with a run in `runs.json` reports `interrupted`.
  - Logs contain none of the token, signature, nonce or key values used in the test.
- **OS service modules:** each module's `install` output (the XML, plist and unit text) is checked against fixture files, so changes are reviewed. Real install, start, reboot and uninstall are a manual checklist per OS in `.scratch/device-connection/os-checklist.md`, run on Windows 11, macOS (current) and Ubuntu LTS before release:
  - Login, then log out of the OS and back in.
  - Sleep overnight.
  - Reboot.
  - Switch Wi-Fi.
  - Remove the device from the web app.
  - `logout`.
- **Prior art:** `cli-app/test/smoke.mjs` (engine against the mock ACP agent), `web-app/test/e2e.mjs` (Worker through the real CLI), and the keepalive and backoff code in `remote.mjs`.

## Out of Scope

- Everything in Spec 2: which folders a run may use, agent permission policy, file sync manifest, preview isolation, Restore, attachments, agent switching, Git ownership.
- Tray or menu-bar icon.
- Self-update. The web app shows "Needs update" instead.
- Automatically resuming an interrupted run.
- Moving existing users off `connect` and pairing codes. There are none; the old paths are deleted.
- Running as a system service, or for several OS users from one install.
- Teams or shared devices.

## Further Notes

- The agreed decisions behind this spec, and the reasons for them, are in the conversation of 2026-12-07: global install or `npx` copy; localhost return first; link and code for machines without a browser; end the run and offer Continue on restart; ask about linger on Linux; tray and self-update later; keep environments when a device is removed.
- The industry patterns this copies: `gh auth login` and Azure CLI (device flow), `wrangler login` and `gcloud auth login` (localhost return), VS Code Remote Tunnels and `cloudflared` (per-user service, outbound connection), SSH (Ed25519 device keys).
- `GLOSSARY.md` at the repo root still describes the "Release Console" sample. "Device", "Environment", "Folder", "Chat" and "Run" for clearspec should be recorded there once this lands.
