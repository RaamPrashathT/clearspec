# Rush runs over an assembled Workspace Repo, not a merged monorepo

Each App stays in its own GitHub repo, but Rush only works when every project sits in one repo. A platform-owned Workspace Repo holds `rush.json` and a Pinned Ref for each App. At build time, CI clones the App repos into it, then runs `rush install` / `rush build` with the build cache. We chose this so teams don't have to change how they work, and still get Rush's ordered, cached builds.

## Considered Options

- **Merge into one Rush monorepo**: simplest for Rush, but it changes every team's repo, history and permissions.
- **Rush inside each repo**: each repo becomes a Rush workspace with one project, so the shared cache and build ordering give nothing.
- **Nx**: better React tooling, but the developer chose Rush.
