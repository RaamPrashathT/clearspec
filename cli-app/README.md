# clearspec (helper)

The small program that lets the clearspec web app use the coding agents on your computer. It is not a local copy of the app: there is no UI here. Sign this computer in once, then keep it connected:

```bash
npx -y clearspec@0.2 login --server https://<your-clearspec-worker>
```

`login` prints a link and an 8-character code. Open the link in the browser where you are signed in to clearspec, enter the code, and click Allow. Then keep the daemon running in a terminal while you use the web app:

```bash
npx -y clearspec@0.2 daemon
```

Runs started in the web app then run here, with the agent logins you already have. Nothing is installed globally. Needs Node 20+. `logout` signs this computer out. Sign-in keeps a private key in `~/.clearspec/device.key` (readable only by you) and the device record in `~/.clearspec/device.json`; set `CLEARSPEC_HOME` to use another folder.

Agents: Claude Code (Claude Agent SDK), Codex, GitHub Copilot CLI, Cursor Agent, Gemini CLI, OpenCode, or any ACP agent. The registry is `src/agents.mjs`.

GitHub Copilot runs through the official `@github/copilot-sdk`, which bundles its own Copilot runtime (about 190 MB per platform, downloaded once by npm; it is an optional dependency). It signs in with your existing GitHub CLI or Copilot login, lists the models and plan tiers your account has, and takes questions natively. If the SDK can't be installed, the helper falls back to the Copilot CLI over ACP when `copilot` is on your PATH.

## How it works

```
web app ⇄ Cloudflare Worker (Durable Objects) ⇄ outbound WebSocket ⇄ clearspec daemon ⇄ agent CLI
```

`src/device.mjs` holds this computer's key and signs in for short-lived access tokens. `src/login.mjs` is `login` and `logout`. `src/remote.mjs` runs the `daemon`: it holds the WebSocket and starts runs. `src/server.mjs` is a headless engine on 127.0.0.1 (random port, one-time token). `src/adapters/` drives Claude (SDK) or any ACP agent (JSON-RPC over stdio). `src/mcp-bridge.mjs` gives ACP agents an `ask_user` tool so questions reach the web UI.

## Develop

```bash
npm install
npm test            # engine smoke test against a mock ACP agent
npm run sync-skill  # copy ../skill into this package before packing
npm publish         # prepack syncs the skill and checks the tarball
```
