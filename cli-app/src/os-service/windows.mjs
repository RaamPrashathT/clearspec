// The Windows background service: a per-user Task Scheduler task that runs a hidden launcher (wscript -> run-hidden.vbs ->
// node bin/clearspec.mjs daemon) at logon. No admin rights: the task is for this user only. Every command goes through
// `run(cmd, args)` so tests can record calls and return canned output. Interface: os-service.mjs.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";

const TASK = "clearspec";

const defaultRun = (cmd, args) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", windowsHide: true });
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.stderr || (r.error ? String(r.error.message) : ""),
  };
};

const tagOf = (home) => crypto.createHash("sha256").update(home, "utf8").digest("hex").slice(0, 8);

/** The task name. A test install (CLEARSPEC_HOME set) gets its own name so it never clashes with the real task. */
export const taskName = (home) => (home ? `clearspec-${tagOf(home)}` : TASK);

/** The launcher's file name, in the clearspec home folder (see createService). A test install gets its own file, so it can't overwrite the real one. */
export const launcherName = (home) => (home ? `run-hidden-${tagOf(home)}.vbs` : "run-hidden.vbs");

const xmlEscape = (v) => String(v)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");

const xmlDecode = (s) => s
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** A VBScript string literal: the text in quotes, with each quote doubled. */
const vbsLiteral = (s) => `"${String(s).replaceAll('"', '""')}"`;

/**
 * The Task Scheduler XML (UTF-16 when written; see utf16Bom). The action runs the launcher with wscript, so node and the
 * clearspec entry point live in the launcher, not in the task. `node` and `entry` may be passed and are ignored here.
 */
export function taskXml({ user, launcher }) {
  const lines = [
    '<?xml version="1.0" encoding="UTF-16"?>',
    '<Task version="1.4" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">',
    "  <RegistrationInfo>",
    "    <Description>Keeps this computer connected to the clearspec web app while you are signed in.</Description>",
    "  </RegistrationInfo>",
    "  <Triggers>",
    "    <LogonTrigger>",
    "      <Enabled>true</Enabled>",
    `      <UserId>${xmlEscape(user)}</UserId>`,
    "    </LogonTrigger>",
    "  </Triggers>",
    "  <Principals>",
    '    <Principal id="Author">',
    `      <UserId>${xmlEscape(user)}</UserId>`,
    "      <LogonType>InteractiveToken</LogonType>",
    "      <RunLevel>LeastPrivilege</RunLevel>",
    "    </Principal>",
    "  </Principals>",
    "  <Settings>",
    "    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>",
    "    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>",
    "    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>",
    "    <AllowHardTerminate>true</AllowHardTerminate>",
    "    <StartWhenAvailable>true</StartWhenAvailable>",
    "    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>",
    "    <AllowStartOnDemand>true</AllowStartOnDemand>",
    "    <Enabled>true</Enabled>",
    "    <Hidden>true</Hidden>",
    "    <RunOnlyIfIdle>false</RunOnlyIfIdle>",
    "    <WakeToRun>false</WakeToRun>",
    "    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>",
    "    <Priority>7</Priority>",
    "  </Settings>",
    '  <Actions Context="Author">',
    "    <Exec>",
    "      <Command>wscript.exe</Command>",
    `      <Arguments>${xmlEscape(`//B "${launcher}"`)}</Arguments>`,
    "    </Exec>",
    "  </Actions>",
    "</Task>",
  ];
  return lines.join("\r\n") + "\r\n";
}

/**
 * The hidden launcher (VBScript). It starts `"node" "entry" daemon` with window style 0 and doesn't wait. With `home`
 * (CLEARSPEC_HOME at install time) the process environment gets CLEARSPEC_HOME first.
 */
export function launcherVbs({ node, entry, home }) {
  const lines = ['Set WshShell = CreateObject("WScript.Shell")'];
  if (home) lines.push(`WshShell.Environment("Process")("CLEARSPEC_HOME") = ${vbsLiteral(home)}`);
  lines.push(`WshShell.Run ${vbsLiteral(`"${node}" "${entry}" daemon`)}, 0, False`);
  return lines.join("\r\n") + "\r\n";
}

