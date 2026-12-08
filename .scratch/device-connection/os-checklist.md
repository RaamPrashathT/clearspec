# Background service: hands-on checklist

Run these by hand on a real computer. Nothing here has been run yet. Record results under `## Comments`.

## Windows

Windows 11, a normal (not admin) user. Use a terminal opened as that user. `<url>` is the clearspec web app.

1. **Sign in and install the task.**
   - Command: `npx clearspec login --server <url>`
   - Expect: the link and code flow as before, then "Connected. clearspec keeps this computer online in the background." No UAC prompt at any point.
2. **Check the task.**
   - Command: `schtasks /Query /TN clearspec /V /FO LIST`
   - Expect: Task To Run contains `wscript.exe` and `run-hidden.vbs`. Run As User is your account. Scheduled Task State is Enabled.
3. **Check the status.**
   - Command: `npx clearspec status`
   - Expect: `Service: running`, `Connection: connected`.
4. **No console window.**
   - Action: after login, look at the taskbar and screen.
   - Expect: no window or console belonging to node appears. `Get-Process node` (PowerShell) shows a node process with no main window title.
5. **Close the terminal.**
   - Action: close the terminal window, then open the web app.
   - Expect: the computer still shows as online in the web app.
6. **Log out and in.**
   - Action: sign out of Windows, sign back in.
   - Expect: within about 1 minute, `npx clearspec status` shows the service running and connected.
7. **Sleep overnight.**
   - Action: put the computer to sleep, wake it the next morning.
   - Expect: `npx clearspec logs` shows a reconnect after wake, and the web app shows online.
8. **Reboot.**
   - Action: restart Windows, sign in.
   - Expect: as in step 6.
9. **Switch Wi-Fi.**
   - Action: turn Wi-Fi off, wait 30 s, turn it on (or switch to another network).
   - Expect: within about 60 s, `npx clearspec logs` shows the connection drop and reconnect, and `npx clearspec status` says connected.
10. **Stop, start, restart.**
    - Commands: `npx clearspec stop`, then `npx clearspec start`, then `npx clearspec restart`.
    - Expect: "Service stopped.", then "Service started.", then "Service restarted.". Each time `npx clearspec status` agrees.
11. **Broken Node (optional).**
    - Action: back up `%USERPROFILE%\.clearspec\run-hidden.vbs`. Edit the node path in it to a file that does not exist. Run `npx clearspec status`.
    - Expect: `Service: broken` with "Service points at a Node that no longer exists, run `clearspec login` to repair". Restore the backup, or run `npx clearspec login --server <url>` to repair.
12. **Remove the computer in the web app.**
    - Action: Remove this computer in the web app.
    - Expect: the service stops. `schtasks /Query /TN clearspec` says "ERROR: The system cannot find the file specified." (The service removes its own task on revoke.)
13. **Log out.**
    - Command: `npx clearspec logout`
    - Expect: "Signed out on this computer." `schtasks /Query /TN clearspec` says the task cannot be found. `%USERPROFILE%\.clearspec\run-hidden.vbs` is gone.
14. **No admin at any step.** Across all steps, no UAC prompt appears.

## macOS

macOS 14 or later, a normal (not admin) user, Terminal opened as that user. `<url>` is the clearspec web app. Run this after a fresh install of Node and before any project is opened from Documents, Desktop or Downloads.

1. **Sign in and install the agent.**
   - Command: `npx clearspec login --server <url>`
   - Expect: before the link and code, two notices: macOS will show "Background item added" for clearspec, and macOS may ask for permission the first time clearspec opens a project in Documents, Desktop or Downloads. Then the usual flow, then "Connected. clearspec keeps this computer online in the background." No password prompt for an admin account at any step.
2. **Check the agent.**
   - Command: `launchctl print gui/$(id -u)/dev.clearspec.agent | grep -E "state|program|arguments|run at load"`
   - Expect: state is running. Arguments are the node path, the clearspec entry point and `daemon`. Run at load is true.
   - Command: `plutil -lint ~/Library/LaunchAgents/dev.clearspec.agent.plist`
   - Expect: "OK". The file is mode 644 (`ls -l`).
3. **Background item notice.**
   - Action: open System Settings, General, Login Items and Extensions.
   - Expect: clearspec (or node) appears under Allow in the Background section. No other items were added.
4. **Check the status.**
   - Command: `npx clearspec status`
   - Expect: `Service: running` and `Connection: connected`.
