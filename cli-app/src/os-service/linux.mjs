// The Linux background service: a `systemd --user` unit (~/.config/systemd/user/clearspec.service) that runs
// `"<node>" "<clearspec>/bin/clearspec.mjs" daemon` and restarts it when it exits. Linger (kept running when logged out)
// is asked for at install. Every systemctl and loginctl call goes through `run(cmd, args)` so tests can record calls.
// Interface: os-service.mjs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline/promises";
import { spawnSync } from "node:child_process";

const defaultRun = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || (r.error ? String(r.error.message) : ""),
  };
};

const tagOf = (home) => crypto.createHash("sha256").update(home, "utf8").digest("hex").slice(0, 8);

/** The unit name. A test install (CLEARSPEC_HOME set) gets its own unit so it never clashes with the real one. */
export const unitName = (home) => (home ? `clearspec-${tagOf(home)}.service` : "clearspec.service");

/** systemd's specifiers: `%` starts one, so every `%` in a value is doubled. */
const specEscape = (s) => String(s).replace(/%/g, "%%");

/** A double-quoted systemd word: `"` and `\` are backslash-escaped, and `%` is doubled. */
const quoted = (s) => `"${specEscape(s).replace(/[\\"]/g, "\\$&")}"`;

/** An Environment= line. The assignment is quoted only when the value has a space, a quote or a backslash. */
const envLine = (name, value) => {
  const text = `${name}=${value}`;
  return /[\s"\\]/.test(String(value)) ? `Environment=${quoted(text)}` : `Environment=${specEscape(text)}`;
};

/**
 * The unit file. Pure: the same inputs always give the same text. `path` is the PATH at install time, so agent CLIs
 * installed under nvm or npm's global prefix are found. The unit is wanted by default.target (no root needed).
 */
export function unitFile({ node, entry, home, path: installPath }) {
  const lines = [
    "[Unit]",
    "Description=clearspec",
    "After=network-online.target",
    "",
    "[Service]",
    `ExecStart=${quoted(node)} ${quoted(entry)} daemon`,
    "Restart=always",
    "RestartSec=5",
  ];
  if (home) lines.push(envLine("CLEARSPEC_HOME", home));
  if (installPath !== undefined) lines.push(envLine("PATH", installPath));
  lines.push("", "[Install]", "WantedBy=default.target");
  return lines.join("\n") + "\n";
}

/** Reads back the node path (the first word of ExecStart) from a unit's text, or null. */
export function parseUnitNode(text) {
  const m = /^ExecStart="((?:[^"\\]|\\.)*)"/m.exec(text ?? "");
  if (!m) return null;
  return m[1].replace(/\\(.)/g, "$1").replace(/%%/g, "%");
}

/** Reads back { node, entry } (the first two words of ExecStart) from a unit's text, or null. */
export function parseUnitExec(text) {
  const m = /^ExecStart="((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)" daemon\r?$/m.exec(text ?? "");
  if (!m) return null;
  const unescape = (s) => s.replace(/\\(.)/g, "$1").replace(/%%/g, "%");
  return { node: unescape(m[1]), entry: unescape(m[2]) };
}

const message = (r) => (r.stderr || r.stdout || "").trim();

/** The error for a machine with no user service manager. `foreground` tells login to print this text as it is. */
function noUserSystemd() {
  const err = new Error("This system has no user service manager (systemd --user). Run `clearspec daemon` in a terminal (or under your own process manager) to stay connected.");
  err.foreground = true;
  return err;
}

/** The default answer to "Keep clearspec running when you're logged out?": yes when there's no display. */
export const lingerDefault = (env) => !env.DISPLAY && !env.WAYLAND_DISPLAY;

async function defaultAsk(question) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await rl.question(question);
  } finally {
    rl.close();
  }
}

/**
 * The Linux service. Options (tests pass the fakes):
 *   run         (cmd, args) => { status, stdout, stderr }. Default: spawnSync.
 *   homeDir     the CLEARSPEC_HOME this install is for. Undefined means the real per-user install.
 *   userHome    the folder that holds .config/systemd/user. Default: the user's home.
 *   user        the user name for loginctl. Default: the OS user name.
 *   path        the PATH to bake into the unit. Default: this process's PATH, at install time.
 *   env         the environment that decides linger's default. Default: process.env.
 *   stdinIsTTY  whether the linger question can be asked. Default: process.stdin.isTTY.
 *   ask         (question) => answer string. Default: a readline prompt on the terminal.
 *   log         (line) => void. Default: console.log.
 */
