# ClearSpec project reference

ClearSpec’s installable skill defines the interview, approval and artifact rules. The CLI connects an agent on the developer’s computer to a browser session. The web app handles setup, questions, approvals, live previews and past-run navigation.

## Repository map

| Area | What it contains |
| --- | --- |
| [`skills/clearspec/`](../skills/clearspec/) | The conductor, pinned Matt Pocock skills, mockup language reference, renderer and worked examples. |
| [`cli-app/`](../cli-app/) | The `clearspec` npm package, local engine, connector, agent adapters and mock-agent tests. |
| [`web-app/ui/`](../web-app/ui/) | React, TypeScript, Vite, Tailwind and shadcn/Base UI components. The app contains setup, draft and active-run views. |
| [`web-app/worker/`](../web-app/worker/) | Cloudflare Worker routes, GitHub OAuth, SQLite-backed Durable Objects, and browser and runner WebSockets. |
| [`web-app/test/`](../web-app/test/) | A scripted integration test from the Worker through the real CLI to a mock ACP agent. |
| [`web-app/.claude/skills/`](../web-app/.claude/skills/) | Skills installed in the web-app project, including a copy of the conductor and pre-rendered mockup examples. |
| [`demos/`](../demos/) | An attendance requirements draft and its example project skills. |
| [`docs/plans/`](plans/) and [`docs/research/`](research/) | Design history for the conductor contract, mockup engine and pluggable skills. Runtime behavior is defined by the current source. |
| [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) | Node 22 CI jobs for the skill, helper and web app. |

`test-apps/` is ignored by Git and contains local experiments in this workspace. The glossary and ADRs inside `web-app/` describe a sample **Release Console** domain with Rush and EKS. They illustrate what domain documentation looks like in a project where ClearSpec has been used. [Ignore rules](../.gitignore) · [Release Console glossary](../web-app/GLOSSARY.md) · [Example ADRs](../web-app/docs/adr/)

## From idea to artifacts

| Step | What happens |
| --- | --- |
| One-time setup | The conductor looks for `docs/agents/issue-tracker.md`. On a fresh project it runs the setup skill with local Markdown as the issue tracker and records where to keep domain docs. |
| Idea and context | The runner assigns a short slug from the idea, installs skills and saves attachments in the selected folder. The conductor reads the attachments, glossary and decisions before asking questions. |
| Interview | The default `grill-with-docs` skill uses `grilling` and `domain-modeling`. The agent asks about decisions still open and records settled terms and architecture choices when relevant. |
| Ready | The developer chooses **Write the spec** or **Keep grilling**. The workflow allows as many rounds as the outstanding decisions require. |
| Spec | The default `to-spec` skill checks the suggested module seams with the developer and writes the problem, solution, user stories, implementation decisions, testing decisions and scope to Markdown. |
| Mockups | For a UI spec the developer can approve a mockup pass. The conductor asks the agent to draw the distinct places each role works and the states the agreed product rules imply. |
| Handoff | The developer can review the files, request revisions and use `/to-tickets` separately to break the spec into smaller implementation tickets. |

[Conductor](../skills/clearspec/SKILL.md) · [Vendored skills and upstream commit](../skills/clearspec/vendor/LOCK.json) · [Default spec skill](../skills/clearspec/vendor/mattpocock/to-spec/SKILL.md)

### Artifacts on disk

| Path in the selected project | Purpose |
| --- | --- |
| `.claude/skills/`, `.agents/skills/`, `skills-lock.json` | Conductor and its supporting skills, plus install provenance and content hashes. The installer refreshes its own copies and preserves existing skills it did not install. |
| `docs/agents/` and agent instruction files | One-time setup output for the local issue tracker and chosen domain-doc layout. |
| `GLOSSARY.md`, `docs/adr/*.md` | Shared project terms and durable decisions when the interview skill records them. |
| `.scratch/<slug>/spec.md` | The main feature specification. |
| `.scratch/<slug>/interview.md` | The decision summary the conductor asks a replacement interview skill to produce. |
| `.scratch/<slug>/attachments/` | Input files from the initial idea or later replies. |
| `.scratch/<slug>/mockups/src/` | Editable `app.oui` and one `SCR-<name>.oui` file per screen. |
| `.scratch/<slug>/mockups/specs/` | Generated intermediate JSON for the app shell and each screen. |
| `.scratch/<slug>/mockups/` | Generated `SCR-*.html` pages, `index.html` overview and `compare.html` density comparison. |

