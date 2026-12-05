# Apps stay in their own repos; Rush runs in a Hub Repo workspace

The 10 React Apps keep living in their own GitHub repositories, and we build them with Rush even though Rush expects a single monorepo. A Hub Repo holds the config, a generated `rush.json` and the build workflows, and a long-lived Rush Workspace checks out each App's repo so that every App is installed and built the same way. Teams keep their repos and history unchanged. We give up Rush's dependency-ordered builds, but the Apps share no code, so that costs nothing.

## Considered Options

- **Move all Apps into one monorepo (Nx or Rush).** This is the standard way to use either tool, but it disrupts 10 teams' repos and workflows for little gain because the Apps are independent.
- **Nx instead of Rush.** The developer chose Rush.
- **A fresh generated workspace per Build.** This was rejected in favour of a long-lived Workspace. That choice depends on where the build runners live and can still change.
