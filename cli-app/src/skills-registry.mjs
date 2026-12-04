// Find, preview and install agent skills from the web, into the developer's project (not clearspec's vendor/),
// so the developer can also use them outside clearspec. Search covers everything skills.sh has indexed; an
// `owner/repo`, `owner/repo/skill` or GitHub URL goes straight to that repo, for skills skills.sh doesn't know.
//   install → <project>/.claude/skills/<name>/ and .agents/skills/<name>/ + a skills-lock.json v2 entry
//   (computedHash as in vercel-labs/skills src/skills/hash.ts, installMode "copy", no installedBy: the skill is theirs)
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const SKILLS_SH = process.env.CLEARSPEC_SKILLS_SH || "https://skills.sh";
const GH_API = "https://api.github.com";
const GH_RAW = "https://raw.githubusercontent.com";
const DIRS = [".claude/skills", ".agents/skills"];
// Real skills ship reference images: taste-skill is ~1,600 files and 35 MB.
const MAX_FILES = 3000;
const MAX_FILE_BYTES = 5 * 1024 * 1024;
const MAX_TOTAL_BYTES = 60 * 1024 * 1024;
const PARALLEL = 16;
const MAX_SKILL_MD = 100 * 1024; // the preview travels over a 1 MiB WebSocket message
const SCRIPT_RE = /\.(sh|bash|zsh|ps1|bat|cmd|mjs|cjs|js|ts|py|rb|pl|exe|dll|so|dylib|bin)$/i;
const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/i;

// ---------------------------------------------------------------------------------------------
// small helpers

/** A token for the GitHub API, if this computer has one (60 requests/hour without, 5000 with). */
let ghToken;
function githubToken() {
  if (ghToken !== undefined) return ghToken;
  ghToken = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  if (!ghToken) {
    try { ghToken = execFileSync("gh", ["auth", "token"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).trim(); }
    catch { ghToken = ""; }
  }
  return ghToken;
}

async function getJson(url, { github = false } = {}) {
  const headers = { accept: github ? "application/vnd.github+json" : "application/json", "user-agent": "clearspec" };
  if (github && githubToken()) headers.authorization = `Bearer ${githubToken()}`;
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) });
  if (res.status === 403 && github && res.headers.get("x-ratelimit-remaining") === "0") {
    throw new Error("GitHub's rate limit for this computer is used up. Sign in with `gh auth login` (or set GITHUB_TOKEN) and try again.");
  }
  if (res.status === 404) throw Object.assign(new Error("Not found on GitHub."), { notFound: true });
  if (!res.ok) throw new Error(`${new URL(url).host} answered HTTP ${res.status}`);
  return res.json();
}

