// The codebase map: Graphify (github.com/Graphify-Labs/graphify) turns the project's code into graphify-out/graph.json
// so the agent asks the map (`graphify explain X`, `callers X` …) instead of opening file after file.
// Code only (tree-sitter, no LLM, nothing leaves the machine). Needs Python 3.11+: a `graphify` on PATH is used as is;
// otherwise uv runs the pinned release without installing anything globally. With neither, the run goes on without it.
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { which } from "./agents.mjs";

export const GRAPHIFY_VERSION = "0.9.127";
export const MAP_DIR = "graphify-out";

/** How to run graphify here: { file, pre, shown } (shown = the command the agent types), or null. */
export function graphifyCommand() {
  const own = which("graphify");
  if (own) return { file: own, pre: [], shown: "graphify" };
  const uvx = which("uvx");
  if (uvx) return { file: uvx, pre: ["--from", `graphifyy==${GRAPHIFY_VERSION}`, "graphify"], shown: `uvx --from graphifyy==${GRAPHIFY_VERSION} graphify` };
  return null;
}

// Languages worth mapping, and folders that are never the developer's code.
const CODE = /\.(m?[jt]sx?|cjs|cts|mts|py|go|rs|java|kt|kts|swift|rb|php|cs|c|cc|cpp|cxx|h|hpp|scala|dart|lua|ex|exs|erl|hs|ml|clj|vue|svelte|sql|sh|ps1|tf)$/i;
const SKIP = new Set(["node_modules", ".git", ".scratch", ".claude", ".agents", MAP_DIR, "dist", "build", "out", "target", "coverage", ".next", ".nuxt", ".venv", "venv", "__pycache__", "vendor", ".cache", "docs"]);

/** True when the project holds source code (a new idea in an empty folder has nothing to map). Bounded walk. */
export function hasCode(dir, { maxEntries = 5000, maxDepth = 6 } = {}) {
  let seen = 0;
  const walk = (d, depth) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return false; }
    for (const e of entries) {
      if (++seen > maxEntries) return false;
      if (e.isFile() && CODE.test(e.name)) return true;
      if (e.isDirectory() && depth < maxDepth && !SKIP.has(e.name) && !e.name.startsWith(".") && walk(path.join(d, e.name), depth + 1)) return true;
    }
    return false;
  };
  return walk(dir, 0);
}

/** Path of the map when it exists. */
export function mapFile(projectDir) {
  const f = path.join(projectDir, MAP_DIR, "graph.json");
  return fs.existsSync(f) ? f : null;
}

/**
 * Keep the map out of the developer's commits: add `graphify-out/` to the project's .gitignore when the project is in
 * a git repo and no line already covers it. Returns true when it wrote the line.
 */
export function ignoreMap(projectDir, { inRepo = () => spawnSync("git", ["rev-parse", "--is-inside-work-tree"], { cwd: projectDir, encoding: "utf8", windowsHide: true }).stdout?.trim() === "true" } = {}) {
  const file = path.join(projectDir, ".gitignore");
  let text = "";
  try { text = fs.readFileSync(file, "utf8"); } catch { /* none yet */ }
  const covered = text.split(/\r?\n/).some((l) => /^\/?graphify-out\/?(\*\*?)?\s*$/.test(l.trim()));
  if (covered) return false;
  try { if (!inRepo()) return false; } catch { return false; }
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const sep = text && !text.endsWith("\n") ? eol : "";
  fs.writeFileSync(file, `${text}${sep}${text ? eol : ""}# clearspec: the codebase map (Graphify), rebuilt each run${eol}${MAP_DIR}/${eol}`);
  return true;
}

function nodeCount(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")).nodes?.length ?? 0; } catch { return 0; }
}

/**
 * Build or refresh the map (`graphify update .`: a fresh build when there is none, else only changed files).
 * Resolves { status: "ready" | "skipped" | "failed", reason?, nodes?, ms?, command? }; never rejects.
 */
export function buildMap(projectDir, { timeoutMs = 120_000, command = graphifyCommand(), run = spawn } = {}) {
  if (!hasCode(projectDir)) return Promise.resolve({ status: "skipped", reason: "no-code" });
  if (!command) return Promise.resolve({ status: "skipped", reason: "no-python" });
  const t0 = Date.now();
  return new Promise((resolve) => {
    let out = "", done = false;
    const finish = (r) => { if (!done) { done = true; clearTimeout(timer); resolve({ ms: Date.now() - t0, ...r }); } };
    let child;
    try {
      child = run(command.file, [...command.pre, "update", "."], { cwd: projectDir, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
    } catch (err) { return finish({ status: "failed", reason: err.message }); }
    const timer = setTimeout(() => { try { child.kill(); } catch {} finish({ status: "failed", reason: `took longer than ${Math.round(timeoutMs / 1000)} s` }); }, timeoutMs);
    child.stdout?.on("data", (d) => { out = (out + d).slice(-4000); });
    child.stderr?.on("data", (d) => { out = (out + d).slice(-4000); });
    child.on("error", (err) => finish({ status: "failed", reason: err.message }));
    child.on("close", (code) => {
      const file = mapFile(projectDir);
      if (code === 0 && file) finish({ status: "ready", nodes: nodeCount(file), command: command.shown });
      else finish({ status: "failed", reason: out.trim().split(/\r?\n/).slice(-3).join("\n") || `exit code ${code}` });
    });
  });
}

/**
 * Claude only: a PreToolUse hook that points Claude at the map before it reads source files or searches, until it has
 * used the map recently. A nudge, never a block, and at most `cap` per run.
 */
export function mapNudgeHook({ projectDir, command, cap = 5, freshMs = 10 * 60_000 }) {
  let lastUsed = 0, nudges = 0;
  const inProject = (p) => {
    const rel = path.relative(path.resolve(projectDir), path.resolve(projectDir, String(p)));
    if (rel.startsWith("..") || path.isAbsolute(rel)) return false;
    return !rel.split(/[\\/]/).some((x) => SKIP.has(x));
  };
  return async (input) => {
    if (input?.hook_event_name !== "PreToolUse") return {};
    const tool = input.tool_name, ti = input.tool_input ?? {};
    if (tool === "Bash") {
      if (/\bgraphify\b/.test(String(ti.command ?? ""))) lastUsed = Date.now();
      return {};
    }
    if (!mapFile(projectDir) || nudges >= cap || Date.now() - lastUsed < freshMs) return {};
    const target = tool === "Read" ? ti.file_path : ti.path ?? projectDir;
    if (tool === "Read" && !(CODE.test(String(target ?? "")) && inProject(target))) return {};
    if (tool !== "Read" && !inProject(target)) return {};
    nudges++;
    return {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: `This project has a codebase map (${MAP_DIR}/graph.json). Ask it before reading or searching code: \`${command} explain "<name>"\`, \`${command} def <name>\`, \`${command} callers <name>\`, \`${command} importers <file>\`, \`${command} outline <file>\`, or \`${command} query "<question>" --budget 1500\`. Then read only the lines you need.`,
      },
    };
  };
}
