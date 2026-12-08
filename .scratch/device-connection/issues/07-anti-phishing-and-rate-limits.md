# 07: Anti-phishing Allow page and rate limits

**What to build:** The Allow page gives the user enough to notice a code that isn't theirs, and the sign-in endpoints can't be hammered. The page shows the computer's name, OS, approximate location (from Cloudflare's request data for the CLI's request) and when the code was made, and requires a sign-in from the last 12 hours, otherwise it sends the user through GitHub sign-in again first. The code-entry page warns: "Only approve a code from your own terminal. If someone sent you this code, click Deny."

Spec: [Rate limits](../spec.md#rate-limits-worker), [Signing in: link and code](../spec.md#signing-in-link-and-code-no-browser)

**Blocked by:** 02

**Status:** resolved

- [ ] The Allow page shows name, platform, city and country of the request that made the code, and its age.
- [ ] A session older than 12 hours is sent through GitHub sign-in and back to the same page before Allow is accepted.
- [ ] The `/link` page carries the warning text.
- [ ] Rate limits: `POST /api/device/code` 10 per IP per hour; 5 failed code entries per user per 15 minutes, then a 15-minute lockout; token polling faster than `interval` gets `slow_down`; 30 challenges per device per hour.
- [ ] The limits live in the renamed `DeviceAuth` Durable Object (was `Pairing`).
- [ ] Codes expire after 10 minutes and can be used once.
- [ ] Tests cover each limit and the lockout.