export function createService(options = {}) {
  const run = options.run ?? defaultRun;
  const home = options.homeDir !== undefined ? (options.homeDir || undefined) : (process.env.CLEARSPEC_HOME || undefined);
  const userHome = options.userHome ?? os.homedir();
  const user = options.user ?? os.userInfo().username;
  const installPath = options.path ?? process.env.PATH;
  const env = options.env ?? process.env;
  const stdinIsTTY = options.stdinIsTTY ?? Boolean(process.stdin.isTTY);
  const ask = options.ask ?? defaultAsk;
  const log = options.log ?? ((line) => console.log(line));
  const unit = unitName(home);
  const unitPath = path.join(userHome, ".config", "systemd", "user", unit);
  const systemctl = (args) => run("systemctl", ["--user", ...args]);

  /**
   * "not installed" (no unit file), "installed" (the unit's node exists) or "broken" (the unit's node is missing).
   * Whether the unit is running is for start, stop and the control channel.
   */
  function state() {
    if (!fs.existsSync(unitPath)) return "not installed";
    let node = null;
    try { node = parseUnitNode(fs.readFileSync(unitPath, "utf8")); } catch {}
    if (!node || !fs.existsSync(node)) return "broken";
    return "installed";
  }

  /** Whether to keep clearspec running when logged out. --yes and --no-linger skip the question; without a terminal the default is used. */
  async function wantsLinger(linger) {
    if (linger === "yes") return true;
    if (linger === "no") return false;
    const fallback = lingerDefault(env);
    if (!stdinIsTTY) return fallback;
    const answer = String((await ask(`Keep clearspec running when you're logged out? ${fallback ? "[Y/n]" : "[y/N]"} `)) ?? "").trim().toLowerCase();
    if (answer === "y" || answer === "yes") return true;
    if (answer === "n" || answer === "no") return false;
    return fallback;
  }

  return {
    name: "linux",
    note: "",
    /** The unit name and path, for messages and tests. */
    paths: { unit, path: unitPath },
    isInstalled: () => state() !== "not installed",
    state,
    /** { node, entry } as the unit runs them, or null when there is no readable unit. */
    recorded() {
      if (!fs.existsSync(unitPath)) return null;
      try { return parseUnitExec(fs.readFileSync(unitPath, "utf8")); } catch { return null; }
    },

    /**
     * Writes the unit, enables and starts it, then asks about linger (`linger`: "yes", "no", or undefined to ask or use the
     * default). Throws the no-user-systemd error (login prints it as the foreground fallback) when systemd --user isn't there.
     */
    async install({ node, entry, linger } = {}) {
      if (systemctl(["show-environment"]).status !== 0) throw noUserSystemd();
      fs.mkdirSync(path.dirname(unitPath), { recursive: true });
      fs.writeFileSync(unitPath, unitFile({ node, entry, home, path: installPath }));
      systemctl(["daemon-reload"]);
      const r = systemctl(["enable", "--now", unit]);
      if (r.status !== 0) throw new Error(`systemd didn't enable the service: ${message(r)}`);

      if (await wantsLinger(linger)) {
        const l = run("loginctl", ["enable-linger", user]);
        if (l.status === 0) log("  Linger is on: clearspec keeps running when you're logged out.");
        else log(`  Couldn't turn on linger (${message(l)}). To keep clearspec running when you're logged out, run: sudo loginctl enable-linger ${user}`);
      } else {
        log(`  clearspec stops when you log out. To keep it running then, run: sudo loginctl enable-linger ${user}`);
      }
    },

    /** Disables and stops the unit (one that isn't there is fine), deletes it and reloads systemd. Linger stays as it is. */
    /** Disable and delete the unit first, stop it last: when the service removes itself (on revoke) the stop ends
     *  this very process, so nothing may come after it. */
    uninstall() {
      systemctl(["disable", unit]);
      fs.rmSync(unitPath, { force: true });
      systemctl(["daemon-reload"]);
      systemctl(["stop", unit]);
    },

    /** Starts the unit. Throws with systemd's message when it can't. */
    start() {
      const r = systemctl(["start", unit]);
      if (r.status !== 0) throw new Error(`systemd didn't start the service: ${message(r)}`);
    },

    /** Stops the unit. Restart=always doesn't restart a unit that was stopped with systemctl. */
    stop() {
      systemctl(["stop", unit]);
    },
  };
}
