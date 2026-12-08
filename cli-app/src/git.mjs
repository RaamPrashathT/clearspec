// The run's git panel: a fixed set of git (and Entire CLI) operations in the run's project folder.
// Every command is a fixed argv (no shell). Browser input only ever becomes one validated argv value, a pathspec
// after `--` with --literal-pathspecs, or a commit message on stdin. Contract: docs/agents/git-panel-contract.md.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const TIMEOUT = 30_000;
const PUSH_TIMEOUT = 120_000;
const OUT_CAP = 256 * 1024; // text returned to the browser
const READ_CAP = 8 * 1024 * 1024; // git output we parse
const MAX_FILES = 1000;
const MAX_REFS = 200;
const MAX_LOG = 50;
const MAX_MESSAGE = 5000;
const MUTATING = new Set(["init", "stage", "unstage", "commit", "checkout", "createBranch", "push", "entireEnable", "entireInstall"]);
export const GIT_OPS = ["status", "init", "stage", "unstage", "commit", "branches", "checkout", "createBranch", "refs", "log", "push", "entireEnable", "entireExplain", "entireInstall"];
// clearspec agent id → `entire enable --agent` name (docs.entire.com/cli-reference/enable).
const ENTIRE_AGENT = { claude: "claude-code", codex: "codex", copilot: "copilot-cli", cursor: "cursor", opencode: "opencode" };

const fail = (code, message) => Object.assign(new Error(message), { code });
const ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const cap = (s, n = OUT_CAP) => (s.length > n ? s.slice(0, n) + "\n… (output cut)" : s);

// Never wait on a prompt: no terminal credential prompt, no Git Credential Manager dialog, no pager, no colour.
const ENV = { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never", GIT_PAGER: "cat", PAGER: "cat", NO_COLOR: "1", LC_ALL: "C" };

/** Run a program. Resolves { code, out, err, truncated }; rejects only when it can't start or times out. */
function exec(bin, args, { cwd, timeout = TIMEOUT, input, cap: outCap = READ_CAP } = {}) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(bin, args, { cwd, env: { ...process.env, ...ENV }, windowsHide: true, stdio: [input == null ? "ignore" : "pipe", "pipe", "pipe"] });
    } catch (e) { return reject(e); }
    let out = "", err = "", truncated = false, timedOut = false;
    child.stdout.on("data", (c) => { if (out.length < outCap) out += c; else truncated = true; });
    child.stderr.on("data", (c) => { if (err.length < OUT_CAP) err += c; });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, timeout);
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) return reject(fail("timeout", `${bin} took longer than ${timeout / 1000} s and was stopped.`));
      resolve({ code, out, err, truncated });
    });
    if (input != null) { child.stdin.on("error", () => {}); child.stdin.end(input); }
  });
}

async function git(cwd, args, opts) {
  try { return await exec("git", args, { cwd, ...opts }); }
  catch (e) { throw e.code === "ENOENT" ? fail("no-git", "git isn't installed on this computer (or isn't on PATH).") : e; }
}

/** git that must succeed: returns stdout, or throws its stderr as a readable error. */
async function gitOk(cwd, args, opts) {
  const r = await git(cwd, args, opts);
  if (r.code !== 0) throw fail("git", cap((r.err || r.out).replace(ANSI, "").trim()) || `git ${args[0]} failed (exit ${r.code}).`);
  return r.out;
}

// One op at a time per folder, so two clicks can't race on .git/index.lock.
const queues = new Map();
function serial(key, job) {
  const prev = queues.get(key) ?? Promise.resolve();
  const run = prev.then(job, job);
  const tail = run.catch(() => {});
  queues.set(key, tail);
  tail.then(() => { if (queues.get(key) === tail) queues.delete(key); });
  return run;
}

/**
 * Run one panel op in projectDir. busy: the run's agent is working (mutating ops are refused).
 * agentId: the run's agent, for `entire enable --agent`. Throws Error with .code (see the contract).
 */
export async function gitOp(projectDir, op, args = {}, { busy = false, agentId = "" } = {}) {
  if (!GIT_OPS.includes(op)) throw fail("invalid", `Unknown git operation: ${String(op).slice(0, 40)}`);
  if (MUTATING.has(op) && busy) throw fail("busy", "The agent is working. Wait until it finishes its turn, or stop it, then try again.");
  if (op === "entireInstall" && args != null && (typeof args !== "object" || Object.keys(args).length)) throw fail("invalid", "entireInstall takes no arguments.");
  args = args && typeof args === "object" && !Array.isArray(args) ? args : {};
  const dir = path.resolve(projectDir);
  return serial(dir, () => OPS[op](dir, args, { agentId }));
}

