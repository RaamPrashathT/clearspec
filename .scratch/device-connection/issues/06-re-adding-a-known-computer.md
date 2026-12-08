# 06: Re-adding a known computer

**What to build:** Signing in again from a computer this user already had (same key, or same machine and OS user even after `~/.clearspec` was deleted, or a removed device) reuses its device id. Its environments, folders, chats and saved agent capabilities come back without any setup. The Allow page says "Reconnect <name>" instead of adding a new computer. Removed computers are listed separately in the web app and can be deleted for good from there.

Spec: [Device identity and re-adding](../spec.md#device-identity-and-re-adding)

**Blocked by:** 05

**Status:** resolved

- [ ] The CLI computes `fp` from the OS machine id (Windows `MachineGuid`, macOS `IOPlatformUUID`, Linux `/etc/machine-id`) and the OS user name; the raw machine id is never sent.
- [ ] The Worker stores `HMAC(DEVICE_FP_SECRET, uid + fp)`.
- [ ] Approval matches by public key, then by fingerprint hash, within the same user only; a match reuses the id, replaces the key, clears `revoked_at` and updates name and platform.
- [ ] The same machine signed in by a different clearspec user creates a separate device; nothing links the two.
- [ ] Two OS users on one computer get two devices.
- [ ] The Allow page shows "Reconnect <name>" (with "removed <when>" for a removed device) when a match is found.
- [ ] Tests: delete the local state, sign in again → same device id, and an environment's folder for that device is still there.
- [ ] The device picker lists removed computers under "Removed computers" with **Delete permanently**.
