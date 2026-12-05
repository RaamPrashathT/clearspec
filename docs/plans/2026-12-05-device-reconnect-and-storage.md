# Permanent device pairing and Cloudflare storage

**Recommendation.** Fix device visibility and reconnection first. Use D1 for the device registry and searchable run summaries. Keep Durable Objects for live coordination, histories, attachments, and generated artifacts. The connector and browser changes make a paired device usable after Wi-Fi drops, sleep, or a helper restart.

The [Cloudflare persistence research](../research/2026-12-05-cloudflare-persistence.md) compares storage limits, consistency, and migration options.
The [workspace and chat history plan](2026-12-05-product-workspace.md) covers how those changes appear in the app, including saved environments, the device switcher, and browsing past chats.

## What the current app does

ClearSpec already has a database. Wrangler declares three SQLite-backed Durable Object classes. `UserHub` stores device records and a run index per GitHub user. `Run` stores run settings, history and file copies per run. `Pairing` stores one-time codes. Cloudflare gives each instance its own persistent, transactional database, so an individual socket closing does not erase its rows. The per-user and per-run split is already a form of partitioning. [Worker bindings](../../web-app/wrangler.jsonc) · [UserHub and Pairing](../../web-app/worker/src/user-hub.ts) · [Run](../../web-app/worker/src/run.ts) · [Cloudflare SQLite storage](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/)

| What can look like a lost pairing | What the code does today |
| --- | --- |
| The browser loses network access or the device-list API fails | Setup converts a failed refresh into an empty list and clears the selected device. A successful refresh then reloads the registry. An expired browser session or a different GitHub account can also present as missing devices. |
| The helper loses its connection | The registry still has the device. `online` is derived from the current sockets. The helper retries from its saved credential, but its connector can log “Online” as soon as the socket opens, before the server has confirmed it, and has no explicit handshake deadline. |
| The helper window closes or the computer reboots | The credential remains in `~/.clearspec/connector.json`. The helper is a foreground process today, so it stays offline until someone starts it again. `clearspec connect` without a code reuses that credential from the same OS profile and `CLEARSPEC_HOME`. |
| The process starts under another profile, app origin or environment | The local setting holds one server/token pairing. Running under a different profile can look for a different file, and pairing with a new server overwrites the old entry. A dev reset or a different deployment namespace can also have a different registry. |
| An active run loses its process | The helper keeps active sessions and the runner’s resend buffer in memory. A socket drop can recover while the process lives. Restarting it reconnects the computer but does not reconstruct the old run or its provider session. |
| Someone removes the device | The Worker closes the relevant connector socket and deletes its record. A later reconnect with that credential is rejected. This is the intentional unpair action. |

[Setup view](../../web-app/ui/src/views/setup.tsx) · [Connector](../../cli-app/src/remote.mjs) · [Local engine](../../cli-app/src/server.mjs) · [Production session handling](../../web-app/worker/src/auth.ts)

**Observed locally on December 5, 2026.** With a fresh Wrangler data directory and the checked-out `0.3.0` helper, a controlled loopback connection cut left the same device record visible as offline. Restoring the route reconnected the running helper. Killing and restarting the helper without a pairing code also restored the same device ID, with one registry row and the same saved credential. Explicit removal rejected that credential on the next attempt. This checked the device lifecycle with a mockable local connection. The hosted incident, physical sleep/resume and in-flight provider recovery remain unverified. The hosted pairing route in this checkout still pins `clearspec@0.2`, so confirm the installed version when comparing behavior. [Pairing route](../../web-app/worker/src/index.ts) · [CLI manifest](../../cli-app/package.json)

## Proposed storage and transport

```mermaid
flowchart LR
    UI["Browser"] <-->|HTTPS and WebSocket| Worker["Cloudflare Worker"]
    Worker --> D1["D1 · device registry and run summaries"]
    Worker <--> Hub["UserHub DO · live device presence"]
    Worker <--> Run["Run DO · live run state, replay, and files"]
    Hub <-->|Outbound WSS| Helper["Helper under the local user"]
    Run <-->|Outbound WSS| Helper
    Helper <-->|Existing HTTPS attachment route| Worker
    Helper <-->|SDK or ACP| Agent["Local coding agent"]
```