/** The repo root for dir, or null unless dir is itself the top of a git work tree: a project folder inside some other
 * repo (e.g. a test app inside the clearspec checkout) must not show or commit to that outer repo. */
async function repoRoot(dir) {
  const r = await git(dir, ["rev-parse", "--show-toplevel"]);
  if (r.code !== 0) return null;
  const root = path.resolve(r.out.trim());
  const same = (a, b) => { try { a = fs.realpathSync(a); b = fs.realpathSync(b); } catch {} return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b; };
  return same(root, dir) ? root : null;
}
async function needRepo(dir) {
  const root = await repoRoot(dir);
  if (!root) throw fail("not-repo", "This folder isn't a git repository yet.");
  return root;
}
const hasHead = async (root) => (await git(root, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0;
const currentBranch = async (root) => {
  const r = await git(root, ["symbolic-ref", "-q", "--short", "HEAD"]);
  return r.code === 0 ? r.out.trim() : null;
};

/** `git status --porcelain=v2 -z --branch`: branch headers and files. */
function parseStatus(out) {
  const b = { oid: null, head: null, upstream: null, ahead: null, behind: null };
  const files = [];
  const parts = out.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const line = parts[i];
    if (!line) continue;
    if (line.startsWith("# ")) {
      const [, key, ...rest] = line.split(" ");
      const v = rest.join(" ");
      if (key === "branch.oid") b.oid = v === "(initial)" ? null : v;
      else if (key === "branch.head") b.head = v === "(detached)" ? null : v;
      else if (key === "branch.upstream") b.upstream = v;
      else if (key === "branch.ab") { const m = /^\+(\d+) -(\d+)$/.exec(v); if (m) { b.ahead = +m[1]; b.behind = +m[2]; } }
      continue;
    }
    const kind = line[0];
    if (kind === "?" || kind === "!") {
      if (kind === "?") files.push({ path: line.slice(2), index: "?", worktree: "?", staged: false, unstaged: false, untracked: true, conflicted: false });
      continue;
    }
    const f = line.split(" ");
    const xy = f[1];
    let p, orig;
    if (kind === "1") p = f.slice(8).join(" ");
    else if (kind === "2") { p = f.slice(9).join(" "); orig = parts[++i]; }
    else if (kind === "u") p = f.slice(10).join(" ");
    else continue;
    const conflicted = kind === "u";
    files.push({
      path: p, ...(orig ? { origPath: orig } : {}), index: xy[0], worktree: xy[1],
      staged: !conflicted && xy[0] !== ".", unstaged: conflicted || xy[1] !== ".", untracked: false, conflicted,
    });
  }
  return { branch: b, files };
}

async function readStatus(root) {
  const r = await git(root, ["-c", "core.quotepath=off", "status", "--porcelain=v2", "-z", "--branch"]);
  if (r.code !== 0) throw fail("git", (r.err || "git status failed.").trim());
  return { ...parseStatus(r.out), truncated: r.truncated };
}

// ---------- Entire ----------

// Where Entire's official installers put the binary (read from entire.com/install.sh and install.ps1): both default to
// ~/.local/bin; install.ps1 uses Scoop (~/scoop/shims) when Scoop is present; Homebrew links into its own bin. A fresh
// install may land in a folder this process's PATH doesn't have yet, so these are probed after PATH.
const HOME = os.homedir();
const EXE = process.platform === "win32" ? "entire.exe" : "entire";
const ENTIRE_DIRS = process.platform === "win32"
  ? [path.join(HOME, ".local", "bin"), path.join(process.env.SCOOP || path.join(HOME, "scoop"), "shims")]
  : [path.join(HOME, ".local", "bin"), "/opt/homebrew/bin", "/usr/local/bin", "/home/linuxbrew/.linuxbrew/bin"];
const ENTIRE_CANDIDATES = ["entire", ...ENTIRE_DIRS.map((d) => path.join(d, EXE))];

const onPath = (name) => (process.env.PATH || "").split(path.delimiter).some((d) => {
  if (!d) return false;
  const exts = process.platform === "win32" ? ["", ".exe", ".cmd"] : [""];
  return exts.some((e) => { try { return fs.statSync(path.join(d, name + e)).isFile(); } catch { return false; } });
});

// The installer command for this computer: a fixed argv per platform, from Entire's README. Never built from input.
function installCommand() {
  if (process.platform === "win32") {
    const script = "irm https://entire.com/install.ps1 | iex";
    return { bin: "powershell.exe", args: ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script], text: `powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${script}"` };
  }
  if (onPath("brew")) return { bin: "brew", args: ["install", "--cask", "entireio/tap/entire"], text: "brew install --cask entireio/tap/entire" };
  const script = "curl -fsSL https://entire.com/install.sh | bash";
  return { bin: "bash", args: ["-c", script], text: `bash -c "${script}"` };
}
const INSTALL = installCommand();

