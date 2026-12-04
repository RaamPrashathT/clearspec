// Which shell commands may run the skill's own scripts without asking the developer.
import path from "node:path";

// Anything that could chain, redirect, substitute or group in sh, cmd or PowerShell. Rejected even inside quotes:
// asking once too often is cheap.
const SHELL_SYNTAX = /[;&|<>`$()\r\n]/;
// `node <script>`: the script must be the first argument, so node flags such as -e or --require still ask.
const NODE_SCRIPT = /^\s*node\s+(?:"([^"]*)"|'([^']*)'|([^\s"'-][^\s"']*))(?=\s|$)/;

/** True only for a single `node <skillDir>/scripts/….mjs [args]` command. */
export function isSkillScriptCommand(cmd = "", skillDir) {
  const text = String(cmd).replaceAll("\\", "/");
  if (SHELL_SYNTAX.test(text)) return false;
  const m = NODE_SCRIPT.exec(text);
  if (!m) return false;
  const script = m[1] ?? m[2] ?? m[3];
  if (!path.isAbsolute(script) || !script.endsWith(".mjs")) return false;
  const rel = path.relative(path.resolve(skillDir, "scripts"), path.resolve(script));
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}
