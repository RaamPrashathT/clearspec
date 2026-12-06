# Skills panel: one control, right defaults, plain words

Status: ready-for-agent
Type: task
Findings: F21, F22, F23, F24, F25, F26

## Problem

In `components/app/skills-panel.tsx`:

- **Premature empty state:** `doneFor` starts as `""`, which equals the empty `term`, so "No skills found" shows before any search (~170, ~256).
- **Wrong default:** the phase select defaults to "For mockups" whatever the run's phase is (~415).
- **Too many controls:** adding a skill takes a select styled like a button, a second select and Add (~452–470).
- **Config-dump list:** the list reads like a config dump ("1 · Interview / 2 · Spec / Add-ons None", bold mono names), with no Mockups row and no current step.
- **Jargon:** the help text names skills.sh and owner/repo.
- **Inconsistent disabled style:** the Add button has its own disabled style (`index.css` ~269).

## Change

- **Empty state:** show "No skills found" only when `term.trim().length >= 2 && doneFor === term && !busy`. Before that, show nothing.
- **Add control:** one combobox, "Add a skill…", whose menu groups skills by step (Interview, Spec, Mockups, Extra). It defaults its highlighted group to the run's current phase and adds the skill on select. Remove the second select and the Add button.
- **Skills list:** rows "Interview — grill-with-docs", "Spec — to-spec", "Mockups — …", "Extra — none". Current step marked, names at regular weight.
- **Help text:** "Search the public skills directory, or paste a GitHub link." Put the owner/repo example in the search placeholder.
- **Disabled style:** delete the custom style and use the shared disabled token.

## Acceptance

- **Browser:**
  - Opening the Skills tab shows no "No skills found".
  - Typing one letter shows nothing; a 2+ letter search with no hits shows the message.
  - During the interview, the combobox opens on the Interview group, and selecting a skill adds it to Interview in one action.
  - Checked in both themes.
- **Done line:** passes.
