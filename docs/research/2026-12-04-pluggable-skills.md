# Research: pluggable skills (interview, spec, add-ons), a slot sidebar, and live skill install

Question: clearspec hard-wires Pocock's `grill-with-docs` (interview) and `to-spec` (spec), and draws mockups with its own kit. How can a developer pick, per run, which skill fills each step, add design skills on top, and search for and install new skills from the web app into their project, without editing vendored skills?

Checked 2026-12-04. Pinned commits: Pocock `fe3b143` (our LOCK.json), Osmani `57d90c8`, taste-skill `952435f`, impeccable `837f3a6`.

## 1. The slots

```
Setup (fixed) → Idea → [INTERVIEW slot] → Ready gate → [SPEC slot] → Mockups (kit) 
                         ↑ add-ons            ↑ add-ons        ↑ add-ons (design)
```

Setup stays fixed: `to-spec` and `to-tickets` need the issue-tracker config whatever else runs. Mockups stay on our OpenUI kit; design skills shape it as add-ons (§5).

## 2. Candidates per slot (primary sources)

### Interview

| Skill | What it does | Ends with | Writes | Source |
|---|---|---|---|---|
| Pocock `grill-with-docs` (= `grilling` + `domain-modeling`) | Grills the **design** as a decision tree; whole frontier per round, each with a recommended answer | Frontier empty; waits for confirmation | `GLOSSARY.md`, `docs/adr/*` | <https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/grilling/SKILL.md>, <https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/engineering/domain-modeling/SKILL.md> |
| Pocock `grill-me` | "Call the Skill tool with grilling": the grilling without glossary/ADRs | same | nothing | <https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/skills/productivity/grill-me/SKILL.md> |
| Osmani `interview-me` (MIT) | Pins down **intent** (who, why now, success, constraint), **one question per message** with a GUESS, HYPOTHESIS + CONFIDENCE shown | "Can I predict the next three answers?" → 6-line restate incl. **Out of scope** → explicit yes → "STOP YOUR TURN IMMEDIATELY" | nothing (offers `docs/intent/[topic].md`) | <https://github.com/addyosmani/agent-skills/blob/57d90c8b288b6d87787e6451f24af6e095ef4488/skills/interview-me/SKILL.md> |
| Spec Kit `/speckit.clarify` | Max 5 questions, "EXACTLY ONE question at a time", `**Recommended:**` option; encodes answers back into an existing spec | 5 questions or no gaps | edits the spec | <https://github.com/github/spec-kit/blob/main/templates/commands/clarify.md> |

Frontmatter: Pocock's `grill-with-docs` / `grill-me` set `disable-model-invocation: true`; `grilling` and `interview-me` don't, so they can fire on "grill me" in the developer's ordinary sessions.

### Spec / requirements generator

| Skill | Output | Fits as a drop-in? | Source |
|---|---|---|---|
| Pocock `to-spec` (today) | Problem, Solution, long numbered user stories, Implementation + Testing Decisions, Out of scope; "publish" to the tracker (local markdown → our `.scratch/<slug>/spec.md`) | Yes (current) | `skills/clearspec/vendor/mattpocock/to-spec/SKILL.md` |
| Osmani `spec-driven-development` (MIT) | `SPEC.md` at the root (objective, commands, structure, style, testing, boundaries), `spec/SPEC-<module>.md`, then `tasks/plan.md`; "STOP YOUR TURN" after the spec | Yes, with path override | <https://github.com/addyosmani/agent-skills/blob/57d90c8b288b6d87787e6451f24af6e095ef4488/skills/spec-driven-development/SKILL.md> |
| Spec Kit `/speckit.specify` (MIT) | `specs/<NNN-name>/spec.md` from `spec-template.md`: prioritised user stories, `FR-001` "System MUST…", `[NEEDS CLARIFICATION]` markers, success criteria | **No**: needs `specify init` (`.specify/` scaffold, `resolve-template.sh`, hooks) <https://github.com/github/spec-kit/blob/main/templates/commands/specify.md> | <https://github.com/github/spec-kit/blob/main/templates/spec-template.md> |
| BMAD PRD (John, `bmad-agent-pm`) | Epic / initiative / program PRD; asks for a brain dump, plays back purpose and stakes first <https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/plan/write-a-prd.md> | **No**: a persona agent inside the BMAD module system (`_bmad/`, `customize.toml`) | <https://github.com/bmad-code-org/BMAD-METHOD> |
| Kiro specs | `requirements.md` ("structured notation", user stories + acceptance criteria), `design.md`, `tasks.md` <https://kiro.dev/docs/specs/> | No: an IDE feature, not a skill. Could be imitated by a small clearspec-owned skill later | same |

