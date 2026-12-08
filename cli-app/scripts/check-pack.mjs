// Fails `npm pack` / `npm publish` unless the tarball holds what should ship: the helper and the skill.
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";

const out = execSync("npm pack --dry-run --json --ignore-scripts", { encoding: "utf8" });
const [info] = JSON.parse(out);
const files = info.files.map((f) => f.path.replaceAll("\\", "/"));

const banned = [
  [/(^|\/)node_modules\//, "node_modules"],
  [/^test\//, "tests"],
  [/^skill\/evals\//, "skill evals"],
  [/(^|\/)\.env/, "env files"],
];
const problems = files.flatMap((f) => banned.filter(([re]) => re.test(f)).map(([, why]) => `${f}  (${why})`));
const required = ["bin/clearspec.mjs", "src/remote.mjs", "src/server.mjs", "src/device.mjs", "src/keystore.mjs", "src/login.mjs", "src/supervisor.mjs", "src/control.mjs", "src/log.mjs", "src/os-service.mjs", "src/os-service/windows.mjs", "src/os-service/macos.mjs", "src/os-service/linux.mjs", "skill/SKILL.md"];
const missing = required.filter((r) => !files.includes(r));

// The OS key store is a runtime dependency (not dev): the daemon and login need it when a user runs the package.
const pkg = JSON.parse(readFileSync("package.json", "utf8"));
const keyringProblems = [];
if (!pkg.dependencies?.["@napi-rs/keyring"]) keyringProblems.push("@napi-rs/keyring must be in dependencies");
if (pkg.devDependencies?.["@napi-rs/keyring"]) keyringProblems.push("@napi-rs/keyring must not be only in devDependencies");

if (problems.length || missing.length || keyringProblems.length) {
  if (problems.length) console.error("Should not ship:\n  " + problems.join("\n  "));
  if (missing.length) console.error("Missing from the package:\n  " + missing.join("\n  "));
  if (keyringProblems.length) console.error(keyringProblems.join("\n"));
  process.exit(1);
}
console.log(`check-pack: ok, ${files.length} files, ${(info.size / 1024).toFixed(0)} kB packed.`);
