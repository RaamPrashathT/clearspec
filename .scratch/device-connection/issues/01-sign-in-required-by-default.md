# 01: Sign-in required by default

**What to build:** The Worker can never run with sign-in turned off by accident. `MODE` must be `prod` or `dev`; anything else (including missing) answers every request with a clear configuration error. Production refuses to start without its secrets. Dev mode's shared user and `/auth/dev-login` only work for requests to `localhost` / `127.0.0.1`. Every cookie-authenticated POST under `/api/` must come from the app's own origin. The session cookie records when the user signed in, so later pages can ask for a recent sign-in.

Spec: [Worker sign-in default (P0)](../spec.md#worker-sign-in-default-p0)

**Blocked by:** None (can start immediately)

**Status:** resolved

- [ ] Missing or invalid `MODE` → every route answers 500 "Server misconfigured: MODE must be prod or dev"; the reason is logged.
- [ ] `MODE=prod` with any of `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `SESSION_SECRET`, `DEVICE_TOKEN_SECRET`, `DEVICE_FP_SECRET` missing (or a secret under 32 bytes) → 500 naming the missing values.
- [ ] `MODE=dev` request from a host other than `localhost`/`127.0.0.1` → 403, including `/auth/dev-login`.
- [ ] A cookie-authenticated POST to `/api/*` whose `Origin` is missing or not the app's origin → 403. Same-origin requests from the app still work.
- [ ] New session cookies carry `iat`; a helper says whether a session's sign-in is within a given age.
- [ ] `.dev.vars` sets `MODE=dev`; `wrangler.jsonc` keeps `MODE: "prod"`; the README lists the two new secrets.
- [ ] Tests run against `wrangler dev` and cover each case above.
- [ ] `npm --prefix web-app run typecheck` and `build` pass; `npm run dev` in `web-app` still signs in locally.