Takeaway: only self-contained skills (Pocock, Osmani) drop into a slot. Spec Kit and BMAD are whole frameworks; their commands depend on scaffolding they install.

### Add-ons (design)

| User said | Found | Confidence | Notes |
|---|---|---|---|
| "impeccable" | `pbakaus/impeccable`, skill `impeccable` v4.13.1, **Apache-2.0**, ~122k stars, 457k installs on skills.sh <https://github.com/pbakaus/impeccable> | Certain | Sub-commands include `quieter`, `distill`, `polish`, `critique`, `audit`. There is no "calm" command: "calm" most likely means `quieter`, or the skill's **Operate** mode ("Scanability, consistency… outrank expression") for app UI. Setup runs `scripts/impeccable context`, a launcher for a binary "downloaded once on first run" <https://github.com/pbakaus/impeccable/blob/837f3a633eb52df8d0443b8b2cc67e06e8792a4d/.claude/skills/impeccable/SKILL.md> |
| "tasity" | `Leonxlnx/taste-skill`, skill `design-taste-frontend` ("tasteskill 2.5.1, the anti-slop frontend skill"), MIT, ~125k stars, 859k installs <https://github.com/Leonxlnx/taste-skill> | ~80% | Alternatives on skills.sh: `uizze.sh` `ui-taste` (1.17M installs, not a GitHub source), `google-labs-code/stitch-skills` `taste-design`, `emilkowalski/skills` `learn-taste` <https://skills.sh/api/search?q=taste>. Ask the user. taste-skill targets **marketing websites**, needs Node 22+ and Chrome, ships 12 scripts and a frontmatter **`Stop` hook** that runs `node gate.mjs` <https://github.com/Leonxlnx/taste-skill/blob/952435f63acece7d2fcb4b4d3c1786c1c43603e0/skills/taste-skill/SKILL.md> |

Both produce real HTML/CSS/React and verify in a browser. Our mockups are `.oui` files in a fixed kit. So a design add-on can only steer **choices** (density, hierarchy, copy tone, states, what to leave out), not rendering. See §6.

## 3. What standards say about composing skills

- Agent Skills spec fields: `name`, `description`, `license`, `compatibility`, `metadata` (string→string), `allowed-tools`. **No type, dependency, input or output fields** <https://agentskills.io/specification>.
- Claude Code adds `disable-model-invocation`, `argument-hint`, `context: fork`, **`hooks` (skill-scoped)** etc.; documents no skill-to-skill dependencies <https://code.claude.com/docs/en/skills>.
- Subagent `skills:` preloads full skill content but can't preload `disable-model-invocation` skills <https://code.claude.com/docs/en/sub-agents>.
- Plugins have `dependencies` and `userConfig` with `options` pickers <https://code.claude.com/docs/en/plugins-reference>. Pocock and Osmani both ship plugins, but plugins don't help `.agents/skills/` users (Codex, Cursor).
- Swappable phases elsewhere live in an adapter layer, never in the skill: Spec Kit presets resolve each command/template through project override → presets → extensions → core <https://github.com/github/spec-kit/blob/main/docs/presets/overview.md>; BMAD puts a "DO NOT EDIT" `customize.toml` beside each skill with team overrides in `_bmad/custom/` <https://github.com/bmad-code-org/BMAD-METHOD/blob/main/docs/toolsmith/make-a-skill-customizable.md>.

