# Each Environment either tracks a branch or is promoted from another

Each Environment is set in the Hub Repo to either track a branch of each App (a push there builds and deploys to that Environment only) or be promoted from another Environment (it receives the exact Artifact running there, with no rebuild). This lets teams keep their familiar branch-per-environment flow for lower Environments while UAT and Prod ship byte-for-byte what was tested. To make Promotion possible, Apps read their settings from a Runtime Config (`/config.json` written when the container starts), not from variables baked in at build time. Each of the 10 Apps needs a small change for this.

## Considered Options

- **Branch per environment only.** This is common, but Prod then gets a fresh Build from a branch that may have drifted from what UAT tested.
- **Promotion only.** This is safest, but it would force every team off its current branch flow at once.
- **Rebuild on promotion with the target Environment's variables.** No app changes are needed, but the result is not byte-identical, which defeats the purpose of Promotion.
