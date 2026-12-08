# 08: Key in the OS's secure storage

**What to build:** The device's private key lives in Windows Credential Manager, the macOS Keychain or the Linux Secret Service, not in a file. On a machine with no secret store (Linux servers, containers) it falls back to a file only the user can read, and `clearspec status` says which one is used. `clearspec logout` and revocation delete the key from wherever it is.

Spec: [Device key storage](../spec.md#device-key-storage)

**Blocked by:** 02

**Status:** resolved

- [ ] New dependency `@napi-rs/keyring`; the package still installs with prebuilt binaries on Windows, macOS and Linux (x64 and arm64), checked by the package check script.
- [ ] `device.json` records `keyStore: "os"` or `"file"`; with `"os"` no secret is on disk.
- [ ] The file fallback is mode 0600 on Linux and macOS and restricted to the user on Windows.
- [ ] `clearspec status` prints where the key is kept.
- [ ] Logout and revoke remove the key from the store and the file.
- [ ] A test with the store unavailable uses the file fallback; a test with a fake store never writes `device.key`.
