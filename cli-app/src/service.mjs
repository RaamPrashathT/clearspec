// `clearspec service install|status|uninstall`: keeps `clearspec connect` running after logon.
// Windows only for now: a Task Scheduler logon task. The connect loop itself restarts after network drops.
import { spawnSync } from "node:child_process";

const TASK = "clearspec-connect";

/**
 * @param {string|undefined} action "install" | "status" | "uninstall"
 * @param {{ entry: string }} opts entry: absolute path of the bin script (bin/clearspec.mjs)
 * @returns {number} exit code
 */
export function runService(action, { entry }) {
  if (process.platform !== "win32") {
    console.log("Background service isn't supported on this OS yet. Run `clearspec connect`.");
    return action === "status" ? 0 : 1;
  }
  const schtasks = (args, opts = {}) => spawnSync("schtasks", args, { encoding: "utf8", windowsHide: true, ...opts });

  if (action === "install") {
    const tr = `"${process.execPath}" "${entry}" connect`;
    const res = schtasks(["/Create", "/F", "/SC", "ONLOGON", "/RL", "LIMITED", "/TN", TASK, "/TR", tr], { stdio: "inherit" });
    if (res.status === 0) console.log(`Installed. clearspec connect will start at logon (task "${TASK}").`);
    else console.log(`Couldn't install the logon task (schtasks exit ${res.status}).`);
    return res.status ?? 1;
  }

  if (action === "status") {
    const res = schtasks(["/Query", "/TN", TASK], { stdio: "ignore" });
    console.log(res.status === 0 ? `Installed: clearspec connect starts at logon (task "${TASK}").` : "Not installed. Run `clearspec service install` to start it at logon.");
    return 0;
  }

  if (action === "uninstall") {
    const res = schtasks(["/Delete", "/F", "/TN", TASK], { stdio: "inherit" });
    if (res.status === 0) console.log("Removed the logon task.");
    else console.log(`Couldn't remove the logon task (schtasks exit ${res.status}). It may not be installed.`);
    return res.status ?? 1;
  }

  console.log("Usage: clearspec service install | status | uninstall");
  return 1;
}