async function getRaw(owner, repo, sha, file) {
  const url = `${GH_RAW}/${owner}/${repo}/${sha}/${file.split("/").map(encodeURIComponent).join("/")}`;
  const res = await fetch(url, { headers: { "user-agent": "clearspec" }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`${file}: download failed (HTTP ${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

/** Top-level frontmatter keys. Values are strings; a key with an indented block under it is `true`. */
export function parseFrontmatter(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text ?? ""));
  if (!m) return {};
  const out = {};
  const lines = m[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const k = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!k) continue;
    let v = k[2].trim();
    if (!v || v === "|" || v === ">" || v === "|-" || v === ">-") {
      const block = [];
      while (i + 1 < lines.length && /^\s+\S/.test(lines[i + 1])) block.push(lines[++i].trim());
      out[k[1]] = v && block.length ? block.join(v.startsWith(">") ? " " : "\n") : block.length ? true : "";
      continue;
    }
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[k[1]] = v;
  }
  return out;
}

/** Same as vercel-labs/skills hashSkillFiles: sorted by path bytes, `path NUL length NUL content`, CRLF → LF in text. */
export function hashSkillFiles(files) {
  const entries = files.map((f) => {
    let content = Buffer.isBuffer(f.content) ? f.content : Buffer.from(f.content, "utf8");
    if (!content.includes(0) && content.includes("\r\n")) content = Buffer.from(content.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
    return { path: Buffer.from(f.path.split("\\").join("/"), "utf8"), content };
  });
  entries.sort((a, b) => Buffer.compare(a.path, b.path));
  const h = createHash("sha256");
  for (const e of entries) h.update(e.path).update("\0").update(String(e.content.length)).update("\0").update(e.content);
  return h.digest("hex");
}

const EXCLUDE_FILES = new Set(["metadata.json"]);
const EXCLUDE_DIRS = new Set([".git", "__pycache__", "__pypackages__"]);
const excludedPath = (rel) => rel.split("/").some((p, i, a) => (i < a.length - 1 ? EXCLUDE_DIRS.has(p) : EXCLUDE_FILES.has(p)));

/** computedHash of a skill folder on disk (regular files only, as we install them). */
export function hashSkillFolder(dir) {
  const files = [];
  const walk = (d, prefix) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const rel = prefix + e.name;
      if (e.isDirectory()) { if (!EXCLUDE_DIRS.has(e.name)) walk(path.join(d, e.name), rel + "/"); }
      else if (e.isFile() && !EXCLUDE_FILES.has(e.name)) files.push({ path: rel, content: fs.readFileSync(path.join(d, e.name)) });
    }
  };
  walk(dir, "");
  return hashSkillFiles(files);
}

// ---------------------------------------------------------------------------------------------
// what the search box means

/**
 * "taste" → { kind: "search", q }; "owner/repo", "owner/repo/skill", "owner/repo@ref" or a github.com URL
 * (optionally /tree/<ref>/<path>) → { kind: "repo", owner, repo, ref, path, skill }.
 */
export function parseQuery(input) {
  const q = String(input ?? "").trim();
  const url = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^/\s]+)(?:\/([^\s?#]*))?)?\/?(?:[?#].*)?$/i.exec(q);
  if (url) {
    let p = (url[4] ?? "").replace(/\/?SKILL\.md$/i, "").replace(/\/$/, "");
    return { kind: "repo", owner: url[1], repo: url[2], ref: url[3] ?? null, path: p || null, skill: null };
  }
  const short = /^([\w.-]+)\/([\w.-]+)(?:\/([\w.-]+))?(?:@([\w./-]+))?$/.exec(q);
  if (short && !q.includes(" ")) return { kind: "repo", owner: short[1], repo: short[2], ref: short[4] ?? null, path: null, skill: short[3] ?? null };
  return { kind: "search", q };
}

// ---------------------------------------------------------------------------------------------
// GitHub repo reading

async function resolveCommit(owner, repo, ref) {
  const info = await getJson(`${GH_API}/repos/${owner}/${repo}`, { github: true });
  const want = ref || info.default_branch;
  const c = await getJson(`${GH_API}/repos/${owner}/${repo}/commits/${encodeURIComponent(want)}`, { github: true });
  return {
    sha: c.sha, ref: want,
    repoInfo: { stars: info.stargazers_count ?? null, license: info.license?.spdx_id && info.license.spdx_id !== "NOASSERTION" ? info.license.spdx_id : info.license?.name ?? null, pushedAt: info.pushed_at ?? null, description: info.description ?? "", archived: Boolean(info.archived) },
  };
}

async function repoTree(owner, repo, sha) {
  const t = await getJson(`${GH_API}/repos/${owner}/${repo}/git/trees/${sha}?recursive=1`, { github: true });
  return t.tree ?? [];
}

/** Every SKILL.md in the tree, with its folder ("" for the repo root). */
const skillFolders = (tree) => tree.filter((e) => e.type === "blob" && /(^|\/)SKILL\.md$/.test(e.path)).map((e) => e.path.replace(/\/?SKILL\.md$/, ""));

/** The repo's skills: [{ name, description, folder }]. Reads each SKILL.md's frontmatter (at most 80). */
async function readSkills(owner, repo, sha, tree) {
  const folders = skillFolders(tree).slice(0, 80);
  return Promise.all(folders.map(async (folder) => {
    const fm = parseFrontmatter((await getRaw(owner, repo, sha, folder ? `${folder}/SKILL.md` : "SKILL.md").catch(() => Buffer.from(""))).toString("utf8"));
    return { name: String(fm.name || path.posix.basename(folder) || repo), description: typeof fm.description === "string" ? fm.description : "", folder };
  }));
}

// Repos often keep copies per agent (.claude/skills, .agent/skills, …). Prefer the main one.
const folderRank = (f) => (f.startsWith("skills/") ? 0 : f === "" ? 1 : f.startsWith(".claude/skills/") ? 2 : f.startsWith(".agents/skills/") ? 3 : f.startsWith(".") ? 5 : 4);

function pickSkill(skills, { skill, path: folder }) {
  if (folder) return skills.find((s) => s.folder === folder) ?? null;
  const ranked = [...skills].sort((a, b) => folderRank(a.folder) - folderRank(b.folder) || a.folder.length - b.folder.length);
  const lower = String(skill ?? "").toLowerCase();
  if (skill) return ranked.find((s) => s.name.toLowerCase() === lower) ?? ranked.find((s) => path.posix.basename(s.folder).toLowerCase() === lower) ?? null;
  return skills.length === 1 ? skills[0] : null;
}

/** One entry per skill name, from its preferred folder. */
const dedupe = (skills) => {
  const best = new Map();
  for (const s of skills) { const b = best.get(s.name); if (!b || folderRank(s.folder) < folderRank(b.folder)) best.set(s.name, s); }
  return [...best.values()];
};

/** Map with at most `n` calls in flight. */
async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } }));
  return out;
}

// ---------------------------------------------------------------------------------------------
// public API (called by server.mjs; the web app reaches it through the connector RPC)

/** Search hits: [{ source, skill, name, installs, description }]. */
export async function searchSkills(input, { limit = 30 } = {}) {
  const q = parseQuery(input);
  if (q.kind === "search") {
    if (q.q.length < 2) return { kind: "search", results: [] };
    const data = await getJson(`${SKILLS_SH}/api/search?q=${encodeURIComponent(q.q)}&limit=${limit}`);
    const results = (data.skills ?? []).map((s) => ({ source: String(s.source ?? ""), skill: String(s.skillId ?? s.name ?? ""), name: String(s.name ?? s.skillId ?? ""), installs: Number(s.installs) || 0 }))
      .filter((s) => s.source && s.skill);
    return { kind: "search", results };
  }
  // A repo: list its skills (the skill named in the query first).
  const { sha, ref } = await resolveCommit(q.owner, q.repo, q.ref);
  const skills = dedupe(await readSkills(q.owner, q.repo, sha, await repoTree(q.owner, q.repo, sha)));
  const source = `${q.owner}/${q.repo}`;
  const wanted = pickSkill(skills, q);
  const list = wanted ? [wanted, ...skills.filter((s) => s !== wanted)] : skills;
  return { kind: "repo", source, ref, results: list.map((s) => ({ source, skill: s.name, name: s.name, description: s.description, folder: s.folder, ref, installs: null })) };
}

/**
 * Everything the developer should see before installing, at a fixed commit:
 * { source, skill, sha, ref, folder, repo: { stars, license, pushedAt }, frontmatter, files: [{ path, size, flags }],
 *   flags: { scripts, hooks, symlinks, binaries, large, autoInvoke }, skillMd, problems: [] }
 */
export async function previewSkill({ source, skill, ref, folder }) {
  const [owner, repo] = String(source ?? "").split("/");
  if (!owner || !repo) throw new Error("Give the skill's source as owner/repo.");
  const { sha, ref: usedRef, repoInfo } = await resolveCommit(owner, repo, ref || null);
  const tree = await repoTree(owner, repo, sha);
  const skills = await readSkills(owner, repo, sha, tree);
  const found = pickSkill(skills, { skill, path: folder });
  if (!found) throw new Error(`No skill named "${skill}" in ${source} at ${usedRef}. It may have been renamed: search for ${source} to list its skills.`);

  const prefix = found.folder ? `${found.folder}/` : "";
  const nested = skillFolders(tree).filter((f) => f !== found.folder && (found.folder === "" || f.startsWith(prefix)));
  const files = [];
  const problems = [];
  for (const e of tree) {
    if (!e.path.startsWith(prefix) || e.type === "tree") continue;
    const rel = e.path.slice(prefix.length);
    if (excludedPath(rel)) continue;
    // A root skill would otherwise swallow the whole repo, other skills included.
    if (nested.some((n) => e.path.startsWith(`${n}/`))) continue;
    const flags = [];
    if (e.mode === "120000") flags.push("symlink");
    if (e.type === "commit") flags.push("submodule");
    if (e.mode === "100755") flags.push("executable");
    if (SCRIPT_RE.test(rel)) flags.push("script");
    if ((e.size ?? 0) > 1024 * 1024) flags.push("large");
    files.push({ path: rel, size: e.size ?? 0, flags });
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  if (files.length > MAX_FILES) problems.push(`It has ${files.length} files; clearspec installs at most ${MAX_FILES}.`);
  if (files.some((f) => f.size > MAX_FILE_BYTES)) problems.push("A file is over 5 MB.");
  if (files.reduce((n, f) => n + f.size, 0) > MAX_TOTAL_BYTES) problems.push("It is over 60 MB in total.");
  if (files.some((f) => f.flags.includes("symlink") || f.flags.includes("submodule"))) problems.push("It contains a symlink or submodule, which clearspec won't install.");
  if (!NAME_RE.test(found.name)) problems.push(`Its name "${found.name}" can't be a folder name.`);

  const md = (await getRaw(owner, repo, sha, `${prefix}SKILL.md`)).toString("utf8");
  const fm = parseFrontmatter(md);
  const has = (k) => fm[k] !== undefined && fm[k] !== "" && fm[k] !== "false";
  return {
    source, skill: found.name, sha, ref: usedRef, folder: found.folder,
    repo: repoInfo,
    frontmatter: {
      name: fm.name ?? found.name, description: typeof fm.description === "string" ? fm.description : "",
      license: typeof fm.license === "string" ? fm.license : null,
      allowedTools: fm["allowed-tools"] ?? null,
      disableModelInvocation: fm["disable-model-invocation"] === "true",
      hooks: has("hooks"),
    },
    files,
    flags: {
      scripts: files.filter((f) => f.flags.includes("script") || f.flags.includes("executable")).map((f) => f.path),
      hooks: has("hooks"),
      autoInvoke: fm["disable-model-invocation"] !== "true",
      symlinks: files.some((f) => f.flags.includes("symlink")),
    },
    skillMd: md.length > MAX_SKILL_MD ? md.slice(0, MAX_SKILL_MD) + "\n\n…(cut off for the preview)" : md,
    problems,
  };
}

/** Installed skills in the project: [{ name, description, dirs, source, commit, installedBy }]. */
export function listInstalledSkills(projectDir) {
  const lock = readLock(projectDir);
  const byName = new Map();
  for (const d of DIRS) {
    let names = [];
    try { names = fs.readdirSync(path.join(projectDir, d), { withFileTypes: true }).filter((e) => e.isDirectory() || e.isSymbolicLink()).map((e) => e.name); } catch {}
    for (const name of names) {
      const file = path.join(projectDir, d, name, "SKILL.md");
      if (!fs.existsSync(file)) continue;
      const cur = byName.get(name);
      if (cur) { cur.dirs.push(d); continue; }
      const fm = parseFrontmatter(fs.readFileSync(file, "utf8"));
      const e = lock.skills[name];
      byName.set(name, {
        name, description: typeof fm.description === "string" ? fm.description : "", dirs: [d],
        source: e?.source ?? null, commit: e?.commit ?? null, installedBy: e?.installedBy ?? null,
        disableModelInvocation: fm["disable-model-invocation"] === "true",
      });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function readLock(projectDir) {
  try {
    const l = JSON.parse(fs.readFileSync(path.join(projectDir, "skills-lock.json"), "utf8"));
    return { version: 2, ...l, skills: l.skills ?? {} };
  } catch { return { version: 2, skills: {} }; }
}

function writeLock(projectDir, lock) {
  lock.skills = Object.fromEntries(Object.entries(lock.skills).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(path.join(projectDir, "skills-lock.json"), JSON.stringify(lock, null, 2) + "\n");
}

/**
 * Install exactly the commit the developer previewed. Refuses symlinks, oversized skills and a name already taken.
 * Returns { name, dirs, commit, computedHash }.
 */
export async function installSkill({ projectDir, source, skill, sha, folder, ref }) {
  if (!/^[0-9a-f]{40}$/.test(String(sha ?? ""))) throw new Error("Preview the skill first: install needs the commit you saw.");
  const p = await previewSkill({ source, skill, ref: sha, folder });
  if (p.sha !== sha) throw new Error("The commit changed since the preview. Preview it again.");
  if (p.problems.length) throw new Error(p.problems.join(" "));
  const name = p.skill;
  for (const d of DIRS) {
    if (fs.existsSync(path.join(projectDir, d, name))) throw new Error(`A skill named "${name}" is already in ${d}. Remove it first if you want this one.`);
  }

  const [owner, repo] = source.split("/");
  const prefix = p.folder ? `${p.folder}/` : "";
  for (const f of p.files) {
    const rel = path.posix.normalize(f.path);
    if (rel !== f.path || rel.startsWith("../") || path.posix.isAbsolute(rel)) throw new Error(`Unsafe path in the skill: ${f.path}`);
  }
  const files = await pool(p.files, PARALLEL, async (f) => ({ path: f.path, content: await getRaw(owner, repo, sha, prefix + f.path) }));
  if (!files.some((f) => f.path === "SKILL.md")) throw new Error("The skill has no SKILL.md.");
  const computedHash = hashSkillFiles(files);

  // Write to a temporary folder first, then move it in, so a failed download leaves nothing half-installed.
  const written = [];
  try {
    for (const d of DIRS) {
      const dest = path.join(projectDir, d, name);
      const tmp = path.join(projectDir, d, `.${name}.installing`);
      fs.rmSync(tmp, { recursive: true, force: true });
      for (const f of files) {
        const out = path.join(tmp, ...f.path.split("/"));
        if (!out.startsWith(tmp + path.sep)) throw new Error(`Unsafe path in the skill: ${f.path}`);
        fs.mkdirSync(path.dirname(out), { recursive: true });
        fs.writeFileSync(out, f.content);
      }
      fs.renameSync(tmp, dest);
      written.push(dest);
    }
  } catch (err) {
    for (const w of written) fs.rmSync(w, { recursive: true, force: true });
    throw err;
  }

  const lock = readLock(projectDir);
  lock.skills[name] = {
    source, sourceType: "github", ...(ref && ref !== sha ? { ref } : {}), commit: sha,
    skillPath: `${prefix}SKILL.md`, ...(skill && skill !== name ? { skillName: skill } : {}),
    computedHash, installMode: "copy",
  };
  writeLock(projectDir, lock);
  return { name, dirs: DIRS.map((d) => `${d}/${name}`), commit: sha, computedHash };
}