/** Reads back what launcherVbs wrote: { node, entry, home }, or null when the text isn't a clearspec launcher. */
export function parseLauncher(text) {
  const run = /\.Run\s+"((?:[^"]|"")*)"/.exec(text);
  if (!run) return null;
  const pair = /^"(.+?)" "(.+)" daemon$/.exec(run[1].replaceAll('""', '"'));
  if (!pair) return null;
  const home = /CLEARSPEC_HOME"\)\s*=\s*"((?:[^"]|"")*)"/.exec(text);
  return { node: pair[1], entry: pair[2], home: home ? home[1].replaceAll('""', '"') : undefined };
}

/** The launcher path from a task's XML (the action's Arguments), or null. */
export function taskLauncher(xml) {
  const m = /<Arguments>([\s\S]*?)<\/Arguments>/.exec(xml ?? "");
  if (!m) return null;
  return xmlDecode(m[1]).trim().replace(/^\/\/B\s+/i, "").replace(/^"(.*)"$/, "$1") || null;
}

/** Task Scheduler and the launcher are written as UTF-16LE with a byte order mark (what schtasks and wscript read). */
export const utf16Bom = (text) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

function readText(file) {
  const buf = fs.readFileSync(file);
  return buf[0] === 0xff && buf[1] === 0xfe ? buf.subarray(2).toString("utf16le") : buf.toString("utf8");
}

function windowsUser() {
  const domain = process.env.USERDOMAIN;
  const name = process.env.USERNAME;
  if (domain && name) return `${domain}\\${name}`;
  return os.userInfo().username;
}

/**
 * The Windows service. Options (tests pass the fakes):
 *   run         (cmd, args) => { status, stdout, stderr }. Default: spawnSync, windowsHide, utf8.
 *   homeDir     the CLEARSPEC_HOME this install is for. Undefined means the real per-user install.
 *   localAppData tests only: the launcher goes in <localAppData>\clearspec. Default: the clearspec home folder
 *               (~/.clearspec), not %LOCALAPPDATA%: Windows redirects AppData writes made from inside a packaged
 *               (MSIX) app, such as a terminal in a Store app, into that app's private folder, where Task Scheduler
 *               can't see them and the task would fail.
 *   user        the task's user, "DOMAIN\\user". Default: USERDOMAIN and USERNAME.
 */
export function createService(options = {}) {
  const run = options.run ?? defaultRun;
  const home = options.homeDir !== undefined ? (options.homeDir || undefined) : (process.env.CLEARSPEC_HOME || undefined);
  const launcherDir = options.localAppData ? path.join(options.localAppData, "clearspec") : (home ?? path.join(os.homedir(), ".clearspec"));
  const user = options.user ?? windowsUser();
  const name = taskName(home);
  const launcher = path.join(launcherDir, launcherName(home));
  const schtasks = (args) => run("schtasks", args);
  const query = () => schtasks(["/Query", "/TN", name, "/XML"]);
  const message = (r) => (r.stderr || r.stdout || "").trim();

  /**
   * "not installed", "installed" (the task exists and its launcher points at a node that exists) or "broken" (the task
   * exists, but its launcher or node is missing). Running or not is the control channel's business.
   */
  function state() {
    const r = query();
    if (r.status !== 0) return "not installed";
    const rec = recordOf(r.stdout);
    if (!rec || !fs.existsSync(rec.node)) return "broken";
    return "installed";
  }

  /** The node and entry the task's launcher runs, or null when the task or its launcher is missing or unreadable. */
  function recordOf(xml) {
    const file = taskLauncher(xml);
    if (!file || !fs.existsSync(file)) return null;
    let parsed = null;
    try { parsed = parseLauncher(readText(file)); } catch {}
    return parsed ? { node: parsed.node, entry: parsed.entry } : null;
  }

  return {
    name: "windows",
    note: "",
    /** The task's name and launcher path, for messages and tests. */
    paths: { taskName: name, launcher },
    isInstalled: () => state() !== "not installed",
    state,
    /** { node, entry } as the installed task runs them, or null (see recordOf). login compares this with what it would install. */
    recorded() {
      const r = query();
      return r.status === 0 ? recordOf(r.stdout) : null;
    },

    /** Writes the launcher, then creates or replaces the task from XML. Throws with Task Scheduler's message on failure. */
    install({ node, entry }) {
      fs.mkdirSync(path.dirname(launcher), { recursive: true });
      fs.writeFileSync(launcher, utf16Bom(launcherVbs({ node, entry, home })));
      const xmlFile = path.join(os.tmpdir(), `clearspec-task-${crypto.randomBytes(6).toString("hex")}.xml`);
      fs.writeFileSync(xmlFile, utf16Bom(taskXml({ node, entry, user, launcher })));
      try {
        const r = schtasks(["/Create", "/TN", name, "/XML", xmlFile, "/F"]);
        if (r.status !== 0) throw new Error(`Task Scheduler refused the task: ${message(r)}`);
      } finally {
        fs.rmSync(xmlFile, { force: true });
      }
    },

    /** Deletes the task (a task that isn't there is fine) and the launcher. */
    uninstall() {
      const r = schtasks(["/Delete", "/TN", name, "/F"]);
      if (r.status !== 0 && query().status === 0) throw new Error(`Task Scheduler didn't remove the task: ${message(r)}`);
      fs.rmSync(launcher, { force: true });
    },

    start() {
      const r = schtasks(["/Run", "/TN", name]);
      if (r.status !== 0) throw new Error(`Task Scheduler didn't start the task: ${message(r)}`);
    },

    /**
     * /End only ends wscript, which has already exited, so the control channel is asked first (os-service.mjs). A task
     * that isn't running makes /End fail, which is fine.
     */
    stop() {
      schtasks(["/End", "/TN", name]);
    },
  };
}