/** Entire's hooks quietly skip when `entire` isn't on PATH. A fresh install only reaches the user PATH of programs started
 * later, so put its folder on this process's PATH: agents and git hooks spawned from here inherit it. */
export function addEntireToPath() {
  if (onPath("entire")) return;
  const dir = ENTIRE_DIRS.find((d) => fs.existsSync(path.join(d, EXE)));
  if (dir) process.env.PATH = `${dir}${path.delimiter}${process.env.PATH || ""}`;
}
addEntireToPath();

let entireCache = null; // { at, installed, version, bin }
async function entireBinary({ fresh = false } = {}) {
  if (!fresh && entireCache && Date.now() - entireCache.at < 60_000) return entireCache;
  let installed = false, version = null, bin = "entire";
  for (const cand of ENTIRE_CANDIDATES) {
    if (cand !== "entire" && !fs.existsSync(cand)) continue;
    for (const args of [["--version"], ["version"]]) {
      try {
        const r = await exec(cand, args, { timeout: 8000 });
        installed = true; bin = cand; // it ran; if this spelling isn't supported, try the next
        if (r.code === 0) { version = (r.out || r.err).replace(ANSI, "").trim().split(/\r?\n/)[0]?.slice(0, 120) || null; break; }
      } catch { break; } // not here
    }
    if (installed) break;
  }
  entireCache = { at: Date.now(), installed, version, bin };
  return entireCache;
}

const readJsonFile = (f) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return undefined; } };

/** What we can see of Entire in this repo without running it: its settings files and its git hooks. */
async function entireState(root) {
  const bin = await entireBinary();
  const project = readJsonFile(path.join(root, ".entire", "settings.json"));
  const local = readJsonFile(path.join(root, ".entire", "settings.local.json"));
  const configured = fs.existsSync(path.join(root, ".entire", "settings.json")) || fs.existsSync(path.join(root, ".entire", "settings.local.json"));
  const flag = local?.enabled ?? project?.enabled;
  let hooks = false;
  const hr = await git(root, ["rev-parse", "--git-path", "hooks"]);
  if (hr.code === 0) {
    const hdir = path.resolve(root, hr.out.trim());
    for (const h of ["prepare-commit-msg", "commit-msg", "post-commit", "pre-push"]) {
      try { if (/\bentire\b/i.test(fs.readFileSync(path.join(hdir, h), "utf8"))) { hooks = true; break; } } catch {}
    }
  }
  return { installed: bin.installed, version: bin.version, installCommand: INSTALL.text, configured, hooks, enabled: configured && flag !== false && hooks };
}

async function entireOk(cwd, args, timeout) {
  const bin = await entireBinary();
  if (!bin.installed) throw fail("no-entire", "The Entire CLI isn't installed on this computer. See https://docs.entire.com to install it.");
  let r;
  try { r = await exec(bin.bin, args, { cwd, timeout }); }
  catch (e) { throw e.code === "ENOENT" ? fail("no-entire", "The Entire CLI isn't installed on this computer.") : e; }
  const text = `${r.out}${r.err ? (r.out ? "\n" : "") + r.err : ""}`.replace(ANSI, "").trim();
  return { ok: r.code === 0, text: cap(text) };
}

// ---------- path checks ----------

const realish = (p) => {
  // realpath of the nearest part that exists: a deleted file's folder still says where it is.
  let cur = p, rest = [];
  for (;;) {
    try { return path.join(fs.realpathSync.native(cur), ...rest.reverse()); }
    catch {
      const up = path.dirname(cur);
      if (up === cur) return p;
      rest.push(path.basename(cur));
      cur = up;
    }
  }
};
const inside = (parent, child) => {
  const rel = path.relative(parent, child);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
};

