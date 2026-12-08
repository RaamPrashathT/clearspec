# 02: Sign in a computer with a link and code (tracer bullet)

**What to build:** The new device sign-in and connection, end to end, replacing pairing codes and `clearspec connect`. `clearspec login --no-browser` creates an Ed25519 key pair, prints a link and an 8-character code, and waits. The user opens `/link` in the signed-in browser, enters the code, sees an Allow page, and clicks Allow. The CLI receives its device id. `clearspec daemon` (run in a terminal for now) gets a nonce, signs it, receives a 15-minute access token, and opens the device WebSocket with `Authorization: Bearer`. It renews the token before it expires and on every reconnect. Agent discovery, folder picking, skills and starting a run all work over the new connection as they did before.

"Connector" becomes "device" in the Worker's storage, routes and new UI text. The pairing-code flow, `/api/connectors/claim`, `/api/connectors/pair`, `/ws/connector`, `clearspec connect` and `clearspec service` are deleted. There are no users to migrate.

For now the private key is stored in a file only the user can read (ticket 08 moves it to the OS's secure storage).

Spec: [Signing in: link and code](../spec.md#signing-in-link-and-code-no-browser), [Proving identity on connect](../spec.md#proving-identity-on-connect-signed-challenge-and-short-lived-token), [Worker schema](../spec.md#worker-schema-userhub)

**Blocked by:** 01

**Status:** resolved

- [ ] `devices` table as in the spec (`alg`, `public_key`, `fp_hash`, `revoked_at`); `connectors` and its secret hash are gone.
- [ ] `POST /api/device/code` → `{ device_code, user_code, verification_uri, interval, expires_in: 600 }`; `POST /api/device/token` answers `authorization_pending`, `slow_down`, `access_denied`, `expired_token`, or `{ deviceId, login }`.
- [ ] `/link` and the Allow page are Worker-rendered, need sign-in, use a CSRF token, and set `frame-ancestors 'none'`. Allow and Deny both work.
- [ ] `POST /api/device/challenge` gives a single-use nonce valid for 60 s; `POST /api/device/session` verifies the Ed25519 signature over `clearspec-device-v1\n<origin>\n<deviceId>\n<nonce>` and returns an HMAC-signed access token (`uid`, `deviceId`, `exp` +15 min).
- [ ] `/ws/device` accepts only a valid bearer token; a token in the query string is ignored.
- [ ] Rejected: a wrong key, a reused nonce, an expired nonce, a signature made for another device id, an expired access token.
- [ ] `clearspec daemon` keeps today's keepalive and full-jitter reconnect, and fetches a fresh token before each reconnect.
- [ ] With the mock ACP agent: `login --no-browser` → approve → `daemon` → start a run in the web app → answer a question → spec delivered.
- [ ] The CLI smoke test and the Worker typecheck/build pass; the old pairing tests are removed or rewritten.
