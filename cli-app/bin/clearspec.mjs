#!/usr/bin/env node
// clearspec login [--server <url>] [--no-browser]   sign this computer in to the clearspec web app
// clearspec daemon [--project <dir>]                 keep this computer connected (the background service's supervisor)
// clearspec logout                                   sign this computer out
// clearspec status                                   signed-in state, the service, the connection and open runs
// clearspec logs [-f]                                print the service log (-f follows it)
// clearspec start | stop | restart                   control the background service
// Windows needs shell:true to launch .cmd agent shims; Node warns about that. It is expected here.
process.noDeprecation = true;
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : fallback;
};
const pkg = JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "package.json"), "utf8"));

if (argv.includes("--version") || argv.includes("-v")) {
  console.log(pkg.version);
  process.exit(0);
}

const command = argv[0];
const COMMANDS = ["login", "logout", "status", "logs", "start", "stop", "restart", "daemon"];
if (!command || argv.includes("--help") || argv.includes("-h") || !COMMANDS.includes(command)) {
  console.log(`clearspec ${pkg.version}: lets the clearspec web app use the coding agents on this computer.

Usage:
  npx clearspec login --server <url>   sign this computer in (shows a code to approve in your browser)
  npx clearspec status                 signed-in state, the background service and its connection
  npx clearspec logs [-f]              print the service log (-f follows it)
  npx clearspec start | stop | restart control the background service
  npx clearspec logout                 sign this computer out

Options:
  --server <url>    the clearspec web app to sign in to (or set CLEARSPEC_SERVER)
  --no-browser      print the link and code only (do not open the browser)
  --no-service      sign in without installing or starting the background service (tests)
  --yes             login (Linux): keep clearspec running when you're logged out, without asking
  --no-linger       login (Linux): don't keep clearspec running when you're logged out, without asking
  --project <dir>   folder runs start in by default (default: current folder)
  -f                with logs: keep printing new lines
  -v, --version     print the version
  -h, --help        show this help

Agents: Claude Code, Codex, GitHub Copilot CLI, Cursor Agent, Gemini CLI, OpenCode, or any ACP agent.
It uses the logins you already have. The background service keeps this computer connected to the web app.`);
  // Unknown commands are an error; asking for help (or no command) is not.
  process.exit(!command || argv.includes("--help") || argv.includes("-h") ? 0 : 1);
}

try {
  if (command === "login") {
    const { login } = await import("../src/login.mjs");
    // exitCode, not process.exit(): on Windows exiting while fetch sockets close aborts with a libuv assertion.
    // Linux only: --yes keeps clearspec running when logged out, --no-linger doesn't. Without either, login asks.
    const linger = argv.includes("--yes") ? "yes" : argv.includes("--no-linger") ? "no" : undefined;
    process.exitCode = await login({ server: flag("server"), noBrowser: argv.includes("--no-browser"), noService: argv.includes("--no-service"), linger });
  } else if (command === "logout") {
    const { logout } = await import("../src/login.mjs");
    process.exitCode = await logout();
  } else if (command === "status") {
    const { status } = await import("../src/login.mjs");
    process.exitCode = await status();
  } else if (command === "logs") {
    const { showLogs } = await import("../src/supervisor.mjs");
    process.exitCode = await showLogs({ follow: argv.includes("-f") });
  } else if (command === "start") {
    const { startService } = await import("../src/supervisor.mjs");
    const { currentService } = await import("../src/os-service.mjs");
    const result = await startService();
    const note = (await currentService()).note;
    const suffix = note ? ` ${note}` : "";
    if (result === "running") console.log("\n  The service is already running.\n");
    else if (result === "started") console.log(`\n  Service started.${suffix}\n`);
    else { console.error("\n  The service didn't answer within 10 s. Run: clearspec logs\n"); process.exitCode = 1; }
  } else if (command === "stop") {
    const { stopService } = await import("../src/supervisor.mjs");
    console.log((await stopService()) ? "\n  Service stopped.\n" : "\n  The service isn't running.\n");
  } else if (command === "restart") {
    const { sendControl } = await import("../src/control.mjs");
    const { startService } = await import("../src/supervisor.mjs");
    const reply = await sendControl("restart");
    if (reply?.ok) console.log("\n  Service restarted.\n");
    else {
      const result = await startService();
      if (result === "timeout") { console.error("\n  The service didn't answer within 10 s. Run: clearspec logs\n"); process.exitCode = 1; }
      else console.log("\n  Service started (it wasn't running).\n");
    }
  } else {
    // The supervisor (no --child) or the service it runs (--child, not for people: see src/supervisor.mjs).
    if (argv.includes("--child")) {
      const { daemon } = await import("../src/remote.mjs");
      // Ctrl+C or a stop from the supervisor ends the service here, which ends its tracked agents (agents.mjs).
      process.on("SIGTERM", () => process.exit(0));
      process.on("SIGINT", () => process.exit(0));
      // One run's stray error (an agent SDK rejecting after Stop, a failed git call) must not take every run down with it.
      const survive = (what) => (err) => console.error(`\n  ${new Date().toLocaleTimeString()} ${what}: ${err?.stack ?? err}\n  clearspec is still connected.\n`);
      process.on("unhandledRejection", survive("Unhandled error"));
      process.on("uncaughtException", survive("Unexpected error"));
      await daemon({ project: flag("project") });
    } else {
      const { supervise } = await import("../src/supervisor.mjs");
      process.exitCode = await supervise({ project: flag("project") });
    }
  }
} catch (err) {
  console.error(`\n  ${err.message}\n`);
  process.exitCode = err.exitCode ?? 1;
  // Exit code 3 (removed): make sure nothing left open keeps the process alive.
  if (err.exitCode) setTimeout(() => process.exit(err.exitCode), 1000).unref();
}
