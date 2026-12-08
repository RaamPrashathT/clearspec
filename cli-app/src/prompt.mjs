// The first message every agent gets: run the clearspec skill, and how to talk to the developer through this app.
import path from "node:path";

const fwd = (p) => p.split(path.sep).join("/");

const SHAPE = "`{ questions: [{ question, header?, recommended?, multiSelect?, options?: [{ label, description?, preview? }] }] }`, 1–12 questions per call (one round). Set `recommended` on every question. Set `options` (2–4) only for a closed choice; leave it out for an open question.";

/**
 * channel: "claude" = in-process tool that waits and returns the answers; "tool" = Copilot tool, returns at once;
 * anything else = MCP bridge for ACP agents (returns at once, with the ❓/➡️ chat fallback).
 */
/** The "Skills for this run" lines of the kickoff. */
export function slotLines(slots) {
  if (!slots) return [];
  const addons = slots.addons?.length ? slots.addons.map((a) => `${a.skill} (${a.phase})`).join(", ") : "none";
  return [
    "Skills for this run (the developer chose them; see the clearspec skill's \"Slots\" section):",
    `  - Interview: ${slots.interview}`,
    `  - Spec: ${slots.spec}`,
    `  - Add-ons: ${addons}`,
  ];
}

export function buildKickoff({ skillDir, projectDir, slug, setup, attachments = [], idea, channel, slots = null, seed = "", map = null }) {
  const skill = fwd(skillDir);
  const ask = channel === "claude"
    ? [
        "- Ask every round by calling your `mcp__clearspec__ask_user` tool. Its input is " + SHAPE,
        "- `ask_user` waits for the developer and returns their answers as the tool result. Carry on from them in the same turn.",
      ]
    : channel === "tool"
    ? [
        "- Ask every round by calling your `ask_user` tool. Its input is " + SHAPE,
        "- After calling `ask_user`, end your turn at once and write nothing more. The developer's answers arrive as the next user message.",
      ]
    : [
        "- Ask every round by calling the `ask_user` tool of the `clearspec` MCP server. Its input is " + SHAPE,
        "- After calling `ask_user`, end your turn at once and write nothing more. The developer's answers arrive as the next user message.",
        "- If you do not have the `ask_user` tool, write the round in chat as lines `❓ **Q1** - **Title**: question`, each followed by a line `➡️ your recommended answer`, then end your turn.",
      ];
  const saved = attachments.length ? attachments.map((p) => `  - ${p}`).join("\n") : "  (none yet)";

  return [
    "You are running the clearspec skill inside the clearspec app, a local web UI. The developer reads your messages there, not in a terminal.",
    "",
    `Skill directory (CLAUDE_SKILL_DIR): ${skill}`,
    `Read ${skill}/SKILL.md now and follow it exactly. Replace every \${CLAUDE_SKILL_DIR} with ${skill}. The skills it runs are installed next to that folder (../<name>/SKILL.md); if one is missing there, it is under vendor/<author>/ inside it.`,
    `Project directory: ${fwd(projectDir)}`,
    // Only a new chat gets a name. The app shows it in place of the first line of the idea.
    ...(idea.trim() && !seed.trim() ? [`First, before anything else: name this chat. Write 3 to 6 words saying what is being built (plain text, no quotes, no full stop) to ${fwd(projectDir)}/.scratch/${slug}/title.txt. Do not mention the title to the developer.`] : []),
    `Slug: ${slug}. Write the spec and notes to ${fwd(projectDir)}/.scratch/${slug}/ (spec.md there), GLOSSARY.md at the project root, ADRs in docs/adr/.`,
    `Repo setup: ${setup === "done" ? "done (docs/agents/issue-tracker.md exists), skip step 1" : "needed (docs/agents/issue-tracker.md is missing), run step 1"}.`,
    "Attachments already saved:",
    saved,
    ...slotLines(slots),
    `Codebase map: ${map?.command ? `ready in graphify-out/. Run it as \`${map.command}\` (see the clearspec skill's "Codebase map" section).` : "none for this run."}`,
    "",
    "Talking to the developer in this app:",
    ...ask,
    "- Your normal messages appear as chat with markdown rendered. Keep them short.",    "- The developer can talk to you at any time, and the interview is a conversation, not a form. Ask with ask_user only when you need an answer to move the spec on.",
    "- Free-text replies are often a message, not an answer. If the developer types something that is not a choice and asks, explains, disagrees, or says to talk or stop the questions (for example \"let's discuss first\", \"stop asking\", \"why does this matter?\", \"explain:\"), reply in chat and do not ask anything until they invite questions again (\"ask me\", \"continue\", \"go on\", \"ready\") or you have asked in chat whether they want to keep talking or go back to questions.",
    "- If the idea itself says to discuss first, or to go slowly, start in chat with no questions and wait for them.",
    "- Once they have asked to discuss, keep talking as long as they want. Never follow a discussion with a question on the same topic unless they ask for one.",
    "- Never start a long-running process.",
    "",
    "Stay on task:",
    "- This is a NEW run. There is no earlier work to resume beyond what the project already holds. Do not look for earlier runs, notes or state of this tool.",
    "- The idea below is the whole task. Follow the skill's steps in order; do not invent extra research.",
    "- Use the web only when the idea needs a fact about how established products work. Never browse for other skills, other repositories or interview methodologies.",
    `- Outputs go to .scratch/${slug}/, GLOSSARY.md and docs/adr/ only.`,
    ...(seed.trim() ? [
      "",
      "Conversation so far (another agent started this chat):",
      seed.trim(),
      "",
      "Continue from here. The spec files already written are in the project folder; read them first. If a question was still open, ask it again.",
    ] : []),
    ...(idea.trim() ? ["", "The idea ($ARGUMENTS):", idea.trim()] : []),
  ].join("\n");
}

/** An answer that starts with "explain:" (or the old "Explain with an example" text) asks to stop and discuss. */
export const isExplain = (a) => typeof a === "string" && (/^\s*explain\s*:/i.test(a) || /^Please explain this question first/.test(a));

export function formatAnswers(questions, answers) {
  const lines = ["Answers from the developer:"];
  const discuss = [];
  for (const q of questions) {
    const a = answers?.[q.question];
    const none = a == null || a === "" || (Array.isArray(a) && !a.length);
    let text;
    if (isExplain(a)) {
      const ask = String(a).replace(/^\s*explain\s*:\s*/i, "").trim();
      text = ask && !/^Please explain this question first/.test(a)
        ? `(wants to discuss this before answering: "${ask}")`
        : "(wants this question explained before answering)";
      discuss.push(q.question);
    } else {
      text = none ? (discuss.length ? "(not answered yet: ask it again after the discussion)" : "(not answered: ask it again next round)") : Array.isArray(a) ? a.join(", ") : a;
      // Typed in their own words rather than picked: it may be a message to talk about, not an answer.
      const picked = Array.isArray(a) ? a.every((x) => q.options?.some((o) => o.label === x)) : q.options?.some((o) => o.label === a);
      if (!none && !picked && q.options?.length) text += " (typed in their own words: if this is a message rather than an answer, reply in chat first)";
    }
    lines.push(`- ${q.header ? `[${q.header}] ` : ""}${q.question}\n  → ${text}`);
  }
  lines.push("", discuss.length
    ? "The developer wants to talk before answering. Pause the interview: do not ask any questions or call ask_user now. " +
      "Reply in chat to what they said. If they asked about a question, explain what it decides, the trade-offs, and one short concrete example with real names and numbers. " +
      "Then end your turn and keep the conversation in chat for as long as they want. " +
      "Go back to questions only when they invite it (\"ask me\", \"continue\", \"go on\", \"ready\"), or ask in chat whether they want to keep talking or go back to questions first."
    : "Continue the clearspec skill from here.");
  return lines.join("\n");
}

/** Fallback for agents without MCP: find a ```clearspec-questions block at the end of a message. */
export function extractQuestionBlock(text) {
  const m = /```clearspec-questions\s*\n([\s\S]*?)```/i.exec(text ?? "");
  if (!m) return null;
  try {
    const data = JSON.parse(m[1]);
    const qs = Array.isArray(data) ? data : data.questions;
    return Array.isArray(qs) && qs.length ? qs : null;
  } catch {
    return null;
  }
}

/** Fallback for a round written in chat: `❓ **Q1** - **Title**: body` lines, each followed by `➡️ recommended`. */
export function extractRoundText(text) {
  const out = [];
  const lines = String(text ?? "").split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*(?:[-*]\s*)?❓\s*\*{0,2}Q\d+\*{0,2}\s*[-–:]?\s*(?:\*\*(.+?)\*\*)?\s*:?\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const title = m[1]?.trim();
    let body = m[2].trim(), rec;
    for (let j = i + 1; j < lines.length && !/❓/.test(lines[j]); j++) {
      const r = /^\s*(?:[-*]\s*)?➡️\s*(.*)$/.exec(lines[j]);
      if (r) { rec = r[1].replace(/^\*{0,2}Recommended(?: answer)?\*{0,2}\s*:\s*/i, "").trim(); break; }
      if (lines[j].trim() && !body) body = lines[j].trim();
    }
    if (!body) body = title ?? "";
    if (!body || rec === undefined) continue;
    out.push({ question: body, ...(title ? { header: title.slice(0, 12) } : {}), recommended: rec });
  }
  return out.length ? out : null;
}

