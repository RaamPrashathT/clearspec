// The macOS background service: a per-user LaunchAgent (~/Library/LaunchAgents/dev.clearspec.agent.plist) that runs
// `"<node>" "<clearspec>/bin/clearspec.mjs" daemon` at login and keeps it alive. Every launchctl call goes through
// `run(cmd, args)` so tests can record calls and return canned output. Interface: os-service.mjs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const LABEL = "dev.clearspec.agent";

const defaultRun = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || (r.error ? String(r.error.message) : ""),
  };
};

const tagOf = (home) => crypto.createHash("sha256").update(home, "utf8").digest("hex").slice(0, 8);

/** The LaunchAgent label. A test install (CLEARSPEC_HOME set) gets its own label so it never clashes with the real agent. */
export const agentLabel = (home) => (home ? `${LABEL}.${tagOf(home)}` : LABEL);

const xmlEscape = (v) => String(v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const xmlDecode = (s) => s
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * The LaunchAgent plist (XML). Pure: the same inputs always give the same text. `path` is the PATH at install time, so
 * agent CLIs installed under nvm or Homebrew are found. Logs go to /dev/null: the supervisor writes clearspec's own log.
 */
export function plist({ label, node, entry, home, path: installPath }) {
  const name = label ?? agentLabel(home);
  const env = [];
  if (home) env.push(["CLEARSPEC_HOME", home]);
  if (installPath !== undefined) env.push(["PATH", installPath]);
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${xmlEscape(name)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    `    <string>${xmlEscape(node)}</string>`,
    `    <string>${xmlEscape(entry)}</string>`,
    "    <string>daemon</string>",
    "  </array>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>KeepAlive</key>",
    "  <true/>",
  ];
  if (env.length) {
    lines.push("  <key>EnvironmentVariables</key>", "  <dict>");
    for (const [key, value] of env) lines.push(`    <key>${key}</key>`, `    <string>${xmlEscape(value)}</string>`);
    lines.push("  </dict>");
  }
  lines.push(
    "  <key>StandardOutPath</key>",
    "  <string>/dev/null</string>",
    "  <key>StandardErrorPath</key>",
    "  <string>/dev/null</string>",
    "  <key>ProcessType</key>",
    "  <string>Interactive</string>",
    "</dict>",
    "</plist>",
  );
  return lines.join("\n") + "\n";
}

/** Reads back the node path (the first ProgramArguments entry) from a plist's text, or null. */
export function parsePlistNode(text) {
  const m = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([\s\S]*?)<\/string>/.exec(text ?? "");
  return m ? xmlDecode(m[1]) : null;
}

/** Reads back { node, entry } (the first two ProgramArguments entries) from a plist's text, or null. */
export function parsePlistProgram(text) {
  const m = /<key>ProgramArguments<\/key>\s*<array>\s*<string>([\s\S]*?)<\/string>\s*<string>([\s\S]*?)<\/string>/.exec(text ?? "");
  return m ? { node: xmlDecode(m[1]), entry: xmlDecode(m[2]) } : null;
}

const message = (r) => (r.stderr || r.stdout || "").trim();
const NOT_FOUND = /could not find|not found|no such process/i;

/**
 * The macOS service. Options (tests pass the fakes):
 *   run        (cmd, args) => { status, stdout, stderr }. Default: spawnSync.
 *   homeDir    the CLEARSPEC_HOME this install is for. Undefined means the real per-user install.
 *   userHome   the folder that holds Library/LaunchAgents. Default: the user's home.
 *   uid        the user id for the gui/<uid> domain. Default: process.getuid().
 *   path       the PATH to bake into the agent. Default: this process's PATH, at install time.
 */
export function createService(options = {}) {
  const run = options.run ?? defaultRun;
  const home = options.homeDir !== undefined ? (options.homeDir || undefined) : (process.env.CLEARSPEC_HOME || undefined);
  const userHome = options.userHome ?? os.homedir();
  const uid = options.uid ?? process.getuid?.();
  const installPath = options.path ?? process.env.PATH;
  const label = agentLabel(home);
  const target = `gui/${uid}`;
  const service = `${target}/${label}`;
  const plistFile = path.join(userHome, "Library", "LaunchAgents", `${label}.plist`);
  const launchctl = (args) => run("launchctl", args);

  /**
   * "not installed" (no plist), "installed" (the plist's node exists) or "broken" (the plist's node is missing). Whether
   * the agent is loaded or running is for start, stop and the control channel.
   */
  function state() {
    if (!fs.existsSync(plistFile)) return "not installed";
    let node = null;
    try { node = parsePlistNode(fs.readFileSync(plistFile, "utf8")); } catch {}
    if (!node || !fs.existsSync(node)) return "broken";
    return "installed";
  }

  return {
    name: "macos",
    note: "",
    /** Printed by `login` before the agent is installed: what macOS will show and ask. */
    loginNotice: [
      'macOS will show "Background item added" for clearspec. That is expected.',
      "The first time clearspec opens a project in Documents, Desktop or Downloads, macOS may ask for permission.",
    ],
    /** The label and plist path, for messages and tests. */
    paths: { label, plist: plistFile },
    isInstalled: () => state() !== "not installed",
    state,
    /** { node, entry } as the plist runs them, or null when there is no readable plist. */
    recorded() {
      if (!fs.existsSync(plistFile)) return null;
      try { return parsePlistProgram(fs.readFileSync(plistFile, "utf8")); } catch { return null; }
    },

    /** Writes the plist (mode 0644), then loads it into the user's GUI session. Throws with launchctl's message on failure. */
    install({ node, entry }) {
      fs.mkdirSync(path.dirname(plistFile), { recursive: true });
      fs.writeFileSync(plistFile, plist({ label, node, entry, home, path: installPath }));
      fs.chmodSync(plistFile, 0o644);
      launchctl(["bootout", service]); // not loaded yet is fine
      const r = launchctl(["bootstrap", target, plistFile]);
      if (r.status !== 0) throw new Error(`launchctl couldn't load the agent: ${message(r)}`);
    },

    /** Unloads the agent (one that isn't loaded is fine) and deletes the plist. */
    /** Delete the plist first and unload last: when the service removes itself (on revoke) bootout ends this very
     *  process, so the plist must already be gone. */
    uninstall() {
      fs.rmSync(plistFile, { force: true });
      const r = launchctl(["bootout", service]);
      if (r.status !== 0 && launchctl(["print", service]).status === 0) {
        throw new Error(`launchctl didn't unload the agent: ${message(r)}`);
      }
    },

    /**
     * Loads the agent again if `stop` unloaded it (already loaded is fine), then kickstarts it. Throws when the agent
     * can't be started.
     */
    start() {
      launchctl(["bootstrap", target, plistFile]);
      const r = launchctl(["kickstart", service]);
      if (r.status !== 0) throw new Error(`launchctl didn't start the agent: ${message(r)}`);
    },

    /**
     * `clearspec stop` asks the control channel first (os-service.mjs stop path), so the supervisor exits. Then the agent
     * is unloaded with bootout, not killed: KeepAlive would start a killed agent again at once. `start` loads it back.
     * The plist stays, so the next login starts it as before.
     */
    stop() {
      launchctl(["bootout", service]);
    },
  };
}
