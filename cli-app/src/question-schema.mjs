// The ask_user tool's input, shared by the MCP bridge, the Claude in-process tool and the Copilot tool (contract §1).
import { z } from "zod";

const option = z.object({
  label: z.string().describe("1–5 words."),
  description: z.string().optional().describe("What happens if chosen."),
  preview: z.string().optional().describe("Optional ASCII sketch or code shown next to the option."),
});

export const question = z.object({
  question: z.string().describe("One full sentence that makes sense on its own."),
  header: z.string().max(12).optional().describe("Topic chip, at most 12 characters. \"Ready\" is the Write-the-spec gate."),
  recommended: z.string().optional().describe("Your recommended answer. The developer can accept it with one click."),
  multiSelect: z.boolean().optional().describe("Only with options."),
  options: z.array(option).min(2).max(4).optional().describe("Only for a closed choice of 2–4 answers. Leave out for an open question."),
});

export const questionsShape = { questions: z.array(question).min(1).max(12) };

export const ASK_DESCRIPTION = "Ask the developer one round of questions (1–12) in the clearspec app. Give each question your `recommended` answer. Set `options` only for a closed choice of 2–4 answers; leave it out for an open question. An \"Other\" free-text field is added to options automatically.";