The browser’s document pane has **Spec**, **Mockups** and **Skills** tabs. The glossary and ADRs are written on disk and synced by the runner. The connector also syncs setup Markdown, eligible attachment files, and generated HTML. The `.oui` source and intermediate JSON stay in the project folder. [Installer](../cli-app/src/install-skills.mjs) · [Output scanner](../cli-app/src/session.mjs) · [Sync logic](../cli-app/src/remote.mjs) · [Document pane](../web-app/ui/src/components/app/preview-pane.tsx)

## Web app and connector

```mermaid
flowchart LR
    Browser["React browser UI"] <-->|HTTPS and WebSocket| Worker["Cloudflare Worker"]
    Worker <--> Hub["UserHub Durable Object"]
    Worker <--> Pairing["Pairing Durable Object"]
    Worker <--> Run["Run Durable Object"]
    Connector["clearspec connect"] <-->|Outbound WebSocket| Hub
    Connector <-->|Outbound run WebSocket| Run
    Connector <-->|Authenticated loopback| Engine["Local engine"]
    Engine <-->|SDK or ACP| Agent["Agent on the paired computer"]
    Agent <--> Folder["Selected project folder"]
```

1. The Worker serves the Vite build and handles authentication and API routing. In production, GitHub OAuth establishes the browser identity. In development, the Worker supplies a shared synthetic user.
2. **Pairing** stores single-use codes that expire after 15 minutes. When the helper claims a code, **UserHub** registers the computer, lists its online status, indexes its owner’s runs and relays requests such as agent discovery or folder selection.
3. `clearspec connect` saves a connector credential under `~/.clearspec/connector.json` by default. It starts an HTTP and WebSocket engine on a random `127.0.0.1` port and authenticates local requests with a launch token. The helper opens outbound connections to receive commands and forward per-run events and files.
4. A **Run** Durable Object stores a run’s summary, events and file copies. It sends history to the browser on connect and relays live events and replies. The helper buffers messages for replay after a temporary connection loss while the process stays alive.
5. The agent works in the selected local project with the developer’s existing agent login. Closing the helper disconnects the computer and its runner. Keep the helper terminal open during a live demo.

[Worker routes](../web-app/worker/src/index.ts) · [UserHub and Pairing](../web-app/worker/src/user-hub.ts) · [Run](../web-app/worker/src/run.ts) · [Local engine](../cli-app/src/server.mjs) · [Connector](../cli-app/src/remote.mjs)

### Agent support

| Agent | Integration in this checkout |
| --- | --- |
| Claude Code | Claude Agent SDK with tools exposed to the session. |
| Codex CLI | ACP over stdio through the pinned Codex ACP adapter. |
| GitHub Copilot CLI | Optional Copilot SDK and its bundled runtime, with a CLI-over-ACP fallback. |
| Cursor Agent | ACP through `cursor-agent` or `agent`. |
| Gemini CLI and OpenCode | ACP through their installed CLI commands. |
| Custom ACP agent | Developer-supplied launch command. The bundled mock agent exercises this path. |

The setup view checks local availability and shows sign-in status where the integration can report it. The draft view probes for models, effort options and plan usage. The run view shows available model switches and usage when the adapter reports them. A budget is enforced against reported cost and depends on the agent supplying that data. [Agent registry](../cli-app/src/agents.mjs) · [Probes](../cli-app/src/agent-info.mjs) · [Adapters](../cli-app/src/adapters/) · [Session usage](../cli-app/src/session.mjs)

### Browser workflow and controls

