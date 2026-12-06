# Approvals live in the console, not in GitHub Environments

GitHub Actions does the Rush Builds, Image Builds and deploys, but Approval rules, approvers and approval history live in our own UI. A workflow for a protected Environment is only dispatched once its Approval is given. We chose this because Environments, Roles and Approval rules are all configured in the UI (with Roles that can be overridden by hand, not only taken from GitHub teams). Mirroring them into GitHub's Environment protection rules would split one rule set across two systems.

## Consequences

- Anyone who can dispatch the workflow directly in GitHub can skip Approval. The deploy workflows must only accept dispatches from the console's own GitHub App or token.
