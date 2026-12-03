#!/usr/bin/env node
// Stdio MCP server the app injects into ACP agents. One tool, ask_user, forwards questions to the web UI.
// It returns at once (no long wait, so no MCP tool timeouts); the answers arrive as the agent's next user turn.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { questionsShape, ASK_DESCRIPTION } from "./question-schema.mjs";

const { CLEARSPEC_URL, CLEARSPEC_TOKEN, CLEARSPEC_SESSION } = process.env;

const server = new McpServer({ name: "clearspec", version: "0.1.0" });

server.registerTool(
  "ask_user",
  {
    title: "Ask the developer",
    description: ASK_DESCRIPTION + " After calling this, END YOUR TURN immediately; the answers arrive as the next user message.",
    inputSchema: questionsShape,
  },
  async ({ questions }) => {
    try {
      const res = await fetch(`${CLEARSPEC_URL}/internal/ask`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-clearspec-token": CLEARSPEC_TOKEN },
        body: JSON.stringify({ session: CLEARSPEC_SESSION, questions }),
      });
      if (!res.ok) throw new Error(`app answered ${res.status}`);
    } catch (err) {
      return { isError: true, content: [{ type: "text", text: `Could not reach the clearspec app: ${err.message}` }] };
    }
    return {
      content: [{ type: "text", text: "The questions are now on the developer's screen. End your turn now and write nothing else; their answers will arrive as the next user message." }],
    };
  },
);

await server.connect(new StdioServerTransport());
// The agent that started this bridge is gone when stdin closes: exit instead of lingering.
process.stdin.on("end", () => process.exit(0));
process.stdin.on("close", () => process.exit(0));
