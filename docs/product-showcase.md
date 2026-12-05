# ClearSpec product showcase

ClearSpec turns a rough idea into a specification a coding agent can build from. It reads the project context, interviews the developer about decisions that affect the build, and asks for approval before writing the spec. For products with a UI, it can also turn the agreed requirements into browser-previewable screens with alternate states.

> “ClearSpec takes a sentence, works through the unanswered product decisions with you, and leaves a spec and reviewable mockups in your project.”

## What to show

| Moment | What the audience sees | Why it matters |
| --- | --- | --- |
| Start with an idea | Pair a computer, select an agent and project folder, then enter a short brief. | ClearSpec works with an existing agent login and a real project folder. |
| Make a decision | Answer a round of recommended choices and free-text questions. Use **Discuss** on a question whose implications are unclear. | The developer can decide, ask for context, or leave an answer open for another round. |
| Approve the handoff | Choose **Write the spec** at the **Ready** gate. Open the **Spec** tab when it appears. | The result captures agreed behavior, scope, implementation decisions and testing expectations in Markdown. |
| Review visible states | Choose **Draw mockups**, switch between screens and states, and show the **Phone** preview. | The audience can see how a product rule appears in the UI. |
| Show the files | Open the spec and `.oui` sources in the selected folder. | The team can review or edit the outputs alongside the code. |

## Five-minute demo

Prepare a completed run and an empty demo folder. Live interview length depends on the decisions still open. The completed run gives you a way to show the handoff on time.

1. **0:00–0:45 · Start with the brief.** Open ClearSpec and select the paired computer, logged-in agent and demo folder. Enter the brief below. Attach synthetic notes if you want to show how the interview uses source material.
2. **0:45–2:15 · Answer one round live.** Highlight a decision with real consequences, such as whether a rejected week can be edited and resubmitted. Answer in your own words or use the suggested answer. If the question is ambiguous, use **Discuss** to ask what the choice changes.
3. **2:15–3:15 · Show the spec.** If the run reaches **Ready**, choose **Write the spec**. Otherwise, open the completed run and explain that it is the prepared example. Point out the roles, approval rules and tests for the approved-only reporting requirement.
4. **3:15–4:30 · Show the mockups.** Open **Mockups** and select a screen. Open **Preview controls** inside the screen to change its **State**, or switch between **Desktop** and **Phone** in ClearSpec. If present in your prepared run, show the same decision in a pending, approved or rejected state. Use **Compare** to show how the same UI reads at different densities.
5. **4:30–5:00 · End with the handoff.** Open the project folder and show `.scratch/<slug>/spec.md`, the `.oui` sources, and the glossary or decision records created during the interview. Mention that `/to-tickets` is a separate follow-on step for teams that want smaller implementation tickets.

### Example brief

> Rebuild our attendance workflow. Employees enter and submit weekly timesheets, managers review their direct reports, and HR can review all submissions. Reports and Excel exports should include approved weeks only. Help me define rejection, resubmission, and corrections after approval.

The repository includes an [attendance requirements draft](../demos/hrms-attendnace%20report/clearspec/hrms-attendance/REQUIREMENTS.md) that illustrates the problem, roles and approved-only reporting decision. The renderer has independent [attendance report](../skills/clearspec/assets/mockup/examples/src/SCR-attendance-report.oui) and [bulk entry](../skills/clearspec/assets/mockup/examples/src/SCR-bulk-entry.oui) examples. If you use those renderer fixtures on stage, introduce them as kit examples. For a walkthrough that traces one requirement into one screen, keep both artifacts from your prepared run.

### Optional deeper cuts

- **Restore and Edit.** Use a disposable folder to show how to rewind to a previous developer message or revise it and continue from there. Restore can revert local file changes made after the selected checkpoint. The composer’s square button interrupts the current turn and leaves the run open.
- **Pluggable skills.** Open the **Skills** panel and show the interview and spec slots. Preview a third-party skill’s source, commit and files, or choose a phase-specific add-on already installed in the project.
- **Skill-only workflow.** Invoke `/clearspec "…"` in Claude Code to show the same conductor in chat. This path is available to teams that work primarily in the terminal. [Skill entry point](../skills/clearspec/SKILL.md)

## Presenter setup

Use Node 22 to match CI. From the repository root, install the three packages and create the local Worker configuration if needed. These commands use PowerShell.

```powershell
npm --prefix cli-app ci
npm --prefix web-app ci
npm --prefix web-app/ui ci
if (-not (Test-Path web-app/.dev.vars)) {
  Copy-Item web-app/.dev.vars.example web-app/.dev.vars
}
npm --prefix web-app run dev
```

Open the local URL printed by Wrangler. In dev mode, the app supplies a local test identity. Choose **Add a computer** and replace the generated npm launcher with the local helper command below. Set `CLEARSPEC_CLI` in `web-app/.dev.vars` to the absolute path to `cli-app/bin/clearspec.mjs` if you want the local UI to generate that command for you.

```text
node cli-app/bin/clearspec.mjs connect <CODE> --server <LOCAL_URL> --project "<DEMO_FOLDER>"
```

Replace all placeholders, keep the connector terminal open, and check that the web app shows the computer online. Select an agent you have already signed into on that computer. For a hosted rehearsal, use the deployment instructions. The hosted pairing command generated by this checkout requests `clearspec@0.2`, while the local package is `0.3.0`. Use the checked-out helper when demonstrating Restore, Edit or interrupt. [Deployment guide](../web-app/README.md) · [Pairing command source](../web-app/worker/src/index.ts) · [CLI manifest](../cli-app/package.json)

### Token-free fallback

Select **Custom ACP agent** and enter `node "<ABSOLUTE_PATH_TO_REPO>/cli-app/test/mock-acp-agent.mjs"` as its command. Start a run in an empty folder. The fixture emits a tool approval and an interview round, then writes a sample spec, glossary and decision record. Use the renderer fixtures for the separate mockup demonstration. [Mock agent](../cli-app/test/mock-acp-agent.mjs)

From the repository root, render the bundled examples into a temporary folder. Open the generated `index.html` for the screen gallery or `compare.html` for the density comparison.

```powershell
$mockupDemo = Join-Path ([IO.Path]::GetTempPath()) ("clearspec-showcase-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $mockupDemo | Out-Null
Copy-Item skills/clearspec/assets/mockup/examples/src -Destination $mockupDemo -Recurse
node skills/clearspec/scripts/mockup/oui.mjs $mockupDemo
Invoke-Item (Join-Path $mockupDemo "index.html")
```

## Questions from the audience

**Where does the agent run?** On the paired computer, against the selected folder and using the agent’s existing login. The Worker relays the interaction and stores the run history and synchronized files for the browser. The skill can also run directly in Claude Code. [Project reference](project-reference.md)

**What comes out of a run?** A Markdown spec, any glossary and architecture decisions that the interview creates, and optional OpenUI Lang sources and generated HTML previews. The conductor ends at specification and mockup review. Implementation and ticket creation happen after that handoff. [Conductor](../skills/clearspec/SKILL.md)

**Can I use it for a CLI or API?** Yes. The interview and spec workflow apply to those projects. The mockup phase is skipped when the spec has no UI. [Conductor](../skills/clearspec/SKILL.md)

**Can I change how it interviews?** Yes. The defaults are `grill-with-docs` and `to-spec`. Choose different installed skills for those slots, or add a skill to guide a particular phase. UI mockups still use the OpenUI Lang kit. [Skills panel](../web-app/ui/src/components/app/skills-panel.tsx)
