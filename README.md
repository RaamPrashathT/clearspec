# clearspec

Turn an idea into a spec a coding agent can build from. clearspec conducts Matt Pocock's skills, copied in unedited: a one-time repo setup, a relentless grilling interview, a written spec, then optional UI mockups drawn with clearspec's own kit.

It is a **skill first** and a web app second.

For a product tour and demo runbook, see the [ClearSpec product showcase](docs/product-showcase.md). The [project reference](docs/project-reference.md) covers the architecture, artifacts and verification.

```
skills/clearspec/  the clearspec skill: the conductor SKILL.md and vendor/ (the Pocock skills it runs)
cli-app/    the `clearspec` npm package: the helper behind `npx clearspec connect`
web-app/    the hosted app: React UI + Cloudflare Worker with Durable Objects
```

## 1. The skill (Claude Code)

Install it into a project with `npx skills add RaamPrashathT/clearspec`, or copy `skills/clearspec/` into `.claude/skills/clearspec/` by hand, then run `/clearspec "an app for roommates to split shared bills"`. It writes:

```
.claude/skills/, .agents/skills/   clearspec + the Pocock skills it runs (and to-tickets), recorded in skills-lock.json
docs/agents/              setup output (once per repo): issue tracker = local markdown, domain docs layout
GLOSSARY.md, docs/adr/    terms and decisions, written while grilling (shared across features)
.scratch/<slug>/spec.md   the spec
.scratch/<slug>/attachments/   files you attached to the idea or an answer
.scratch/<slug>/mockups/   UI mockups, if you ask for them: src/*.oui and the generated pages
```

Mockups are written in OpenUI Lang and rendered by `skills/clearspec/scripts/mockup/oui.mjs` (built from `skills/clearspec/build/`), which uses the renderer in `scripts/wireframe/`.

## 2. The web app

Sign in with GitHub, pair your computer, pick an agent (Claude Code, Codex, GitHub Copilot CLI or Cursor Agent), describe the idea, attach files if you have them, answer each round of questions in the browser, and watch the glossary, decisions, spec and mockups appear.

```
browser ⇄ Worker + Durable Objects ⇄ outbound WebSocket ⇄ `clearspec connect` (your computer) ⇄ agent CLI
```

Agents run on **your** computer with **your** logins. No API key, nothing installed globally: the web app shows one command (`npx -y clearspec@0.2 connect <code> --server <url>`) and you run it once.

- Setup, deploy and GitHub OAuth steps: [web-app/README.md](web-app/README.md)
- The helper: [cli-app/README.md](cli-app/README.md)

## Develop

```bash
cd cli-app && npm install && npm test          # engine against a mock ACP agent
cd web-app && npm install && npm --prefix ui install
cp .dev.vars.example .dev.vars && npm run dev   # http://127.0.0.1:8787, no login in dev mode (MODE=dev)
node test/e2e.mjs http://127.0.0.1:8787         # with the dev server running
```

## License

MIT
