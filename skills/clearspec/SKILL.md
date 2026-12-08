---
name: clearspec
description: "Turns an idea into a spec by running Matt Pocock's skills in order: one-time repo setup, a relentless grilling interview, a written spec, then polished UI mockups of its screens. Attach files with the idea to ground the questions."
argument-hint: "[idea text | idea file]"
disable-model-invocation: true
---

# clearspec

Turn `$ARGUMENTS` into `.scratch/<slug>/spec.md` (and UI mockups in `.scratch/<slug>/mockups/`) by conducting the installed skills. You do not invent method: those skills hold it. This file only says which skill runs when, and how to talk to the developer.

```
1. Setup (once per repo) → 2. Idea → 3. Interview → 4. Split → one × one: 5. Ready gate → 6. Spec | else: 7. Plan (table, master spec, cell specs) → 8. Mockups
```

The skills it runs are installed next to this one (`../<name>/SKILL.md`, e.g. `.claude/skills/grilling/SKILL.md`, or `.agents/skills/<name>/SKILL.md`). If one is missing, use the bundled copy at `vendor/mattpocock/<name>/SKILL.md` (`vendor/juliusbrussee/caveman/SKILL.md` for `caveman`; relative to `${CLAUDE_SKILL_DIR}`). Never edit any of them. Below, **skill X** means that file.

## Reading a skill

Read the skill's `SKILL.md` and follow it. Wherever it says **"Call the Skill tool with X"**, read skill X instead and follow that too. Do not use the Skill tool for them (most cannot be invoked that way).

## Slots

The developer chooses which skill runs the interview (step 3) and the spec (step 6), plus optional **add-on** skills. The app lists them in the kickoff under "Skills for this run". Without the app, take them from flags in `$ARGUMENTS` and drop the flags from the idea: `--interview <skill>`, `--spec <skill>`, `--addon <skill>[:interview|spec|mockups]` (add-on phase defaults to `mockups`). Anything not chosen: interview `grill-with-docs`, spec `to-spec`, no add-ons.

The defaults follow steps 3 and 5 as written. Any other skill in a slot is one clearspec may not know; follow it, with these rules on top (they win where the skill disagrees):

- **Interview slot:** every question goes through `ask_user` (see below), one call per turn, each with `recommended`. Write no code, spec, plan or commits. Ignore the skill's own ending ("stop", "next steps", offering paths). When it would end, write `.scratch/<slug>/interview.md` (who it is for, the problem, what was decided, out of scope, open points) and go to step 4. Write `GLOSSARY.md` and ADRs only if the skill itself does.
- **Spec slot:** questions go through `ask_user`. Write the spec to `.scratch/<slug>/spec.md`, whatever path the skill names (if it writes more than one file, put the others next to it). Stop after the spec: no plan, tasks, tickets or code.
- **Add-ons** are guidance. Read each one just before its phase: `interview` before the first question, `spec` before the spec skill, `mockups` after step 8.1. An add-on may add topics to cover, sections to include or design choices (density, hierarchy, copy, which states to draw, what to cut). It may not change how you ask, where outputs go, or how mockups are made. Do not run its scripts, hooks or browser checks.

## Voice

Read skill `caveman` before your first message and write in its voice for the whole run, unless the developer says "stop caveman" or "normal mode". Its exceptions are the ones that matter here, and they win: every question and option (all `ask_user` rounds, the gates included), explanations when the developer is confused or asks to discuss, and every file you write (spec, interview notes, `GLOSSARY.md`, ADRs, mockups) stay in full, normal sentences. Caveman shortens only your chat messages.

## Codebase map

When the kickoff says the codebase map is ready (without the app: `graphify-out/graph.json` exists and `graphify --help` runs), ask the map before you open or search the project's code, and use the command exactly as the kickoff gives it:

- `<cmd> explain "<name>"`: where a function, class or file is and what it connects to.
- `<cmd> def <name>`, `<cmd> callers <name>`, `<cmd> callees <name>`, `<cmd> importers <file>`, `<cmd> outline <file>`.
- `<cmd> path "<A>" "<B>"`: how two things connect.
- `<cmd> query "<question>" --budget 1500`: a broad question. Keep the budget; an unbounded query can return thousands of tokens.

Then read only the lines the map pointed to. Read files directly when the map has no answer, and for non-code files (docs, config, attachments). Never rebuild the map yourself (`update`, `extract`, `cluster-only`): the app refreshes it at the start of each run. Without a map, read the code as usual.

## Asking the developer

- If you have an `ask_user` tool (from the `clearspec` MCP server or the app), every question goes through it. One call per round: put the whole round in `questions`. For each question set `recommended` to your recommended answer. Set `options` only when the choice is closed (2–4 fixed answers); otherwise leave it out and the developer types or accepts your recommendation. After calling `ask_user`, end your turn and write nothing more; answers arrive as the next message.
- Without `ask_user`, ask in chat using the round format in skill `grilling` (❓ **Qn** … ➡️ recommended).
- An answer marked "not answered" stays on the frontier: ask it again next round. Never assume it.