| Surface | What it does |
| --- | --- |
| Setup | Lists computers and recent runs, pairs or removes a computer, checks agent availability, and selects a project folder. **Browse** opens a native dialog on the paired machine. Typing a path also works. |
| Draft | Captures the idea, initial attachments, agent options and skill slots. Model choices and skill selections are remembered in browser storage. |
| Interview | Renders a round one question at a time, with recommended answers, free text, multi-select where offered, partial rounds and a discussion path. Tool approvals appear in a separate dock. |
| Active run | Streams messages, tool activity and status. The developer can reply, continue or interrupt the current turn. |
| Restore and Edit | Rewinds to before a developer message, or rewinds and sends revised text. The runner creates private Git snapshots in a temporary store, independent of the project’s Git history. It excludes installed skill folders and common dependency or build directories. Without a Git snapshot, the conversation can still rewind. File rewinds can remove files added since the checkpoint. |
| Preview | Displays the spec and mockups alongside the timeline on desktop. Narrow screens switch between interview and documents. The mockup iframe supports screen selection and desktop or phone widths. |

The structured `ask_user` contract supports 1–12 questions per round. The conductor requests a recommended answer for each question and 2–4 options for closed choices. The local bridge exposes `ask_user` over MCP for ACP agents, and the engine can also recover supported question formats from agent text. [Question schema](../cli-app/src/question-schema.mjs) · [MCP bridge](../cli-app/src/mcp-bridge.mjs) · [Prompt helpers](../cli-app/src/prompt.mjs) · [Browser views](../web-app/ui/src/views/) · [Snapshot implementation](../cli-app/src/snapshots.mjs)

### Files and access

- GitHub OAuth uses the access token to fetch the user profile. The browser session uses an HMAC-signed cookie. The Worker stores connector secrets as hashes and checks a distinct runner token for each run. Browser access to run data is scoped to the owner identity. [Authentication](../web-app/worker/src/auth.ts) · [UserHub](../web-app/worker/src/user-hub.ts) · [Run](../web-app/worker/src/run.ts)
- The upload form and handlers allow PNG, JPG/JPEG, PDF, Markdown, TXT and CSV, with up to five files per upload and a 10 MiB per-file validation limit. The Worker stores inbound files for the runner to fetch. The runner saves them to `attachments/` with sanitized file names. [Upload handler](../web-app/worker/src/index.ts) · [Runner sync](../cli-app/src/remote.mjs) · [Local files](../cli-app/src/session.mjs)
- Preview synchronization has a separate 900 KiB per-file cap. Generated pages are served with a content security policy that includes `connect-src 'none'`. The selected project, Git snapshots and provider logins remain on the computer. Run text and synchronized artifact copies are also stored by the Worker, so use synthetic inputs for the public showcase. [Sync logic](../cli-app/src/remote.mjs) · [File route](../web-app/worker/src/index.ts)

## Pluggable skills

The conductor runs `grill-with-docs` for interviews and `to-spec` for specs by default. The user can choose installed replacements before a run, and attach guidance for the interview, spec or mockups phase. In a live run the Skills panel lets the developer add a skill for a phase, which is forwarded to the agent as a message. Skill-only users can pass `--interview <skill>`, `--spec <skill>` and `--addon <skill>[:phase]`.

The registry can list project skills, search the skills.sh index and resolve GitHub repository or skill references. Preview shows the pinned revision, file list, license, `SKILL.md` and indicators for hooks, scripts or automatic invocation. Installing copies the pinned files into the project’s skill folders and records them in the lockfile. Preview checks describe what the installer found in the source. [Conductor](../skills/clearspec/SKILL.md) · [Registry](../cli-app/src/skills-registry.mjs) · [Skills panel](../web-app/ui/src/components/app/skills-panel.tsx)

## Mockup engine

The agent writes OpenUI Lang against ClearSpec’s component kit. Each `Screen` can link to requirement IDs and declare alternate bodies or overlays. The renderer supports controls such as forms, tables, timelines and boards, and planning views such as weekly grids, calendars and heatmaps. The kit controls typography, layout and responsive navigation across screens.

1. `build/lib.mjs` defines the component schema. `build/cli.mjs` compiles the `.oui` source into JSON and checks component names, arguments, and unresolved references.
2. `build/build.mjs` bundles the compiler and generates the language reference. The shipped `scripts/mockup/oui.mjs` is callable with Node from the installed skill.
3. `scripts/wireframe/` renders the JSON into HTML, generates the overview and density comparison, and reports render and layout problems. A screen can portray loading, empty, error, blocked, success or other states specified in the source.
4. Edit the `.oui` source and rerun the compiler to revise a preview. A preview makes a requirement visible at review time. The application still needs implementation, data and enforcement of those rules.