/** Paths from the browser: repo-relative, as status listed them, and inside the run's project folder. */
function checkPaths(raw, root, projectDir, listed) {
  if (!Array.isArray(raw) || raw.length === 0) throw fail("invalid", "Pick at least one file.");
  if (raw.length > MAX_FILES) throw fail("invalid", `At most ${MAX_FILES} files at a time.`);
  const realProject = realish(projectDir);
  const out = [];
  for (const p of raw) {
    if (typeof p !== "string" || !p || p.length > 4096 || p.includes("\0")) throw fail("invalid", "That isn't a file path.");
    if (path.isAbsolute(p) || path.win32.isAbsolute(p) || /^[a-zA-Z]:/.test(p)) throw fail("invalid", `${p}: use the path as the panel lists it, not an absolute path.`);
    if (p.split(/[\\/]+/).includes("..")) throw fail("invalid", `${p}: paths can't leave the project folder.`);
    if (!inside(realProject, realish(path.resolve(root, p)))) throw fail("invalid", `${p} is outside this run's project folder.`);
    if (!listed.has(p)) throw fail("invalid", `${p} has no changes to ${listed.verb}. Refresh the panel.`);
    out.push(p);
  }
  return [...new Set(out)];
}

function checkBranchName(name) {
  if (typeof name !== "string" || !name || name.length > 200 || name.startsWith("-") || name.includes("@{") || /[\0\s]/.test(name)) {
    throw fail("invalid", "That isn't a valid branch name.");
  }
  return name;
}
async function validBranch(root, name) {
  checkBranchName(name);
  const r = await git(root, ["check-ref-format", "--branch", name]);
  if (r.code !== 0 || r.out.trim() !== name) throw fail("invalid", `"${name}" isn't a valid branch name.`);
  return name;
}
const branchExists = async (root, name) => (await git(root, ["show-ref", "--verify", "--quiet", `refs/heads/${name}`])).code === 0;

// ---------- refs and log ----------

const SEP = "%00";
async function forEachRef(root, patterns, count) {
  const fmt = ["%(refname)", "%(refname:short)", "%(objectname:short)", "%(subject)", "%(creatordate:iso-strict)", "%(HEAD)", "%(upstream:short)"].join(SEP);
  const out = await gitOk(root, ["for-each-ref", "--sort=-creatordate", `--count=${count}`, `--format=${fmt}`, ...patterns]);
  return out.split("\n").filter(Boolean).map((l) => {
    const [ref, name, sha, subject, date, head, upstream] = l.split("\0");
    return { ref, name, sha, subject, date: date || null, current: head === "*", upstream: upstream || null };
  });
}

const TRAILER = "%(trailers:key=Entire-Checkpoint,valueonly,separator=%x2C)";
async function readLog(root, n, rev = "HEAD") {
  const fmt = ["%H", "%h", "%s", "%an", "%aI", TRAILER].join("%x00") + "%x1e";
  const out = await gitOk(root, ["log", `-n${n}`, `--format=${fmt}`, rev, "--"]);
  return out.split("\x1e").map((r) => r.replace(/^\n/, "")).filter(Boolean).map((r) => {
    const [sha, shortSha, subject, author, date, cp] = r.split("\0");
    return { sha, shortSha, subject, author, date, checkpoint: cp?.trim() || null };
  });
}

// ---------- ops ----------

