# Device sign-in and connection protocol (ticket 02)

The exact messages between `clearspec` (CLI) and the Worker. Both sides follow this file; the spec explains why.

## Encodings

- `b64url`: base64url without padding.
- Public key: the raw 32-byte Ed25519 public key, `b64url` (43 characters). In Node: `publicKey.export({ format: "jwk" }).x`. In the Worker: `crypto.subtle.importKey("raw", bytes, { name: "Ed25519" }, false, ["verify"])`.
- Signature: raw 64-byte Ed25519 signature, `b64url`. In Node: `crypto.sign(null, Buffer.from(message, "utf8"), privateKey)`.
- Fingerprint `fp`: `b64url(sha256("clearspec-device-v1\0" + machineId + "\0" + osUsername))`, 43 characters. Sent at sign-in; ticket 06 uses it.

## Limits the Worker enforces on input

| Field | Rule |
| --- | --- |
| `pub` | b64url, decodes to exactly 32 bytes |
| `name` | 1–80 characters after trim |
| `platform` | 0–40 characters, `[a-z0-9-]` |
| `fp` | b64url, 43 characters |
| `version` | 0–20 characters |
| `user_code` | 8 characters from `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`, shown and accepted as `XXXX-XXXX` (dash and case optional on input) |

## 1. Start: `POST /api/device/code` (no auth)

Request: `{ pub, name, platform, fp, version }`

Response 200:
```json
{ "device_code": "<32 random bytes, b64url>", "user_code": "WXYZ-1234",
  "verification_uri": "<origin>/link", "verification_uri_complete": "<origin>/link?code=WXYZ-1234",
  "interval": 5, "expires_in": 600 }
```

The Worker stores the request with `request.cf?.city` and `request.cf?.country`, status `pending`, `expires = now + 600 s`. Only a SHA-256 of `device_code` is stored.

## 2. Approve: `/link` (browser, cookie)

- `GET /link[?code=…]`: needs sign-in (not signed in: redirect to `/auth/login?next=/link?code=…`). Shows a form with the code field (pre-filled from `?code`).
- `POST /link` with form fields `code`, `csrf`: looks up a pending, unexpired code and shows the Allow page: device name, platform, city and country, how long ago the code was made, the warning "Only approve a code from your own terminal. If someone sent you this code, click Deny.", and two buttons posting to `/link/decide`.
- `POST /link/decide` with form fields `code`, `decision` (`allow` or `deny`), `csrf`: records the decision with the signed-in user's `uid` and `login`, then shows "Done. Go back to your terminal." or "Denied."
- `csrf` = `b64url(HMAC-SHA256(SESSION_SECRET, "csrf\n" + uid))`. Every POST also needs `Origin` equal to the app origin. Wrong or missing → 403.
- All three pages: `content-type: text/html`, `content-security-policy: default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'`, `cache-control: no-store`. All text is HTML-escaped.

## 3. Poll: `POST /api/device/token` (no auth)

Request: `{ "grant": "device_code", "device_code": "…" }`

Responses (the RFC 8628 error names):
- 400 `{ "error": "authorization_pending" }`: not decided yet.
- 400 `{ "error": "slow_down" }`: polled within `interval` seconds of the last poll. The CLI adds 5 s to its interval.
- 400 `{ "error": "access_denied" }`: denied. The code is deleted.
- 400 `{ "error": "expired_token" }`: unknown or expired.
- 200 `{ "uid": "123", "deviceId": "a1b2c3d4e5", "login": "raamt" }`: approved. The Worker creates the device in that user's UserHub (always a new device in ticket 02), then deletes the code.

## 4. Challenge: `POST /api/device/challenge` (no auth)

Request: `{ uid, deviceId }`. Response 200 `{ "nonce": "<32 random bytes b64url>", "exp": <ms> }`, valid for 60 s, single use. Unknown or revoked device → 404 `{ "error": "unknown device" }`.

## 5. Session: `POST /api/device/session` (signature)

Request: `{ uid, deviceId, nonce, sig }`, where `sig` signs the UTF-8 bytes of:

```
clearspec-device-v1
<server origin, e.g. https://app.example or http://127.0.0.1:8787>
<deviceId>
<nonce>
```

(Lines joined with `\n`, no trailing newline. The Worker uses its own `url.origin`; the CLI uses the origin of its saved server URL.)

The Worker checks: the nonce exists for this device, is unexpired and unused (then deletes it); the device isn't revoked; the signature verifies against the stored public key. Any failure → 401 `{ "error": "bad signature" }`.

Response 200 `{ "access": "<token>", "exp": <ms> }`, valid 15 minutes.

Token: `v1.<b64url(JSON { uid, deviceId, exp })>.<b64url(HMAC-SHA256(DEVICE_TOKEN_SECRET, "v1." + payload))>`. In `MODE=dev` without `DEVICE_TOKEN_SECRET`, the Worker uses `SESSION_SECRET + ":device-token"`. The same rule applies to `DEVICE_FP_SECRET` with `":device-fp"`.

## 6. Device connection: `GET /ws/device` (bearer)

Header `Authorization: Bearer <access>`. A token in the query string is ignored. Invalid, expired or revoked → the upgrade is answered with an accepted socket closed 4401 (as today). Valid → the user's UserHub accepts it with the device id as its tag, closing older sockets for that device with 4000.

Messages on this socket are the ones `/ws/connector` used: `hello`, `ready`, `ping`, `start`, `rpc`, `rpc-result`, `revoked`.

The CLI gets a fresh access token (steps 4–5) before every connect.

## CLI files (`CLEARSPEC_HOME`, default `~/.clearspec`)

- `device.json`: `{ "server": "<origin>", "uid": "123", "deviceId": "…", "login": "raamt", "name": "<hostname>", "alg": "ed25519", "keyStore": "file" }`
- `device.key`: the private key as PKCS#8 PEM, mode 0600.
- Both are deleted by `clearspec logout`.

## Removed in ticket 02

`POST /api/connectors/claim`, `POST /api/connectors/pair`, `GET /ws/connector`, the `connectors` table and its secret hash, `clearspec connect`, `clearspec service`, `connector.json`.

Kept until later tickets: the run start message's `runToken` and the runner's `?token=` (ticket 04), the `/api/connectors/:id/<action>` browser routes and `connectorId` field names (UI-facing names, renamed later), the `connect.lock` single-instance check (ticket 09).