The checked-in examples cover appointment scheduling, attendance reports, bulk entry, deals, orders, planning, trip forms and budgeting. A separate gallery demonstrates component families. [Build source](../skills/clearspec/build/) · [Mockup guide](../skills/clearspec/references/mockup/guide.md) · [Language reference](../skills/clearspec/references/mockup/language.md) · [Examples](../skills/clearspec/assets/mockup/examples/src/) · [Gallery](../skills/clearspec/assets/mockup/gallery/src/)

## Packaging and deployment

- The CLI manifest declares Node `>=20.19` and package version `0.3.0`. During packaging, `prepack` copies the source skill into the npm package and checks that the package includes its required files. The local engine prefers the source skill from the checkout by default. [Manifest](../cli-app/package.json) · [Packaging scripts](../cli-app/scripts/) · [Skill resolution](../cli-app/src/server.mjs)
- The Worker deploys the Vite output and binds the three Durable Objects. Production requires the GitHub OAuth client ID and secret and a session signing secret. Keep `.dev.vars` local and use production mode for hosted sign-in. [Worker configuration](../web-app/wrangler.jsonc) · [Deployment instructions](../web-app/README.md)
- GitHub Actions runs the mockup kit and script syntax checks, CLI smoke test, Worker type-check and UI build. The hosted integration test can be run separately with Wrangler. [CI configuration](../.github/workflows/ci.yml)

## Verification

Checked December 5, 2026, against commit `8d906be` on `questionaire-ui`. Local checks used the installed dependencies and Node 24.11.1 on Windows.

| Check | Result |
| --- | --- |
| Skill scripts and renderer | Passed syntax checks for all 8 runtime scripts. The kit test passed for 74 components, error cases and rendered examples. |
| CLI smoke test | Passed with loopback access. Covers the mock ACP adapter, structured questions and fallback, setup, outputs, attachments, skill installation and Restore checkpoints. |
| Worker type-check | Passed `npm --prefix web-app run typecheck`. |
| Web production build | Passed `npm --prefix web-app run build`. |
| Checked-in Worker E2E | Stops at the pairing regex, which omits the space before the code. The script also expects a legacy `REQUIREMENTS.md` payload and dev-mode auth behavior that differs from the current app. |
| Local Worker integration with current payloads | Passed using a temporary harness against Wrangler and the real `0.3.0` helper. Verified local identity, pairing, agent discovery, WebSocket keepalive, questions, spec/glossary/ADR delivery, attachment round trip, and delivery of the generated mockup overview, comparison and attendance screen. The example bundle rendered eight screens and 18 states with zero errors or warnings. |
| Local browser preview | Opened the mock run from **Your runs**, viewed the rendered spec, selected the attendance mockup, switched to **Phone** and selected the **Loading** state. |
| Hosted rehearsal | Production GitHub sign-in, live provider responses and the published helper’s compatibility remain unverified. |

[CLI smoke test](../cli-app/test/smoke.mjs) · [Checked-in integration test](../web-app/test/e2e.mjs) · [Kit test](../skills/clearspec/build/test.mjs)

### Showcase caveats

- Hosted pairing currently generates `npx -y clearspec@0.2`. The checkout’s helper is `0.3.0`, with Restore, Edit and interrupt implemented in the current code. Use the local helper for the rehearsal and verify the package pairing before a hosted demo. [Pairing route](../web-app/worker/src/index.ts) · [Local engine](../cli-app/src/server.mjs) · [Manifest](../cli-app/package.json)
- The mock ACP agent generates a small deterministic spec, glossary and decision record. The integration check renders bundled mockup fixtures and verifies their delivery separately. Live interviewing and generated UI quality depend on the chosen model, the brief and the decisions made in the run. [Mock ACP agent](../cli-app/test/mock-acp-agent.mjs) · [Showcase runbook](product-showcase.md)
- The planning notes record earlier ideas for the UI and skill adapters. The current draft has slot selection, the active run supports guidance add-ons, and the preview exposes three document tabs. Use the files in `web-app/ui/src/` as the reference for on-stage labels and controls. [Pluggable skills research](research/2026-12-04-pluggable-skills.md) · [Draft and run views](../web-app/ui/src/views/run.tsx)
