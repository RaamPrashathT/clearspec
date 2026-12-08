# 05: Removing a computer, and regular re-checks

**What to build:** Removing a computer takes effect everywhere at once. **Remove** in the web app, or `clearspec logout` on the computer (a signed revoke request), marks the device revoked and clears its public key. It closes the device connection and every run connection that device holds, and marks its live runs stopped with "Computer removed". On `revoked`, the service deletes its key and state and exits with a code that tells the supervisor not to restart it. Separately, every 6 hours the Worker asks an open device connection for a fresh signature and closes it if the answer is missing or wrong.

Spec: [Revocation](../spec.md#revocation), [Re-check on open connections](../spec.md#proving-identity-on-connect-signed-challenge-and-short-lived-token)

**Blocked by:** 02, 04

**Status:** resolved

- [ ] `POST /api/devices/:id/remove` (cookie, CSRF) and `POST /api/device/revoke` (signature) both revoke.
- [ ] After revoke: the device socket gets `{ t: "revoked" }` and closes 4401; every runner socket for its live runs closes 4401; those runs become `stopped` with "Computer removed".
- [ ] An access token issued before the revoke is refused on its next use; new challenges for the device fail.
- [ ] The device row, its id and its fingerprint hash stay, with `revoked_at` set; its environments and chats are untouched.
- [ ] On `revoked` the service deletes its key and device file and exits with code 3.
- [ ] `reauth`: the Worker sends a nonce every 6 hours (configurable for tests); no answer within 30 s or a bad signature closes the socket 4401; a good answer keeps it open.
