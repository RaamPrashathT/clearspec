---
name: plan-phases
description: "Grills the developer to split work into a phases × modules table (phases as rows, product modules as columns), then writes a master spec with the table at its top and one spec per cell. Works on any skill's interview or spec. Use when work is too big for one spec or one agent session, or the user wants phases, modules or a build order."
argument-hint: "[feature slug or spec path]"
---

# plan-phases

Turn agreed context into a **table** plus **specs**: one master spec for what is shared, one cell spec per filled cell. You never decide the split: the developer does, through a grilling. You never edit what other skills wrote (interview notes, glossary, ADRs).

- **Phase** = a row: a stage in time. Phase N+1 builds on what phase N delivers.
- **Module** = a column: a lasting part of the product (e.g. Pipeline, Backend, Console UI) that may have work in several phases.
- **Cell** = what one module delivers in one phase. Empty cells are normal.

## 1. Find the source

Use, in order: the slug or path in `$ARGUMENTS`; the context this session just produced (ClearSpec passes it); else the most recently edited `.scratch/*/spec.md`, `.scratch/*/interview.md`, `docs/specs/**`, `**/SPEC.md`, `**/spec.md` or `**/requirements*.md` (skip `node_modules`, `.git`, `.claude`, `.agents`) that has no plan block yet. Still unsure: ask once, naming each candidate by its first heading, folder, last-edit date and whether it already has a plan. Never by file name alone.

The **master spec** file is `.scratch/<slug>/spec.md` (ClearSpec runs), else the source spec itself. Cell specs go in `cells/` next to it. If there is no spec or interview at all, say so in one line and stop.

## 2. Grill for the split

Read skill `grill-me` (installed next to this one, or `../vendor/mattpocock/grill-me/SKILL.md` from this file) and follow it with the source as context and this topic: **the phases, the modules, and what each cell holds.** Wherever it says "Call the Skill tool with X", read skill X instead. These rules win over it:

- Questions go through `ask_user` if you have it: one call per round, every question with `recommended` (drawn from the source) and `options` only for closed choices; then end your turn. Without it, ask in chat, one round at a time.
- Order: phases (how many, what each delivers, order) → modules (which lasting parts) → each cell's content (which stories, requirements or decisions land there) → what each cell waits for. If the source already names phases or modules, confirm them; never re-derive them silently.
- Never assume. Every story, requirement and acceptance id in the source must land in exactly one cell: ask about each one left over. `Blocked by` must have no cycles.
- Last question: header `Granularity`, "Is this split the right size?", options `Looks right (Recommended)`, `Coarser: fewer, bigger cells`, `Finer: more, smaller cells`.
- After every answered round, rewrite the plan block (step 3) with what is settled so far, nothing guessed. The developer watches the table fill in.

## 3. The plan block

The table lives at the very top of the master spec file, between markers; everything else in that file is the master spec and stays below it. Create the file with just the block if the master is not written yet. Exact format (the app parses it):

```markdown
<!-- plan:start -->
## Plan

Phases: 1 · <name>, 2 · <name>
Modules: <name>, <name>, <name>

| Cell | Phase | Module | Delivers | Spec | Blocked by | Status |
|------|-------|--------|----------|------|------------|--------|
| P1-<module-slug> | 1 · <name> | <module> | <one line> | cells/p1-<module-slug>.md | | todo |
| P2-<module-slug> | 2 · <name> | <module> | <one line> | cells/p2-<module-slug>.md | P1-<module-slug> | todo |
<!-- plan:end -->
```

One row per filled cell. Status is `todo`, `doing` or `done` (`done` if the repo already has that code). Use the glossary's terms in names.

## 4. Write the specs

When the split is accepted:

1. **Master spec** (below the block): what is shared across cells: the problem, users and roles, shared rules and decisions, out of scope. If the source already is the master (a written spec), leave its text as it is.
2. **Cell specs**, one per row, at its `Spec` path: only that cell's stories and acceptance criteria, what it needs from the cells in `Blocked by`, and a first line linking up: `Part of [<master title>](../spec.md), cell <id>.` Never repeat the master.

Write each spec with the spec skill: the one the caller names (ClearSpec's spec slot), else `to-spec` if installed, else the source spec's own shape. The skill writes the content; the path is always the one above, whatever path the skill names. Its publish or tracker steps do not apply.

Before writing a cell whose content has open points (a vague requirement, an unanswered edge), ask a short grilling round about that cell first. Cells with enough detail are written straight away.

## 5. Make it unmissable

Keep this block in `AGENTS.md` at the repo root (create the file if missing; replace the block if present; keep everything else):

```markdown
<!-- plan-phases:start -->
## Active plans

Big work is split into phases (rows) and modules (columns). Before building, read the plan at the top of the master spec; each cell links to its own spec.
Build one cell at a time, only when every cell in its `Blocked by` is `done`.
Set a cell's Status to `doing` when you start it and `done` when it is verified.

- [<title>](<master spec path>): next <first ready cell id>
<!-- plan-phases:end -->
```

List only plans with a cell not `done`. If `CLAUDE.md` exists and does not mention `AGENTS.md`, append the line `@AGENTS.md` to it.

## Report

At most 3 lines: the master spec path, phases × modules and cell count, and the first ready cell.
