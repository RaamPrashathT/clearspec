# 15: Computer states in the web app

**What to build:** The web app shows each computer's real state and stops sending people to the terminal. The device picker shows Online, Reconnecting (dropped less than 2 minutes ago), Offline with last seen, Needs update (helper older than the Worker's minimum version, with the one command to fix it) or Removed. **Add a computer** shows `npm i -g clearspec` and `clearspec login` (with `--server` only off the default server). The offline text explains that it reconnects by itself. On each connect the service reports which of its environments' folders exist, and missing ones show "Folder not found on this computer". The hardcoded `clearspec@0.3` strings go away, and the glossary records clearspec's own terms.

Spec: [Web app](../spec.md#web-app)

**Blocked by:** 05, 06

**Status:** resolved

- [ ] Each of the five states appears in the device picker under the right conditions (Reconnecting and Needs update covered by tests).
- [ ] The Worker has a minimum helper version setting; `hello` carries the version and the picker compares them.
- [ ] Add a computer shows the two commands; no pairing code anywhere in the UI.
- [ ] `hello` includes `folders: [{ path, exists }]` for the device's environment folders; a missing folder shows "Folder not found on this computer" where the environment's folder is shown, and starting a chat there is blocked with that message.
- [ ] No hardcoded helper version strings remain in the UI or Worker.
- [ ] `GLOSSARY.md` gains Device, Environment, Folder, Chat and Run as clearspec uses them; the Release Console sample is moved or clearly marked as a sample.
- [ ] Checked in the running app: sleep a paired computer briefly → Reconnecting → Online; remove it → Removed.
