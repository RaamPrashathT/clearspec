# 04: Run connections use the device token

**What to build:** The connection that carries a run's events, and the attachment download, authenticate with the device's access token in a header, not a per-run token in the URL. The Run object accepts a connection only when the token's device is the run's device and its user is the run's owner. The per-run `runToken`, `?token=` query strings and the old run-body route are removed.

Spec: [Run connections](../spec.md#proving-identity-on-connect-signed-challenge-and-short-lived-token), [Worker routes](../spec.md#worker-routes)

**Blocked by:** 02

**Status:** resolved

- [ ] `/ws/runner/:runId` and `/runner/:runId/attachment/:name` require `Authorization: Bearer <device access token>`.
- [ ] A token for another device, or for the same device under another user, is rejected; so is a token in the query string.
- [ ] The run record stores `deviceId` (was `connectorId`); the run start message no longer carries a run token.
- [ ] A run reconnecting after a dropped connection gets a fresh access token first and resumes from the last message the Worker received (today's resend still works).
- [ ] Attachments still arrive and the run still delivers its spec, using the mock ACP agent.
- [ ] Nothing secret appears in any URL the CLI or Worker builds (checked in a test).