| Data | Proposed home | Reason |
| --- | --- | --- |
| Stable device identity, owner, hashed credential, creation and revocation timestamps, and coarse last-seen | D1 `devices` | List online and offline records together and query or audit them independently of transport. Index by owner and keep revocation timestamps for migration and audit. |
| Run ownership, assigned device, title and recent status for history | D1 `runs` | Replace the current list path that reads each Run object to refresh status with an indexed, paginated list. Use the per-run Durable Object for live state and publish versioned summary updates to D1 on meaningful transitions. |
| Active sockets, per-device command routing and live run ordering | Existing `UserHub` and `Run` Durable Objects | Their per-owner or per-run routing already matches the workload. Accept sockets with the Hibernation API and keep recoverable coordination state in storage or socket attachments. |
| Live run transcript and reconnect data | `Run` Durable Object initially | Keep ordering local to a run. Add bounded replay or paged history as the protocol grows. Measure the actual need for cross-run transcript search before introducing a shared transcript store. |
| Pairing codes | Existing `Pairing` Durable Object initially | Short-lived, single-use state. Change how claims recover if the response is lost, independently of moving records. |
| Attachments and generated artifacts | Existing per-run SQLite storage | Keep the existing file routes and owner checks. Validate new attachments before writing them and retain the current generated-preview limit. |

