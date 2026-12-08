# 03: Sign in by returning to the CLI (main path)

**What to build:** `clearspec login` without `--no-browser` opens the browser on the Allow page. One click on Allow sends the browser back to the CLI on `127.0.0.1`, and the terminal says "Connected". No code is typed. This follows RFC 8252 with PKCE. While it waits, the CLI also prints the link and code from ticket 02, and it switches to that path on its own when there's no display or opening the browser fails.

Spec: [Signing in: localhost return](../spec.md#signing-in-localhost-return-main-path)

**Blocked by:** 02

**Status:** resolved

- [ ] The CLI listens on `127.0.0.1` on a random port, for one request, for at most 10 minutes.
- [ ] `GET /device/authorize` shows the Allow page; `POST /device/authorize` (CSRF-protected) stores a one-time code bound to the user, PKCE challenge, public key, name, platform and fingerprint for 2 minutes, then redirects only to `http://127.0.0.1:<port>/callback`.
- [ ] `POST /api/device/token` with `grant: "authorization_code"` checks `sha256(verifier)` against the challenge and uses up the code.
- [ ] Rejected: a wrong `state`, a wrong verifier, a reused code, an expired code, a redirect port outside 1024–65535.
- [ ] No display (Linux with `DISPLAY` and `WAYLAND_DISPLAY` empty, or an SSH session) or a browser that fails to open → falls back to link and code.
- [ ] Deny shows "Denied" in the terminal and creates no device.