5. **No window, no Dock icon.**
   - Action: after login, close Terminal and look at the Dock.
   - Expect: no clearspec or node icon in the Dock and no window. `pgrep -fl "clearspec.mjs daemon"` lists the supervisor.
6. **Logs are clearspec's own.**
   - Command: `npx clearspec logs`
   - Expect: the lines the supervisor writes. Open Console.app and search for "clearspec": nothing from launchd appears, because the plist sends stdout and stderr to /dev/null.
7. **Close the terminal.**
   - Action: close the Terminal window, then open the web app.
   - Expect: the computer still shows as online in the web app.
8. **Kill the supervisor.**
   - Command: `kill $(pgrep -f "clearspec.mjs daemon" | head -1)`
   - Expect: within about 15 s (launchd's throttle), `npx clearspec status` shows the service running and connected again. `npx clearspec logs` shows the restart.
9. **Log out and in.**
   - Action: choose Log Out from the Apple menu, sign back in.
   - Expect: within about 1 minute, `npx clearspec status` shows the service running and connected.
10. **Sleep overnight.**
    - Action: put the computer to sleep, wake it the next morning.
    - Expect: `npx clearspec logs` shows a reconnect after wake, and the web app shows online.
11. **Reboot.**
    - Action: restart macOS, sign in.
    - Expect: as in step 9.
12. **Switch Wi-Fi.**
    - Action: turn Wi-Fi off, wait 30 s, turn it on (or switch to another network).
    - Expect: within about 60 s, `npx clearspec logs` shows the connection drop and reconnect, and `npx clearspec status` says connected.
13. **Stop, start, restart.**
    - Commands: `npx clearspec stop`, then `npx clearspec status`, then `npx clearspec start`, then `npx clearspec restart`.
    - Expect: "Service stopped.", then status shows the service not running (stopped). `launchctl print gui/$(id -u)/dev.clearspec.agent` reports that the service cannot be found (it is unloaded, so KeepAlive does not restart it). Then "Service started.", then "Service restarted.", and `status` agrees each time.
14. **Documents permission.**
    - Action: open a project in ~/Documents with `npx clearspec` (or from the web app) and start a run.
    - Expect: macOS may ask whether node can access Documents. If allowed, the run works. If denied, the run reports the error and the service stays connected.
15. **Broken Node.**
    - Action: back up `~/Library/LaunchAgents/dev.clearspec.agent.plist`. Edit the first ProgramArguments string to a path that does not exist. Run `npx clearspec status`.
    - Expect: `Service: broken` with "Service points at a Node that no longer exists, run `clearspec login` to repair". Restore the backup, or run `npx clearspec login --server <url>` to repair.
16. **Remove the computer in the web app.**
    - Action: remove this computer in the web app.
    - Expect: the service stops and does not reconnect. (Known gap: the supervisor does not yet remove its own agent on revoke, so this step fails until it does.)
17. **Log out.**
    - Command: `npx clearspec logout`
    - Expect: "Signed out on this computer." `launchctl print gui/$(id -u)/dev.clearspec.agent` reports the service cannot be found, and `~/Library/LaunchAgents/dev.clearspec.agent.plist` is gone.
18. **No admin at any step.** Across all steps, no administrator password prompt appears.

## Linux

Ubuntu LTS (current), a normal (not root) user with a desktop session. Use a terminal opened as that user. `<url>` is the clearspec web app. Step 9 needs a machine you can reboot, with nobody logged in afterwards.

1. **Sign in, install the unit, answer the linger question.**
   - Command: `npx clearspec login --server <url>`
   - Expect: the usual flow. Because a desktop session has a display, the question "Keep clearspec running when you're logged out? [y/N]" appears; answer y. Then "Linger is on: clearspec keeps running when you're logged out." and "Connected. clearspec keeps this computer online in the background." No sudo prompt.
2. **Check the unit.**
   - Command: `systemctl --user status clearspec.service`
   - Expect: active (running). `systemctl --user cat clearspec.service` shows `Restart=always`, `RestartSec=5`, `WantedBy=default.target`, and `ExecStart` with the node path and the clearspec entry point.
   - Command: `systemd-analyze verify ~/.config/systemd/user/clearspec.service`
   - Expect: no errors.
3. **Check linger.**
   - Command: `loginctl show-user "$USER" -p Linger`
   - Expect: `Linger=yes`.
4. **Check the status.**
   - Command: `npx clearspec status`
   - Expect: `Service: running` and `Connection: connected`.
5. **Close the terminal.**
   - Action: close the terminal window, then open the web app.
   - Expect: the computer still shows as online in the web app.
6. **Kill the supervisor.**
   - Command: `kill $(pgrep -f "clearspec.mjs daemon" | head -1)`
   - Expect: within about 10 s (RestartSec=5), `npx clearspec status` shows the service running and connected again.
7. **Log out and in.**
   - Action: log out of the desktop and log back in.
   - Expect: within about 1 minute, `npx clearspec status` shows the service running and connected.
8. **Sleep overnight.**
   - Action: suspend the computer, wake it the next morning.
   - Expect: `npx clearspec logs` shows a reconnect after wake, and the web app shows online.
9. **Reboot with linger on and nobody logged in.**
   - Action: log out of the desktop, do not log in again, reboot the machine (or reboot and leave the login screen alone). Wait 2 minutes, then check from another computer or the web app.
   - Expect: the computer shows as online in the web app with nobody logged in. After you log in, `npx clearspec status` shows connected.
10. **Switch networks.**
    - Action: turn Wi-Fi off, wait 30 s, turn it on (or switch to another network).
    - Expect: within about 60 s, `npx clearspec logs` shows the connection drop and reconnect, and `npx clearspec status` says connected.
11. **Stop, start, restart.**
    - Commands: `npx clearspec stop`, then `systemctl --user is-active clearspec.service`, then `npx clearspec start`, then `npx clearspec restart`.
    - Expect: "Service stopped.", then the unit is `inactive` and stays so (Restart=always does not restart a unit stopped with systemctl). Then "Service started.", then "Service restarted.", and `status` agrees each time.
12. **Linger answered no.**
    - Action: run `npx clearspec logout`, then `npx clearspec login --server <url> --no-linger`.
    - Expect: no question is asked. Then "clearspec stops when you log out. To keep it running then, run: sudo loginctl enable-linger <user>". `loginctl show-user "$USER" -p Linger` shows `Linger=no`.
13. **No user systemd.**
    - Action: in a container or a shell where `systemctl --user show-environment` fails (for example `XDG_RUNTIME_DIR=/nonexistent npx clearspec login --server <url>` on a machine without a user bus), or use a container with no systemd.
    - Expect: "This system has no user service manager (systemd --user). Run `clearspec daemon` in a terminal (or under your own process manager) to stay connected." Login still signs in, and nothing is written to `~/.config/systemd/user`.
14. **Broken Node.**
    - Action: back up `~/.config/systemd/user/clearspec.service`. Edit the ExecStart node path to a file that does not exist, then `systemctl --user daemon-reload`. Run `npx clearspec status`.
    - Expect: `Service: broken` with "Service points at a Node that no longer exists, run `clearspec login` to repair". Restore the backup and reload, or run `npx clearspec login --server <url>` to repair.
15. **Remove the computer in the web app.**
    - Action: remove this computer in the web app.
    - Expect: the service stops and does not reconnect. (Known gap: the supervisor does not yet remove its own unit on revoke, so this step fails until it does.)
16. **Log out.**
    - Command: `npx clearspec logout`
    - Expect: "Signed out on this computer." `systemctl --user status clearspec.service` reports the unit could not be found, and `~/.config/systemd/user/clearspec.service` is gone. Linger is unchanged (`loginctl show-user "$USER" -p Linger`).
17. **No root at any step.** Across all steps, no sudo prompt appears, except the manual command in step 12 if you run it.

## Comments

### Windows 11, 2026-12-07 (run by Claude against the local dev server, with a temporary `CLEARSPEC_HOME`, so the task was named `clearspec-<hash>`)

- 1–5 pass. `login` installed the task with no admin prompt, the service started hidden and printed "Connected.", `status` showed it running and connected, and it stayed connected after `login` exited.
- 10 passes. `stop` and `start` both work through the task.
- 12 passes. Removing the computer in the web app made the service remove its own task, its launcher, `device.json` and the key in Credential Manager, then exit. No processes were left.
- 13 passes. On the first install, `logout` removed the task.
- 14 passes. No UAC prompt at any step.
- 6–9 not run: log off and on, overnight sleep, reboot and Wi-Fi switch need you at the machine.
- 11 not run.
- **Found and fixed:** the launcher was first written to `%LOCALAPPDATA%\clearspec\`. Windows silently redirects AppData writes from inside a packaged (MSIX) app, here the Claude desktop app, into that app's private folder. So the task couldn't see the file, and wscript showed a "Can not find script file" dialog. The launcher now lives in `~/.clearspec\`, and wscript runs with `//B` so a script error never shows a dialog.
- macOS and Linux sections: not run (no such machine here). Their modules are tested only with fake runners and fixture files.
