// Install the clearspec conductor and the Pocock skills it runs into the project, so the run uses the project's copy
// (one copy, nothing to go stale) and the repo keeps the skills after the run.
//   .claude/skills/<name>/  and  .agents/skills/<name>/   plus an entry per skill in skills-lock.json (npx skills format)
// Rules: install a skill that is missing; refresh one clearspec installed earlier when the pinned commit changed;
// never touch one the developer installed themselves (no lock entry from clearspec), and report it as kept.
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { hashSkillFolder } from "./skills-registry.mjs";

const DIRS = [".claude/skills", ".agents/skills"];
const MARK = "clearspec"; // lock entries we wrote carry installedBy: "clearspec"

/** Short hash of a skill folder's files (vendor/ excluded), so a changed conductor is refreshed even at the same version. */
function folderHash(dir) {
  const h = createHash("sha256");
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (e.name === "vendor" || e.name === "build" || e.name === "node_modules" || e.name === "README.md") continue;
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else h.update(e.name).update(fs.readFileSync(p));
    }
  };
  walk(dir);
  return h.digest("hex").slice(0, 8);
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch { return null; }
}

/** What to install: [{ name, src, source, commit, skillPath }]. The conductor goes without its vendor/ folder. */
export function bundledSkills(skillDir) {
  const lock = readJson(path.join(skillDir, "vendor", "LOCK.json")) ?? {};
  const pkg = readJson(path.join(skillDir, "..", "package.json")) ?? readJson(path.join(skillDir, "..", "..", "cli-app", "package.json"));
  const out = [{ name: "clearspec", src: skillDir, source: "RaamPrashathT/clearspec", commit: `v${pkg?.version ?? "dev"}+${folderHash(skillDir)}`, skillPath: "skills/clearspec/SKILL.md" }];
  const planDir = path.join(skillDir, "plan-phases"); // nested skill, installed standalone
  if (fs.existsSync(path.join(planDir, "SKILL.md"))) out.push({ name: "plan-phases", src: planDir, source: "RaamPrashathT/clearspec", commit: `v${pkg?.version ?? "dev"}+${folderHash(planDir)}`, skillPath: "skills/clearspec/plan-phases/SKILL.md" });
  for (const [vendor, v] of Object.entries(lock)) {
    const source = String(v.source ?? "").replace(/^github:/, "");
    // skills: { name: "folder/in/the/source/repo" } (older locks: a plain list of names)
    const entries = Array.isArray(v.skills) ? v.skills.map((n) => [n, `skills/${n}`]) : Object.entries(v.skills ?? {});
    for (const [name, folder] of entries) {
      out.push({ name, src: path.join(skillDir, "vendor", vendor, name), source, commit: v.commit, skillPath: `${folder}/SKILL.md` });
    }
  }
  return out.filter((s) => fs.existsSync(path.join(s.src, "SKILL.md")));
}

/**
 * Returns { runDir, installed, refreshed, kept, current } where runDir is the conductor folder the agent should read
 * (the project's copy) and the lists hold skill names (kept: { name, commit }).
 */
export function installSkills(projectDir, skillDir) {
  const lockPath = path.join(projectDir, "skills-lock.json");
  const lock = readJson(lockPath) ?? { version: 2, skills: {} };
  lock.skills ??= {};
  const report = { installed: [], refreshed: [], kept: [], current: [] };

  for (const s of bundledSkills(skillDir)) {
    const entry = lock.skills[s.name];
    const present = DIRS.some((d) => fs.existsSync(path.join(projectDir, d, s.name, "SKILL.md")));
    const ours = entry?.installedBy === MARK;
    if (present && !ours) { report.kept.push({ name: s.name, commit: entry?.commit ?? null }); continue; }
    // An entry from before computedHash and the real skillPath is rewritten once.
    if (present && ours && entry.commit === s.commit && entry.computedHash && entry.skillPath === s.skillPath &&DIRS.every((d) => fs.existsSync(path.join(projectDir, d, s.name, "SKILL.md")))) {
      report.current.push(s.name);
      continue;
    }
    for (const d of DIRS) {
      const dest = path.join(projectDir, d, s.name);
      fs.rmSync(dest, { recursive: true, force: true });
      fs.cpSync(s.src, dest, { recursive: true, filter: (p) => { const parts = p.slice(s.src.length).split(/[\\/]/); return !["vendor", "build", "node_modules"].some((x) => parts.includes(x)) && !p.endsWith("README.md"); } });
    }
    // computedHash: the v2 lock hash of the files written (vercel-labs/skills), so `npx skills check` can verify them.
    lock.skills[s.name] = { source: s.source, sourceType: "github", skillPath: s.skillPath, commit: s.commit, computedHash: hashSkillFolder(path.join(projectDir, DIRS[0], s.name)), installMode: "copy", installedBy: MARK };
    (present ? report.refreshed : report.installed).push(s.name);
  }

  if (report.installed.length || report.refreshed.length) {
    lock.skills = Object.fromEntries(Object.entries(lock.skills).sort(([a], [b]) => a.localeCompare(b)));
    fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
  }
  // Run the project's conductor (ours or the developer's own). Fall back to the bundled one if neither dir has it.
  const runDir = DIRS.map((d) => path.join(projectDir, d, "clearspec")).find((d) => fs.existsSync(path.join(d, "SKILL.md"))) ?? skillDir;
  return { runDir, ...report };
}
