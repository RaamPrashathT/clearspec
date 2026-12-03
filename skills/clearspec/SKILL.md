---
name: clearspec
description: Turns an idea into a spec by running Matt Pocock's skills in order: one-time repo setup, a relentless grilling interview, then a written spec. Attach files with the idea to ground the questions.
argument-hint: "[idea text | idea file]"
disable-model-invocation: true
---

# clearspec

Turn `$ARGUMENTS` into `.scratch/<slug>/spec.md` by conducting the installed skills. You do not invent method: those skills hold it. This file only says which skill runs when, and how to talk to the developer.

```
1. Setup (once per repo) → 2. Idea → 3. Grill → 4. Ready gate → 5. Spec
```

The skills it runs are installed next to this one (`../<name>/SKILL.md`, e.g. `.claude/skills/grilling/SKILL.md`). If a sibling is missing, use the bundled copy at `vendor/mattpocock/<name>/SKILL.md` (relative to `${CLAUDE_SKILL_DIR}`). Never edit either. Below, **skill X** means that file.

## Reading a skill

Read the skill's `SKILL.md` and follow it. Wherever it says **"Call the Skill tool with X"**, read skill X instead and follow that too. Do not use the Skill tool for them (most cannot be invoked that way).

## Asking the developer

- If you have an `ask_user` tool (from the `clearspec` MCP server or the app), every question goes through it. One call per round: put the whole round in `questions`. For each question set `recommended` to your recommended answer. Set `options` only when the choice is closed (2–4 fixed answers); otherwise leave it out and the developer types or accepts your recommendation. After calling `ask_user`, end your turn and write nothing more; answers arrive as the next message.
- Without `ask_user`, ask in chat using the round format in skill `grilling` (❓ **Qn** … ➡️ recommended).
- An answer marked "not answered" stays on the frontier: ask it again next round. Never assume it.

## 1. Setup (once per repo)

If `docs/agents/issue-tracker.md` exists, skip this step. Otherwise read skill `setup-matt-pocock-skills` and run it, with one change: **the issue tracker is always "Local markdown"**. Do not ask Section A; record local markdown. Ask the rest through `ask_user`. When done, list the files you wrote in one line.

## 2. Idea

The idea is `$ARGUMENTS`. Your feature folder is `.scratch/<slug>/` (the app gives you the slug; otherwise pick a short kebab-case one). Read every file in `.scratch/<slug>/attachments/` before asking anything; files the developer attaches later arrive there too and are named in their message. Read `GLOSSARY.md` and `docs/adr/` if they exist: reuse their terms.

## 3. Grill

Read skill `grill-with-docs` and follow it (it runs `grilling` and `domain-modeling`). Ask every round through `ask_user`. Write `GLOSSARY.md` and ADRs as the skills say, as terms and decisions settle. There is no question limit: the session ends when the frontier is empty.

## 4. Ready gate

When the frontier is empty, call `ask_user` with exactly one question: header `Ready`, question "Shared understanding reached. Write the spec?", options `Write the spec (Recommended)` and `Keep grilling`. On "Keep grilling", or any other answer, take it as input and continue step 3.

## 5. Spec

Read skill `to-spec` and follow it. The issue tracker is local markdown, so "publish" means write `.scratch/<slug>/spec.md`. Its seams check goes through `ask_user`. Then report in at most 5 lines: the spec path, the glossary and ADR files touched, the number of rounds asked, and that `/to-tickets` can split the spec into tickets next.