const OPS = {
  async status(dir) {
    const root = await repoRoot(dir);
    if (!root) {
      const b = await entireBinary();
      return { isRepo: false, root: null, projectDir: dir, entire: { installed: b.installed, version: b.version, installCommand: INSTALL.text, configured: false, hooks: false, enabled: false } };
    }
    const s = await readStatus(root);
    const files = s.files.slice(0, MAX_FILES);
    return {
      isRepo: true, root, projectDir: dir,
      branch: s.branch.head, detached: s.branch.head === null, head: s.branch.oid, upstream: s.branch.upstream,
      ahead: s.branch.ahead, behind: s.branch.behind,
      files, truncated: s.truncated || s.files.length > MAX_FILES,
      entire: await entireState(root),
    };
  },

  async init(dir) {
    if (await repoRoot(dir)) throw fail("invalid", "This folder is already in a git repository.");
    return { output: cap(await gitOk(dir, ["init"])) };
  },

  async stage(dir, a) {
    const root = await needRepo(dir);
    const { files } = await readStatus(root);
    const listed = new Set(files.filter((f) => f.unstaged || f.untracked || f.conflicted).flatMap((f) => [f.path, f.origPath].filter(Boolean)));
    listed.verb = "stage";
    const paths = checkPaths(a.paths, root, dir, listed);
    await gitOk(root, ["--literal-pathspecs", "add", "-A", "--", ...paths]);
    return { paths };
  },

  async unstage(dir, a) {
    const root = await needRepo(dir);
    const { files } = await readStatus(root);
    const listed = new Set(files.filter((f) => f.staged).flatMap((f) => [f.path, f.origPath].filter(Boolean)));
    listed.verb = "unstage";
    const paths = checkPaths(a.paths, root, dir, listed);
    if (await hasHead(root)) await gitOk(root, ["--literal-pathspecs", "restore", "--staged", "--", ...paths]);
    else await gitOk(root, ["--literal-pathspecs", "rm", "--cached", "-r", "-q", "--", ...paths]); // no commit yet: nothing to restore from
    return { paths };
  },

  async commit(dir, a) {
    const root = await needRepo(dir);
    const msg = typeof a.message === "string" ? a.message.replace(/\r\n/g, "\n").trim() : "";
    if (!msg) throw fail("invalid", "Write a commit message.");
    if (msg.length > MAX_MESSAGE) throw fail("invalid", `Keep the commit message under ${MAX_MESSAGE} characters.`);
    if (msg.includes("\0")) throw fail("invalid", "The commit message has a NUL character.");
    // The message goes on stdin, never on the command line. No --no-verify: Entire's hooks must run.
    const r = await git(root, ["commit", "-F", "-"], { input: msg + "\n", timeout: 60_000 });
    const output = cap(`${r.out}${r.err}`.replace(ANSI, "").trim());
    if (r.code !== 0) throw fail("git", output || "git commit failed.");
    const [c] = await readLog(root, 1);
    return { sha: c.sha, shortSha: c.shortSha, subject: c.subject, checkpoint: c.checkpoint, output };
  },

  async branches(dir) {
    const root = await needRepo(dir);
    const list = await forEachRef(root, ["refs/heads"], MAX_REFS + 1);
    return {
      current: await currentBranch(root),
      branches: list.slice(0, MAX_REFS).map(({ name, sha, subject, date, current, upstream }) => ({ name, current, sha, subject, date, upstream })),
      truncated: list.length > MAX_REFS,
    };
  },

  async checkout(dir, a) {
    const root = await needRepo(dir);
    const name = await validBranch(root, a.name);
    if (!(await branchExists(root, name))) throw fail("invalid", `There is no local branch "${name}".`);
    // git refuses on its own when uncommitted changes would be overwritten; its message is passed on.
    const r = await git(root, ["switch", "--no-guess", name]);
    if (r.code !== 0) throw fail("git", cap((r.err || r.out).replace(ANSI, "").trim()));
    return { branch: name, output: cap((r.err || r.out).trim()) };
  },

  async createBranch(dir, a) {
    const root = await needRepo(dir);
    const name = await validBranch(root, a.name);
    if (await branchExists(root, name)) throw fail("invalid", `A branch named "${name}" already exists.`);
    if (a.checkout) await gitOk(root, ["switch", "-c", name]);
    else {
      if (!(await hasHead(root))) throw fail("invalid", "Make the first commit before creating another branch (or create it with checkout).");
      await gitOk(root, ["branch", name]);
    }
    return { branch: name, checkedOut: Boolean(a.checkout) };
  },

  async refs(dir) {
    const root = await needRepo(dir);
    const groups = { branch: [], tag: [], remote: [], entire: [] };
    const truncated = { branch: false, tag: false, remote: false, entire: false };
    const sets = {
      branch: ["refs/heads"], tag: ["refs/tags"], remote: ["refs/remotes"],
      entire: ["refs/entire", "refs/heads/entire/", "refs/remotes/*/entire/checkpoints/v1"], // checkpoint refs, the legacy branch store, shadow branches
    };
    for (const [kind, patterns] of Object.entries(sets)) {
      let list = await forEachRef(root, patterns, MAX_REFS + 2);
      if (kind === "branch") list = list.filter((r) => !r.ref.startsWith("refs/heads/entire/"));
      if (kind === "remote") list = list.filter((r) => !r.ref.endsWith("/HEAD") && !/^refs\/remotes\/[^/]+\/entire\//.test(r.ref));
      truncated[kind] = list.length > MAX_REFS;
      groups[kind] = list.slice(0, MAX_REFS).map(({ ref, name, sha, subject, date }) => ({ ref, name, sha, subject, date }));
    }
    return { groups, truncated };
  },

  async log(dir, a) {
    const root = await needRepo(dir);
    const n = Math.min(MAX_LOG, Math.max(1, Math.floor(Number(a.limit)) || 20));
    if (!(await hasHead(root))) return { branch: await currentBranch(root), commits: [] };
    return { branch: await currentBranch(root), commits: await readLog(root, n) };
  },

  async push(dir) {
    const root = await needRepo(dir);
    const branch = await currentBranch(root);
    if (!branch) throw fail("invalid", "Check out a branch before pushing (HEAD is detached).");
    if (!(await hasHead(root))) throw fail("invalid", "Make a commit before pushing.");
    const cfg = async (k) => { const r = await git(root, ["config", "--get", k]); return r.code === 0 ? r.out.trim() : ""; };
    const remote = await cfg(`branch.${branch}.remote`);
    const merge = await cfg(`branch.${branch}.merge`);
    let args, upstream;
    if (remote && merge && remote !== ".") {
      args = ["push", "--", remote, `refs/heads/${branch}:${merge}`];
      upstream = `${remote}/${merge.replace(/^refs\/heads\//, "")}`;
    } else {
      const remotes = (await gitOk(root, ["remote"])).split(/\r?\n/);
      if (!remotes.includes("origin")) throw fail("invalid", "This branch has no upstream and the repository has no \"origin\" remote. Add a remote in your terminal first.");
      args = ["push", "-u", "--", "origin", `refs/heads/${branch}:refs/heads/${branch}`];
      upstream = `origin/${branch}`;
    }
    // Never --force. Entire's pre-push hook runs here too.
    const r = await git(root, args, { timeout: PUSH_TIMEOUT });
    const output = cap(`${r.out}${r.err}`.replace(ANSI, "").trim());
    if (r.code !== 0) throw fail("git", output || "git push failed.");
    return { branch, upstream, setUpstream: args.includes("-u"), output };
  },

  async entireEnable(dir, a, { agentId }) {
    const root = await needRepo(dir);
    const args = ["enable", "--yes", "--telemetry=false", "--no-init-repo"];
    if (ENTIRE_AGENT[agentId]) args.push("--agent", ENTIRE_AGENT[agentId]);
    let r;
    try { r = await entireOk(root, args, 120_000); }
    catch (e) {
      if (e.code === "timeout") throw fail("timeout", "`entire enable` didn't finish (it may be waiting for input). Run `entire enable` in a terminal in this project instead.");
      throw e;
    }
    if (!r.ok) throw fail("entire", `${r.text || "entire enable failed."}\n\nIf it needs your input, run \`entire enable\` in a terminal in this project instead.`);
    return { output: r.text, entire: await entireState(root) };
  },

  async entireExplain(dir, a) {
    const root = await needRepo(dir);
    const id = typeof a.id === "string" ? a.id.trim() : "";
    if (!/^[0-9A-Za-z]{6,64}$/.test(id)) throw fail("invalid", "Give a checkpoint id or a commit sha.");
    const r = await entireOk(root, ["checkpoint", "explain", id, "--no-pager"], 60_000);
    if (!r.ok) throw fail("entire", r.text || "entire checkpoint explain failed.");
    return { id, text: r.text };
  },

  // Installs the Entire CLI for this user (all projects). Takes no input: the command is the fixed INSTALL argv.
  async entireInstall() {
    let r;
    try { r = await exec(INSTALL.bin, INSTALL.args, { cwd: HOME, timeout: 300_000, cap: OUT_CAP }); }
    catch (e) {
      if (e.code === "ENOENT") throw fail("entire", `Couldn't start ${INSTALL.bin}. Install Entire from a terminal instead: ${INSTALL.text}`);
      throw e;
    }
    const output = cap(`${r.out}${r.err ? (r.out ? "\n" : "") + r.err : ""}`.replace(ANSI, "").trim());
    if (r.code !== 0) throw fail("entire", output || `The installer failed (exit ${r.code}).`);
    addEntireToPath();
    const b = await entireBinary({ fresh: true });
    return { output, installed: b.installed, version: b.version };
  },
};