/** Questions an agent wrote in chat instead of calling ask_user: a fenced block, else the ❓/➡️ round. */
export const extractQuestions = (text) => extractQuestionBlock(text) ?? extractRoundText(text);

/**
 * Appended (invisibly) to every follow-up message the developer types, so a long run does not drift off the skill.
 * It is only a reminder: if the developer asks for something different, that wins.
 */
export const REMINDER = "[clearspec reminder, not from the developer: you are running the clearspec skill in this app. Keep following the clearspec skill (its SKILL.md and the vendored skills it points to) for this run unless the message above asks for something different. Don't browse for unrelated material or look for earlier runs.]";

export const withReminder = (text) => `${text}\n\n${REMINDER}`;

/**
 * First message for an agent restarted after the developer restored the run to an earlier message: the usual kickoff,
 * the conversation up to that point, then the developer's new message.
 */
export function restoredKickoff(kickoff, transcript, text) {
  return [
    kickoff,
    "",
    "RESTORED RUN: the developer rewound this run to an earlier point, so you are a new agent picking it up there. " +
      "The project's files are back to how they were at that point. Below is the conversation so far, oldest first " +
      "(\"Developer\" is the developer, \"You\" is the agent before you). Carry on from the end of it: don't redo steps it already covers, and don't mention the restart.",
    "<conversation>",
    transcript || "(nothing after the idea yet)",
    "</conversation>",
    "",
    "The developer's next message:",
    withReminder(text),
  ].join("\n");
}