So "which slot does this skill fit" must be answered by clearspec.

## 4. Registries and search APIs

| Index | Search API | What a hit gives | Source |
|---|---|---|---|
| **skills.sh** (Vercel) | `GET https://skills.sh/api/search?q=<q>[&owner=<gh-owner>]`, public, no key (Algolia-backed per the response) | `id`, `source` (`owner/repo`), `skillId`, `name`, `installs` | <https://github.com/vercel-labs/skills/blob/main/src/sources/search.ts>; live: <https://skills.sh/api/search?q=interview> |
| skills.sh audits | `https://skills.sh/api/v1/skills/audit` (detail); providers **Gen Agent Trust Hub, Socket, Snyk**; risk `safe…critical`, medium+ = flagged | <https://github.com/vercel-labs/skills/blob/main/src/security/audit.ts> |
| `npx skills find <q>` | Same endpoint; ranks exact matches, then installs | <https://github.com/vercel-labs/skills/blob/main/docs/commands.md> |
| `skills` npm library | `searchSkills`, `resolveSource` (list skills + `commit` without installing), `installSkills({ mode:'copy', lockfile, telemetry:false, symlinks:'reject' })`; **Node ≥ 22.20** | <https://github.com/vercel-labs/skills/blob/main/docs/api.md> |
| Claude Code official marketplace | A static `marketplace.json` in `anthropics/claude-plugins-official` (~550 plugins, each with `source` git URL); no search API, fetch and filter | <https://github.com/anthropics/claude-plugins-official/blob/main/.claude-plugin/marketplace.json> |
| GitHub code search (`filename:SKILL.md`) | REST code search "requires you to authenticate and limits you to 10 requests per minute" | <https://docs.github.com/en/rest/search/search> |

skills.sh ranks by install telemetry, runs "routine security audits", but "cannot guarantee the quality or security of every skill" and tells users to "review skills before installing" <https://skills.sh/docs>. No verified-publisher badge found. Its index lags renames: `mattpocock/skills/to-prd` (now `to-spec`) and taste-skill's old names still show up, so a hit must be re-resolved against the repo before install.

**Pick skills.sh** as the search backend (public, fast, has installs and audits). Add the Anthropic marketplace JSON later as a "plugins" filter.

### Open search is the main path

The search bar searches **everything skills.sh has indexed**, unfiltered: it is not a list clearspec curates, and a hit is never hidden because clearspec has no manifest for it. Any result can be installed and put in any slot (§7). Checked live on 2026-12-04 with `&limit=50`; each query returned 50 hits across many publishers:

| Query | Top hits (installs) |
|---|---|
| `taste` | `leonxlnx/taste-skill/design-taste-frontend` (859k), `uizze.sh/ui-taste` (1.17M), `leonxlnx/taste-skill/gpt-taste` (400k), `google-labs-code/stitch-skills/taste-design` (24k) |
| `impeccable` | `pbakaus/impeccable/impeccable` (457k), `pbakaus/impeccable/teach-impeccable` (50k), copies in `bergside/awesome-design-skills`, `nexu-io/open-design` |
| `grill` | `mattpocock/skills/grill-me` (1.66M), `grill-with-docs` (1.41M), `grilling` (1.22M), `batch-grill-me` (61k), a zh-CN fork |