## 1. Setup (once per repo)

If `docs/agents/issue-tracker.md` exists, skip this step. Otherwise read skill `setup-matt-pocock-skills` and run it, with one change: **the issue tracker is always "Local markdown"**. Do not ask Section A; record local markdown. Ask the rest through `ask_user`. When done, list the files you wrote in one line.

## 2. Idea

The idea is `$ARGUMENTS`. Your feature folder is `.scratch/<slug>/` (the app gives you the slug; otherwise pick a short kebab-case one). Read every file in `.scratch/<slug>/attachments/` before asking anything; files the developer attaches later arrive there too and are named in their message. Read `GLOSSARY.md` and `docs/adr/` if they exist: reuse their terms.

## 3. Interview

Read the interview slot's skill (see Slots) and follow it. For the default, `grill-with-docs`: follow it (it runs `grilling` and `domain-modeling`). Ask every round through `ask_user`. Write `GLOSSARY.md` and ADRs as the skills say, as terms and decisions settle. There is no question limit: the session ends when the frontier is empty. Then go to step 4.

## 4. Split

When the interview would end, call `ask_user` with two questions in one round, each with `recommended` from what the interview settled:
- header `Phases`, "Should this be built in one phase or several?", options `One phase` and `Several phases`.
- header `Modules`, "Is this one module or several lasting parts (e.g. pipeline, backend, UI)?", options `One module` and `Several modules`.

Phases and modules are independent: any mix is valid. One phase and one module: go to step 5. Anything else: go to step 7.

## 5. Ready gate

When the frontier is empty, call `ask_user` with exactly one question: header `Ready`, question "Shared understanding reached. Write the spec?", options `Write the spec (Recommended)` and `Keep grilling`. On "Keep grilling", or any other answer, take it as input and continue step 3. With an interview skill that ends by restating what it understood and asking for a yes, make that restatement the gate's question text.

## 6. Spec

Read the spec slot's skill (see Slots) and follow it. For the default, `to-spec`: the issue tracker is local markdown, so "publish" means write `.scratch/<slug>/spec.md`. Its seams check goes through `ask_user`. Do not split the work into phases or a build order in the spec. Then go to step 8.

## 7. Plan

Read `plan-phases/SKILL.md` (relative to `${CLAUDE_SKILL_DIR}`, or the installed `../plan-phases/SKILL.md`) and follow it, with the interview, `GLOSSARY.md` and ADRs as the source and `.scratch/<slug>/spec.md` as the master spec file. Its specs are written with the spec slot's skill (see Slots), with the spec slot's rules. Then go to step 8.

## 8. Mockups

Mockups are always made this way, in OpenUI Lang with the clearspec kit. Never use another skill or tool to make them (`prototype`, `impeccable`, hand-written HTML); a `mockups` add-on only guides your choices (see Slots), and when the kit's guide or lint disagrees with it, the kit wins. When the developer asks for mockups later in the session, come back to this step.

Skip this step if nothing has a user interface (a library, an API, a CLI). Otherwise call `ask_user` with one question: header `Mockups`, question "Draw UI mockups?", options `Draw mockups (Recommended)` and `Skip`; when step 7 ran, the options are instead `Whole product`, `Per cell` and `Skip`. Per cell: ask which cells (offer only cells with a user interface, `multiSelect`), draw only the screens those cells' specs need, and link `serves` to the cell ids as well as the stories. On Skip, go to the report.

1. Read `references/mockup/guide.md` and `references/mockup/language.md` (relative to `${CLAUDE_SKILL_DIR}`; the bundled copy lives at the same paths). Then read any `mockups` add-ons.
2. List the screens the spec (or the chosen cells' specs) needs (one per distinct place a user works, not per story). Write `.scratch/<slug>/mockups/src/app.oui` and one `SCR-<name>.oui` per screen, each with the states the spec implies. Link `serves` to the spec's ids or story numbers. Draw what the grilling settled, not a generic app: every role's screens and nav, every rule as a visible state (a blocked action, an empty balance, a pending approval), and the glossary's terms as labels.
3. Run `node ${CLAUDE_SKILL_DIR}/scripts/mockup/oui.mjs .scratch/<slug>/mockups` and fix every `ERROR` and `lint:` line. Repeat until it prints 0 errors.
4. Do not ask the developer about each screen: they review `.scratch/<slug>/mockups/index.html` (every screen and its states), pick a density per screen on `compare.html` and comment in chat. Apply their comments to the `.oui` files and render again. Then go to the report.

## Report

At most 5 lines: the spec path, the mockups page (if drawn) and screen count, the glossary and ADR files touched, the number of rounds asked, and the master spec with phases × modules and cell count (if planned).