D1 is useful for queries across device and run records. A single D1 database serializes work and has a finite capacity, so avoid a write for every heartbeat or streamed token. Use the primary for device authentication and revocation decisions. If read replicas are enabled for history later, use D1 Sessions and bookmarks where a browser must see its last write. [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) · [D1 read replication](https://developers.cloudflare.com/d1/best-practices/read-replication/)

ClearSpec currently accepts five attachments of up to 10 MiB per upload. It passes them in a single Worker-to-Durable-Object RPC and stores each in one SQLite row. Cloudflare caps one row at 8 MB and one serialized RPC at 32 MiB. Set the proposed cap to **6 MiB per file** across the browser, Worker and helper. This leaves room for row overhead and keeps a five-file batch at 30 MiB before serialization. The generated-preview path has a separate 900 KiB cap. [Durable Object limits](https://developers.cloudflare.com/durable-objects/platform/limits/#sql-storage-limits) · [Workers RPC limits](https://developers.cloudflare.com/workers/runtime-apis/rpc/#limits) · [Current upload handler](../../web-app/worker/src/index.ts) · [Preview relay](../../cli-app/src/remote.mjs)

## Connection contract

### 1. Pair once with a stable device ID

Keep the short-lived code as the initial browser-to-helper handoff. Give each pairing a stable random device ID and revocable, high-entropy credential. Store its hash server-side and persist the credential locally by app origin and OS user. Write local state atomically and keep the configured default project and account label with the profile. Preserve existing `uid.deviceId.secret` credentials on upgrade. For Windows, use user-scoped credential protection such as DPAPI. Keep server and local diagnostics free of bearer tokens and pairing codes. [Microsoft DPAPI](https://learn.microsoft.com/en-us/windows/win32/api/dpapi/nf-dpapi-cryptprotectdata) · [Existing connector credential format](../../web-app/worker/src/user-hub.ts)

Make the claim retryable for the same installation when the server saved the device but its response was lost. One design is to persist a client-generated high-entropy claim secret before the call. The first claim atomically binds the code to its proof and a device ID in the Pairing object. Upsert the D1 device record by that ID and return success after both stores have committed. During a short window only the original claimant can retry the same operation, including when the first D1 upsert timed out. A revocation supersedes claim retries. Rate-limit claim attempts and keep explicit removal or credential replacement as the recovery path for a lost credential. RFC 8628 covers short-lived device enrollment and attempt limits. ClearSpec can keep its existing code direction and application-specific protocol. [IETF device authorization considerations](https://datatracker.ietf.org/doc/html/rfc8628#section-5)

### 2. Reconnect automatically and show honest status

Keep outbound WSS and the authenticated loopback engine. Add an application-level **ready** acknowledgement, a handshake timeout, a ping/pong deadline, and capped exponential backoff with jitter. Start with a 10-second handshake deadline and a retry cap near 30 seconds, then tune from measured reconnect times. Treat DNS failures, network loss, proxy failures and 5xx responses as retryable. Stop automatic retries for an explicit revocation or a verified credential rejection, with a distinct status for a newer helper instance replacing the current one. Send device credentials in an authorization header for the new protocol and preserve compatibility for older helpers during rollout. [WebSocket reconnect guidance](https://www.rfc-editor.org/rfc/rfc6455#section-7.2.3) · [Cloudflare WebSockets](https://developers.cloudflare.com/network/websockets/) · [Cloudflare Hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

Derive **Online** from a ready connection for the current device generation. Attach a generation to socket state so a late close from an old connection cannot mark a new socket offline. Keep registry rows in the UI on fetch errors, show the last confirmed status with a stale indicator, and refresh when the browser regains connectivity or focus. Distinguish **Offline**, **Reconnecting**, **Sign in again** and **Pair again**. Use per-socket presence for routing and update durable last-seen on transitions or at a coarse interval. [Durable Object socket state](https://developers.cloudflare.com/durable-objects/api/state/) · [Setup view](../../web-app/ui/src/views/setup.tsx)

### 3. Start at login when the user opts in

Ship a foreground `connect` command for troubleshooting and a user-level background option such as `clearspec service install|status|uninstall`. Start with a Windows Task Scheduler logon task running under the same user, with restart-on-failure and a single instance. Use a stable, versioned local launcher with explicit working directory and profile settings. This keeps the user’s provider logins and project access available after login and avoids an npm download on every restart. macOS and Linux can follow with a user LaunchAgent and systemd user service after the Windows flow works. The device remains registered while the computer is powered off or asleep. It can accept work once its helper is running and reachable. [Windows logon tasks](https://learn.microsoft.com/en-us/windows/win32/taskschd/logontrigger) · [Windows restart behavior](https://learn.microsoft.com/en-us/windows/win32/taskschd/tasksettings-restartcount) · [Apple Service Management](https://developer.apple.com/documentation/servicemanagement/smappservice) · [systemd services](https://www.freedesktop.org/software/systemd/man/latest/systemd.service.html)

### 4. Treat active-run recovery as a separate guarantee

First make socket recovery reliable while the helper and local agent still live. Give starts and commands stable IDs, acknowledge them after the runner accepts them, and show **Waiting for computer** or a retryable failure if delivery is ambiguous. Use explicit event sequence numbers and let the server acknowledge committed ranges. The helper can drop acknowledged entries from its buffer and replay only unacknowledged entries. On terminal status, retain the outbox until the final events and file metadata are acknowledged. A pending tool approval should be tied to that run and its current question or command generation so a delayed request cannot answer a retired prompt.

If the helper restarts and reports no local instance of a previously active run, mark that run **Interrupted** and preserve the saved transcript and artifacts. Add disk-backed checkpoints, an outbox and provider-specific resume only after there is a tested way to reattach each supported adapter. Offer an explicit continue-from-checkpoint action where supported. Recovery should avoid blindly starting a second coding agent or replaying file writes. The open browser can still show history and files while the device is offline. [Current Run relay and cursor](../../web-app/worker/src/run.ts) · [Helper replay buffer](../../cli-app/src/remote.mjs)

## Implementation order

| Stage | What to ship | Acceptance |
| --- | --- | --- |
| 1. Device status and reconnect | Preserve the cached list on fetch errors, distinguish auth and network errors, add handshake and reconnect behavior, and align the generated pairing command with an available, compatible helper release. Repair the checked-in E2E test so the core path runs in CI or as a dedicated integration job. | Cut the network path, restart the helper, and reopen the browser. The same device ID returns with no new pairing code. Repeated drops create no duplicate devices. A real removal rejects the credential. |
| 2. Background helper | Add the opt-in Windows per-user startup path, diagnostic status and logs. Use an isolated app profile for tests and ensure a second instance cannot fight the first one. | After sign-in or a helper crash, the task brings the same device online. Manual start, uninstall, sign-out and revoked credentials behave distinctly. |
| 3. D1 registry and index | Add versioned D1 migrations and environment-specific bindings. Copy each owner’s device IDs, hashes, timestamps and run index idempotently. Gate the per-owner cutover and preserve revocations. Keep existing Run objects and their history. | A migrated helper reconnects with its old credential and ID. Counts and ownership match before cutover. Revoked devices stay revoked, and rollback cannot restore revoked access. |
| 4. Active-run delivery | Add acknowledged starts, command IDs, replay cursors and interrupted-run handling. Measure queue depth, retry rates and transcript replay size before adding restart-resume support. | Disconnect at start, after an answer, during output and at completion. Restore the active session after a transient drop with no duplicate messages or commands. A killed process yields a clear, recoverable interrupted run. |

The attachment limit correction can ship independently. Verify that a batch of five 6 MiB files reaches the helper intact, that over-limit uploads fail before the Worker attempts a database write, and that existing files remain readable.

### Cutover and measurement

Run the D1 migration against dev and staging first. Existing device authorization is in the per-owner UserHub, so a bounded, authenticated per-owner export and initial backfill at sign-in or connector authentication has a straightforward discovery path. For each owner, gate the switch, reconcile old and new rows, and use one writer for registry mutations. Route by a durable migration marker. Avoid legacy fallback after a device has been revoked. Keep old objects until reconciliation, rollback and existing run links have been tested. Rollback must account for registrations and revocations written after cutover. Use numbered migrations and keep dev, staging and production bindings separate. [Cloudflare D1 migrations](https://developers.cloudflare.com/d1/reference/migrations/) · [D1 database API](https://developers.cloudflare.com/d1/worker-api/d1-database/)

Track connection attempts and recovery time, unexpected auth rejections, stale presence, duplicate start suppression, run-history query cost, attachment transfer failures and bytes stored. Record the device ID and close reason without the credential. Start with the current hosted helper version and a normal Wi-Fi/sleep reproduction. The loopback result makes the frontend’s empty-list fallback, helper version, process lifetime, and production profile differences concrete places to investigate before attributing the incident to database capacity.