**The one gap: skills.sh only knows skills someone has installed.** Its ranking and index come from `npx skills` install telemetry (<https://skills.sh/docs>), so a brand-new skill, a private repo or a fork nobody has installed yet won't appear. The same search box therefore also accepts a **source** directly, the way `npx skills add` does (<https://github.com/vercel-labs/skills/blob/main/docs/commands.md>):

| Typed | Treated as |
|---|---|
| words (`taste`, `grill`) | skills.sh search |
| `owner/repo` or `owner/repo/skill` | that GitHub repo: list its skills, or that skill |
| `https://github.com/owner/repo[/tree/<ref>/<path>]` | same, at that ref and folder |

A direct source goes through the same preview card and gates (§6); it just has no installs count or audit to show, and the card says so.

## 5. Installing: shell out vs our own copy

The web app path is browser → Worker → `clearspec connect` helper on the developer's computer (`cli-app/src/remote.mjs`); connector-scoped calls such as `/api/connectors/:id/pick-folder` already go this way. The helper does the install.

| | `npx skills add <repo> --skill <name> -a claude-code -a universal -y --json` | Own fetch-and-copy in the helper |
|---|---|---|
| Node | Needs ≥ 22.20 (`skills@1.10.0` `engines`); **we support ≥ 20.19** (`cli-app/package.json`) | Works on 20 |
| What gets installed | Latest commit unless `@<sha>`; may differ from what was previewed | Exactly the commit SHA shown in the preview |
| Audits | Built in; `add` defaults to No when flagged; `--bypass-audit` exists (`.changeset/unify-security-audits.md`) | Must call the audit endpoint ourselves |
| Lock | Writes a correct v2 entry, `computedHash`, `commit`; default **symlinks** `.claude/skills` to one copy unless `mode: copy` | Must implement the published hash (test vectors in README) and write `installMode: "copy"` |
| Side effects | Telemetry unless `DISABLE_TELEMETRY=1`; downloads a package at run time | None |

**Recommend our own fetch-and-copy** for GitHub sources (resolve ref → commit SHA via the GitHub API, download `codeload` tarball at that SHA, extract only the skill folder), writing a lock entry that `npx skills check/update` accept. Use the `skills` library only if the helper finds Node ≥ 22.20, as a later swap. Non-GitHub sources (e.g. `uizze.sh` well-known endpoints): show them, but "install with `npx skills add …`" as a copy line, not one-click.

Lock entry for a skill the developer installs from the search bar:

```json
"design-taste-frontend": {
  "source": "Leonxlnx/taste-skill", "sourceType": "github",
  "commit": "952435f63acece7d2fcb4b4d3c1786c1c43603e0",
  "skillPath": "skills/taste-skill/SKILL.md",
  "computedHash": "<sha256 per skills README>", "installMode": "copy"
}
```

**No `installedBy`**: the developer chose it, so it is theirs; clearspec never refreshes or removes it, and `npx skills update` manages it. (Entries are rewritten whole by `addSkillToLocalLock`, so `installedBy` would not survive an update anyway <https://github.com/vercel-labs/skills/blob/main/src/lock/local.ts>.)

### Existing bugs this exposes (unchanged from the first note)

1. `install-skills.mjs` writes `skillPath: skills/<name>/SKILL.md`; upstream is `skills/engineering/<name>/…` or `skills/productivity/<name>/…` <https://github.com/mattpocock/skills/blob/fe3b143d813e0d9f0b22531e4e4c5f239745d643/.claude-plugin/plugin.json>.
2. It writes no `computedHash`, which lock v2 requires (`install --frozen-lockfile` / `check` will flag our entries).

## 6. Security

Anthropic: "Use Skills only from trusted sources"; "Audit thoroughly: review all files bundled in the Skill"; skills that fetch external URLs are risky; "Treat like installing software" <https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview#security-considerations>. In Claude Code, skills have "Full network access" (same page).

Concrete risks seen in the two add-ons the user named:
- **Code that runs**: taste-skill's frontmatter `hooks.Stop` runs `node …/gate.mjs`; impeccable's launcher downloads and runs a binary.
- **Auto-invocation**: skills without `disable-model-invocation` fire whenever their description matches, in every session in that project.
- **Prompt injection**: SKILL.md is instructions the agent obeys; a malicious one can direct tool use.

What clearspec shows before installing (a preview card, computed by the helper at a fixed SHA):

| Field | From |
|---|---|
| Repo, owner, licence, stars, last push | GitHub API |
| Installs | skills.sh search hit |
| Audit result per provider, with review links | skills.sh audit endpoint |
| Commit SHA to be installed | resolved ref |
| `name`, `description`, `allowed-tools`, `disable-model-invocation`, **`hooks`** | parsed frontmatter |
| Full file list with sizes; **flags**: scripts (`*.sh`, `*.mjs`, `*.py`, executables, binaries), hooks, symlinks (refuse), files > 1 MB | tarball listing |
| The SKILL.md itself, rendered | tarball |
| Where it goes | `<project>/.claude/skills/<name>/`, `.agents/skills/<name>/`, `skills-lock.json` |

What clearspec requires: explicit **Install** click on that card (not on a search hit); the install is the previewed SHA; refuse symlinks and paths escaping the folder; a stronger confirm ("This skill runs code on your computer: hooks/scripts listed above") when hooks, scripts or a flagged audit are present; never install during a run without the developer's click; never install on the agent's request.

## 7. How a slot knows which skills fit

The developer decides. **Any installed skill can go in any slot**: whatever they found in search, pasted as a repo, or already had in `.claude/skills/`. clearspec never refuses a skill for lacking a manifest.

| Option | Verdict |
|---|---|
| Let the user put any skill in any slot | **Yes, the default path**, through the generic adapter for that slot (below), labelled "untested" |
| clearspec manifests for known skills | **Optional extra**: a skill with one is labelled "tested" and gets its overrides (e.g. Osmani's GUESS → `recommended`). A manifest never gates what can be picked |
| Heuristics on name/description | Only to **sort** the picker (e.g. interview: "interview, grill, clarify, question"; spec: "spec, PRD, requirements"; add-on: "design, UI, taste"); nothing is hidden |
| Ask the agent | No: costs a run, not deterministic |

### Manifest (one per known skill, in clearspec)

`skills/clearspec/adapters/<skill-name>.md`, plus project-local ones in `docs/agents/clearspec/adapters/` so a developer can teach clearspec a skill without a release:

```markdown
---
skill: interview-me
slot: interview                 # interview | spec | addon
phase: null                     # add-ons only: interview | spec | mockups
label: "Interview me (Addy Osmani)"
summary: "Pins down who, why, success and scope, one question at a time."
source: addyosmani/agent-skills
path: skills/interview-me
tested_commit: 57d90c8b288b6d87787e6451f24af6e095ef4488
run: [interview-me]             # skills read in order; may chain (osmani-then-pocock)
per_round: 1
writes: { glossary: false, adrs: false, notes: ".scratch/<slug>/interview.md" }
---
Overrides (apply on top of the skill):
- HYPOTHESIS / CONFIDENCE as one chat line before each ask_user; GUESS = `recommended`.
- The step-4 restate is the Ready gate question; "Yes" is the explicit yes.
- Skip step 6 (offer paths, stop). Write the intent to .scratch/<slug>/interview.md and return.
```

Known skills no longer need vendoring: the manifest names `source` + `tested_commit` and the same installer fetches them. Vendor only the default set (Pocock), so a run works offline.

### Generic adapter (unknown skill in a slot): the conductor's rule

- **Interview**: read the skill and follow it, except: every question goes through `ask_user` (one call per turn, `recommended` set); do not write code, specs, plans or commits; ignore its own "stop" or "next steps" ending. When it would end, write `.scratch/<slug>/interview.md` (what was settled, what is out of scope) and ask the `Ready` gate.
- **Spec**: read and follow it, except: write the spec to `.scratch/<slug>/spec.md` whatever path the skill names; questions through `ask_user`; stop after the spec (no plan, tasks or implementation).
- **Add-on**: read it before its phase as guidance only; the phase's own rules win (below); do not run its scripts, browsers or hooks unless the manifest says so.

## 8. Add-ons in the flow

| Phase | When read | What it may change | What it may not |
|---|---|---|---|
| interview | With the interview skill, before round 1 | Extra topics to cover (e.g. a security checklist) | Pacing, `ask_user`, the Ready gate |
| spec | Before the spec skill | Sections to add, terminology | The output path |
| mockups | After `guide.md` + `language.md`, before writing `.oui` | Density choice, hierarchy, copy voice, which states to draw, what to cut (impeccable `quieter`/`distill`, taste's "plain copy" rules) | The kit, the `.oui` syntax, the lint: `oui.mjs` must still print 0 errors; kit rules win on conflict |

The conductor states the precedence in one line: "kit guide and lint > add-on guidance > your defaults". Add-on "verify in a browser" steps are replaced by our render-and-lint loop. If the developer wants an add-on to drive real HTML, that is a different mockup engine (the ui-mockups note's "prototype" plug-in), not an add-on.

## 9. The right sidebar

What the screens do now (`web-app/ui/src`):
- `views/setup.tsx` (computer, agent, folder): one centred `max-w-2xl` form; both sides empty on wide screens.
- `views/run.tsx` `DraftView` (idea box, after setup): centred `Empty` + `max-w-3xl` composer. **Right side empty.** The project folder is already known here, so the helper can list its skills.
- `views/run.tsx` `RunView`: single column until `outputs` has a spec, glossary or ADR (`showPreview`), then a two-column grid with `PreviewPane` on the right. **Right side empty for the whole interview** on a fresh project.

Put the slot panel in **DraftView** (choose) and in **RunView** before outputs exist (show, mostly locked). Once the preview pane appears, the panel becomes a collapsed rail / "Skills" tab inside the preview pane.

```
┌ DraftView ─────────────────────────────────────┬─ Skills for this run ───────────┐
│                                                │ INTERVIEW                        │
│        What do you want to spec?               │ ● Grill with docs (Pocock)  ▾    │
│        [examples…]                             │   asks in rounds · glossary+ADRs │
│                                                │ SPEC                             │
│                                                │ ● To spec (Pocock)          ▾    │
│                                                │ ADD-ONS · mockups                │
│                                                │ ● impeccable  quieter       ✕    │
│                                                │ + Add a skill                    │
│ ┌────────────────────────────────────────────┐ │ ──────────────────────────────── │
│ │ Describe your idea…            [Start]     │ │ 🔍 Search all skills, or owner/repo │
│ └────────────────────────────────────────────┘ │  In this project (6)  Online     │
└────────────────────────────────────────────────┴──────────────────────────────────┘

Picker row:  interview-me · addyosmani/agent-skills · 80.6k installs · ✓ tested
             design-taste-frontend · Leonxlnx/taste-skill · 859k · ⚠ hook, 12 scripts · untested
             [Preview] → card from §6 → [Install into project] → [Use for: Interview | Spec | Add-on]
```

Search results are every skills.sh hit, sorted (not filtered) by the slot heuristics; "tested" is a badge, not a filter. Typing `owner/repo` or a GitHub URL skips skills.sh and lists that repo's skills (§4).

Mid-run changes: each slot **locks when its step starts** (interview at the first question, spec at the Ready "Write the spec", mockup add-ons when mockups start). Until then it can change; the helper sends the new choice as a message ("Use skill X for the spec step") and the conductor rereads it. Changing the interviewer after it started makes no sense: the questions already asked shaped the conversation. To redo with another interviewer, start a new run with the same idea.

## 10. Recommended design (changes)

| Where | Change |
|---|---|
| `skills/clearspec/SKILL.md` | Steps 3 and 5 read "the skills in the **interview** / **spec** slot" from the kickoff; add-ons read per §8; generic adapter rules (§7) for skills without a manifest; parse `--interview <skill> --spec <skill> --addon <skill>` from `$ARGUMENTS` for chat-only use |
| `skills/clearspec/adapters/*.md` | New: `grill-with-docs`, `grill-me`, `to-spec` (defaults), `interview-me`, `spec-driven-development`, `impeccable`, `design-taste-frontend` |
| `docs/agents/clearspec.md` (in the user's repo) | Repo defaults: `interview:`, `spec:`, `addons:`; written when the developer ticks "Make default" in the sidebar |
| `vendor/LOCK.json` | Vendor only the default Pocock set; `skills` becomes a map name → upstream folder (fixes `skillPath`) |
| `install-skills.mjs` | Correct `skillPath`; write `computedHash` and `installMode: "copy"`; install the run's slot skills (+ what they call) if missing; keep never-touch-the-developer's rule |
| `cli-app` (new `skills-registry.mjs`) | `search(q)` → skills.sh for words, or list a repo's skills when `q` is `owner/repo[/skill]` or a GitHub URL; `preview(source, skill)` → SHA, frontmatter, files, flags, audit; `install(source, skill, sha)` → copy to both dirs + lock entry without `installedBy` |
| Connector API (via Worker) | `GET /api/connectors/:id/skills?projectDir=` (installed + adapters), `POST …/skills/search`, `…/skills/preview`, `…/skills/install` |
| Contract | `POST /api/sessions` gains `slots: { interview, spec, addons: [{ skill, phase }] }`; kickoff lists them; `skills` event gains `slots`; new `slot` event when a slot locks; `outputs.interview` (`.scratch/<slug>/interview.md`) |
| UI | Sidebar (§9); stepper "Grilling" → "Interview" with the skill label; count questions not calls; Glossary/Decisions tabs show an empty state when the interview skill doesn't write them |

## Open questions and risks

- **"tasity"** is a guess (taste-skill, ~80%). Confirm with the user. Also confirm "calm" = impeccable `quieter`.
- **Design add-ons are built for HTML sites**, not a fixed `.oui` kit; their value may be small. Try impeccable `quieter` on one screen set before building the picker for add-ons.
- **Thin specs**: intent-only interviews (Osmani) leave `to-spec`'s Implementation/Testing Decisions sparse; the chained `osmani-then-pocock` manifest covers it.
- **Overrides vs "CRITICAL" stop rules** in third-party skills: needs live runs to see if the agent obeys the conductor.
- **Chat fallback parser** only reads `❓`/`➡️`; Osmani writes `Q:`/`GUESS:`, Spec Kit `**Recommended:**`.
- **Hooks fire outside clearspec**: once installed, taste-skill's `Stop` hook runs whenever the skill is active in the developer's sessions. The conductor reads files instead of using the Skill tool, so hooks probably don't fire during clearspec runs (unverified).
- **Index coverage**: skills.sh lists only skills someone has installed; the `owner/repo` / URL input covers the rest. The default page size of `/api/search` and whether it pages past `limit` are unchecked.
- **Index drift**: skills.sh hits can name skills no longer in the repo; preview must re-resolve and say "not found at HEAD".
- **Name clashes** between installed skills (`impeccable` exists in several repos): installer needs a rename path like `npx skills --rename`.
- **Licence**: impeccable is Apache-2.0 (needs NOTICE if we ever vendor it; installing into the user's project is fine).
- **GitHub API limits**: unauthenticated calls from the helper are rate-limited; the helper may need the developer's `gh` token if present.
- **Compatibility promise**: every manifest key is a contract (BMAD's warning). Start with the keys above.

## Could not verify

- Request/response shape of `https://skills.sh/api/v1/skills/audit` (only the URL and response types in `audit.ts`).
- Whether `npx skills update/check` accept our entries once `skillPath` and `computedHash` are fixed (not run).
- Whether Codex/Cursor honour `disable-model-invocation` or skill `hooks`.
- Whether skill-scoped `hooks` fire when a skill's SKILL.md is read rather than invoked through the Skill tool.
- Kiro's exact requirements notation (its specs page says only "structured notation") and storage path.
- What `uizze.sh` is (a well-known-endpoint source on skills.sh); not opened.
