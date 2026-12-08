// Restore points for a run: a git tree of the project taken before each developer message, so Restore can put the
// files back. Each run keeps its own private git store in the temp folder, pointed at the project folder, so this
// works whether or not the project is a git repo (or sits ignored inside one), and the developer's own repo, branch,
// staging area and history are never touched.
// Installed skills (.claude/skills, .agents/skills) are left out: Restore keeps them.
import { execFile } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const SKIP = [":(glob,exclude)**/.claude/skills/**", ":(glob,exclude)**/.agents/skills/**"];

// Never saved, even in a project without a .gitignore: installs and build output, which agents don't write by hand.
const EXCLUDE = ["node_modules/", ".git/", ".venv/", "venv/", "__pycache__/", ".next/", ".nuxt/", ".turbo/", ".nx/", ".cache/", "dist/", "build/", "target/", "coverage/", "graphify-out/"];

// Files are saved byte for byte: no line-ending conversion, and no .gitattributes (filters, eol) applied.
// GIT_ATTR_SOURCE points attributes at the empty tree; git older than 2.42 ignores it.
const RAW = ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", "-c", "advice.addIgnoredFile=false", "-c", "advice.addEmbeddedRepo=false"];
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

function git(cwd, args, env = {}) {
  return new Promise((resolve, reject) => {
    execFile("git", [...RAW, ...args], { cwd, env: { ...process.env, GIT_ATTR_SOURCE: EMPTY_TREE, ...env }, maxBuffer: 256e6, windowsHide: true }, (err, out, errOut) =>
      err ? reject(new Error(String(errOut || err.message).trim())) : resolve(out));
  });
}

export class Snapshots {
  /** null only when git isn't installed. */
  static async open(projectDir, { force = [] } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clearspec-restore-"));
    try {
      await git(dir, ["init", "-q", "store"]);
      const gitDir = path.join(dir, "store", ".git");
      fs.mkdirSync(path.join(gitDir, "info"), { recursive: true });
      fs.writeFileSync(path.join(gitDir, "info", "exclude"), EXCLUDE.join("\n") + "\n");
      return new Snapshots(projectDir, dir, gitDir, force);
    } catch {
      fs.rmSync(dir, { recursive: true, force: true });
      return null;
    }
  }

  /** force: folders saved even if the project's .gitignore skips them (the run's own .scratch/<slug>/). */
  constructor(projectDir, dir, gitDir, force) {
    this.root = path.resolve(projectDir);
    this.dir = dir;
    this.env = { GIT_DIR: gitDir, GIT_WORK_TREE: this.root };
    const rel = (p) => path.relative(this.root, path.resolve(p)).split(path.sep).join("/");
    this.force = force.map(rel).filter((p) => p && !p.startsWith(".."));
    this.n = 0;
    this.lock = path.join(gitDir, "index.lock");
    this.chain = Promise.resolve();
  }

  /**
   * Runs git work one job at a time: two messages sent at once must not both write the store's index. Only this queue
   * uses the store, so a lock file found here was left by a git that was killed, and is removed.
   */
  queue(job) {
    const run = this.chain.then(() => { fs.rmSync(this.lock, { force: true }); return job(); });
    this.chain = run.catch(() => {});
    return run;
  }

  take() { return this.queue(() => this.save()); }

  restore(tree) { return this.queue(() => this.putBack(tree)); }

  /** Save the project as it is now. Returns the tree id. The store's index makes later snapshots read only changed files. */
  async save() {
    await git(this.root, ["add", "-A", "--", ".", ...SKIP], this.env);
    for (const f of this.force) if (fs.existsSync(path.join(this.root, f))) await git(this.root, ["add", "-A", "-f", "--", f, ...SKIP], this.env);
    return (await git(this.root, ["write-tree"], this.env)).trim();
  }

  /** Put the project's files back to `tree`: changed and deleted files come back, files added since are removed. */
  async putBack(tree) {
    const now = await this.save();
    const out = await git(this.root, ["diff", "--no-renames", "--name-status", "-z", tree, now, "--", ".", ...SKIP], this.env);
    const parts = out.split("\0").filter(Boolean);
    const back = [], removed = [];
    for (let i = 0; i + 1 < parts.length; i += 2) (parts[i] === "A" ? removed : back).push(parts[i + 1]);

    for (const f of removed) {
      const abs = path.join(this.root, f);
      fs.rmSync(abs, { force: true });
      // Remove folders the agent made that are now empty, up to the project folder.
      for (let d = path.dirname(abs); d.length > this.root.length; d = path.dirname(d)) {
        try { if (fs.readdirSync(d).length) break; fs.rmdirSync(d); } catch { break; }
      }
    }
    if (back.length) {
      const env = { ...this.env, GIT_INDEX_FILE: path.join(this.dir, `back-${++this.n}`) };
      try {
        await git(this.root, ["read-tree", tree], env);
        // In batches, to stay under the Windows command-line limit.
        for (let i = 0; i < back.length; i += 100) await git(this.root, ["checkout-index", "-f", "-q", "--", ...back.slice(i, i + 100)], env);
      } finally {
        fs.rmSync(env.GIT_INDEX_FILE, { force: true });
      }
    }
    return { files: [...back, ...removed].sort() };
  }

  dispose() {
    fs.rmSync(this.dir, { recursive: true, force: true });
  }
}
