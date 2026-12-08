// The OS-service interface: how `clearspec login|logout|start|stop|restart` and `status` reach the background service.
// Every OS implementation has the same shape: { name, note, isInstalled(), install({ node, entry }), uninstall(), start(),
// stop(), state() }. state() is "not installed", "installed", "stopped" or "broken". Windows is src/os-service/windows.mjs;
// macOS and Linux (src/os-service/macos.mjs, linux.mjs) export createService(options) too, and until they exist the
// default runs the supervisor directly, like the fake one, and says so. CLEARSPEC_SERVICE=fake selects the fake (tests).
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { sendControl } from "./control.mjs";
import { homeDir } from "./device.mjs";

const BIN = fileURLToPath(new URL("../bin/clearspec.mjs", import.meta.url));

/**
 * Where clearspec runs from: "npx" (npm's temporary cache, a `_npx/<hash>/` folder, under npm-cache or .npm), "global"
 * (under the npm global prefix, which the caller passes as `globalPrefix` when it has it, or any node_modules/clearspec
 * outside the cache) or "local" (a git checkout, or anything else). Pure: it only looks at the path.
 */
export function installKind(binPath, { globalPrefix } = {}) {
  const p = String(binPath).replaceAll("\\", "/").toLowerCase();
  if (/(^|\/)_npx\//.test(p)) return "npx";
  if (globalPrefix) {
    const prefix = String(globalPrefix).replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
    if (prefix && p.startsWith(`${prefix}/`)) return "global";
  }
  if (p.includes("/node_modules/clearspec/")) return "global";
  return "local";
}

/** The package root: the folder above bin/ that holds package.json. */
export const packageRootOf = (binPath) => path.resolve(path.dirname(binPath), "..");

const sha256 = (bytes) => crypto.createHash("sha256").update(bytes).digest("hex");

/**
 * Copies the package that npx runs into `<home>/app`, and returns the entry the service runs from there.
 *
 * Layout. npm puts a package and its dependencies flat in one `node_modules` folder (npx: `_npx/<hash>/node_modules`),
 * and that folder holds the package's own files (its `files` list and package.json) too. So the copy takes that whole
 * folder, minus `.bin` (the shims), to `<home>/app/node_modules`. The entry is then
 * `<home>/app/node_modules/clearspec/bin/clearspec.mjs`, and Node finds the dependencies next to it. Nothing outside
 * `<home>/app` is needed afterwards, so deleting the npx cache is harmless. The package root's parent must be a
 * `node_modules` folder; otherwise the dependencies aren't there to copy.
 *
 * Safety. The copy goes to `<home>/app.new` first and is checked for its entry file. Only then does `beforeSwap` run
 * (login stops the running service there: Windows locks the files of a running service), and the copy is swapped in:
 * the old `app` is renamed to `app.old`, `app.new` takes its name, and `app.old` is deleted. A crash mid-copy leaves
 * only `app.new`, which the next run clears. The copy is skipped when `<home>/app` already has this package.json (the
 * same version and the same content hash).
 */
export async function copyServiceApp({ packageRoot, home, beforeSwap } = {}) {
  const pkgBytes = fs.readFileSync(path.join(packageRoot, "package.json"));
  const { name, version } = JSON.parse(pkgBytes.toString("utf8"));
  const srcModules = path.dirname(packageRoot);
  if (path.basename(srcModules) !== "node_modules") {
    throw new Error(`clearspec's dependencies aren't next to it (${packageRoot}), so it can't be copied for the service`);
  }
  const app = path.join(home, "app");
  const entry = path.join(app, "node_modules", name, "bin", "clearspec.mjs");

  const installedPkg = path.join(app, "node_modules", name, "package.json");
  if (fs.existsSync(entry) && fs.existsSync(installedPkg)) {
    const have = fs.readFileSync(installedPkg);
    if (sha256(have) === sha256(pkgBytes) && JSON.parse(have.toString("utf8")).version === version) return entry;
  }

  const staged = path.join(home, "app.new");
  const old = path.join(home, "app.old");
  fs.mkdirSync(home, { recursive: true });
  fs.rmSync(staged, { recursive: true, force: true });
  try {
    fs.cpSync(srcModules, path.join(staged, "node_modules"), {
      recursive: true,
      filter: (src) => path.relative(srcModules, src) !== ".bin",
    });
    if (!fs.existsSync(path.join(staged, "node_modules", name, "bin", "clearspec.mjs"))) {
      throw new Error("the copy is missing bin/clearspec.mjs");
    }
    if (beforeSwap) await beforeSwap();
  } catch (err) {
    fs.rmSync(staged, { recursive: true, force: true });
    throw err;
  }

  fs.rmSync(old, { recursive: true, force: true }); // left behind by an earlier crash
  const hadApp = fs.existsSync(app);
  if (hadApp) fs.renameSync(app, old);
  try {
    fs.renameSync(staged, app);
  } catch (err) {
    if (hadApp) fs.renameSync(old, app); // put the old app back
    fs.rmSync(staged, { recursive: true, force: true });
    throw err;
  }
  try { fs.rmSync(old, { recursive: true, force: true }); } catch {} // a locked leftover goes on the next swap
  return entry;
}

/**
 * The entry point the service runs: `<node> <serviceEntry()> daemon`. From npx it copies the package into `<home>/app`
 * first (copyServiceApp) and returns the copy's entry; `beforeSwap` runs only when a swap happens. Anywhere else it is
 * the bin this process runs.
 */
export async function serviceEntry({ beforeSwap, binPath = BIN, home = homeDir() } = {}) {
  if (installKind(binPath) !== "npx") return binPath;
  return copyServiceApp({ packageRoot: packageRootOf(binPath), home, beforeSwap });
}

/** What `status` says when the service is broken: the Node it points at has gone. */
export const BROKEN_NOTE = "Service points at a Node that no longer exists, run `clearspec login` to repair";

/** Ends a process and everything it started. Windows: taskkill /T. Elsewhere: the one pid (the supervisor ends its child). */
function endProcess(pid) {
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else process.kill(pid, "SIGTERM");
}

/** A service that starts the supervisor as a detached process. `installed` is what `status` reports. */
function processService({ name, installed, note = "" }) {
  return {
    name,
    note,
    isInstalled: () => installed,
    async install() {},
    async uninstall() {},
    /** Starts `clearspec daemon` (the supervisor) detached, so it outlives this command. */
    async start() {
      const child = spawn(process.execPath, [BIN, "daemon"], { detached: true, stdio: "ignore", windowsHide: true, env: process.env });
      child.on("error", () => {});
      child.unref();
    },
    /** Ends the supervisor when the control channel still answers (`clearspec stop` asks it first). */
    async stop() {
      const ping = await sendControl("ping");
      if (ping?.ok && ping.pid) endProcess(ping.pid);
    },
    state() {
      return installed ? "stopped" : "not installed";
    },
  };
}

/** For tests: starts and stops the supervisor directly, no OS service. */
export const fakeService = processService({ name: "fake", installed: true });

/** Until an OS service exists for this computer: runs until the user logs off. Login can't install it, so it says so. */
export const defaultService = {
  ...processService({
    name: "default", installed: false, note: "background service not set up yet; `clearspec start` runs it until you log off",
  }),
  async install() {
    throw new Error("this computer has no background service manager yet");
  },
};

const OS_MODULES = { win32: "./os-service/windows.mjs", darwin: "./os-service/macos.mjs", linux: "./os-service/linux.mjs" };
let osService = null;

/** Loads this OS's module. A module that doesn't exist yet means the default service. Any other load error is shown. */
async function loadOsService() {
  const rel = OS_MODULES[process.platform];
  if (!rel) return defaultService;
  const url = new URL(rel, import.meta.url);
  if (!fs.existsSync(fileURLToPath(url))) return defaultService;
  try {
    const mod = await import(url.href);
    return mod.createService();
  } catch (err) {
    if (err.code === "ERR_MODULE_NOT_FOUND") return defaultService;
    throw err;
  }
}

/**
 * The service this process should drive: the fake one when CLEARSPEC_SERVICE=fake, otherwise this OS's service
 * (win32 -> windows, darwin -> macos, linux -> linux), or the default when the OS has no module yet.
 */
export async function currentService() {
  if (process.env.CLEARSPEC_SERVICE === "fake") return fakeService;
  osService ??= loadOsService();
  return osService;
}
