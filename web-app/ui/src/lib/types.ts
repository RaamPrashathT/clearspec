// Shapes shared with the Node server (src/server.mjs, src/session.mjs).

export type AgentInfo = {
  id: string
  name: string
  kind: "claude-sdk" | "copilot-sdk" | "acp"
  loginHint: string
  command: string | null
  installed: boolean
  /** Sign-in state, asked of the CLI itself. "unknown" when the CLI has no status command (Copilot). Absent from older helpers. */
  login?: "ok" | "needed" | "unknown"
}

export type Config = {
  hosted?: boolean
  server?: string
  skillDir: string
  defaultProject: string
  agents: AgentInfo[]
  claudeModels: { value: string; name: string; description: string }[]
  /** Dev only: the local CLI command for "Add a computer", or null. */
  cli?: string | null
  /** The server `clearspec login` uses without --server, or null. */
  defaultServer?: string | null
}

export type ModelOption = { value: string; name: string; description?: string; efforts?: string[] | null }

export type Limit = { label: string; percent: number; resetsAt: string | null }

export type ProbeInfo = {
  source?: string
  models: ModelOption[]
  currentModel?: string | null
  efforts?: string[] | null
  account?: { plan: string | null; organization: string | null; provider: string | null } | null
  agent?: { name?: string; title?: string; version?: string } | null
  limits: Limit[]
  /** A line to show under the idea box, e.g. "Copilot chooses the model for you". */
  note?: string
  error?: string
}

export type SessionSummary = {
  id: string
  agent: string
  agentName: string
  projectDir: string
  idea: string
  model: string
  budgetUsd: number | null
  state: string
  createdAt: string
  where?: string
  /** Folder name under .scratch/ for this run's spec. */
  slug?: string
  /** The skills that run each step. Absent from older helpers. */
  slots?: Slots | null
  /** The computer the run is on. Absent on older runs. */
  connectorId?: string
}

export type Question = {
  question: string
  /** Topic chip, up to 12 chars. "Ready" is the Write-the-spec gate. */
  header?: string
  /** The agent's recommended answer; accepting it is "yes". */
  recommended?: string
  multiSelect?: boolean
  /** 0 or 2-4. Absent means an open question. */
  options?: { label: string; description?: string; preview?: string }[]
}

export type OutputFile = { path: string; mtime: number }

export type Outputs = {
  type: "outputs"
  spec: OutputFile | null
  glossary: OutputFile | null
  adrs: OutputFile[]
  attachments: string[]
  /** Generated mockup pages; index is the screen list. null until rendered. */
  mockups: { index: string; pages: OutputFile[] } | null
  /** Cell specs at .scratch/<slug>/cells/*.md. Empty until the plan names them. */
  cells?: OutputFile[]
}

/** Answers to one round: question text to the answer, null when skipped. */
export type Answers = Record<string, string | string[] | null>

/** Everything needed to start a run, chosen on the setup page. Held in memory only. */
export type Pending = {
  agentId: string
  projectDir: string
  customCommand?: string
  /** Which computer runs it. */
  connectorId: string
  connectorName: string
}

// Raw events from the server's WebSocket.
export type ServerEvent = { seq?: number; at?: number; type: string; [k: string]: any }

export type Me = { uid: string; login: string; name: string; avatar: string; email?: string }

/** A computer signed in with `clearspec login`. */
export type Connector = {
  id: string
  name: string
  platform: string
  version: string
  cwd: string
  /** Socket open right now. */
  online: boolean
  /** What to show: online, reconnecting (dropped under two minutes ago), offline, or needs-update (helper too old). */
  state: "online" | "reconnecting" | "offline" | "needs-update"
  lastSeen: number
  createdAt: number
  /** Folders of its environments that the computer reported missing. */
  missingFolders: string[]
}

// ---------- skills (cli-app/src/skills-registry.mjs) ----------

export type SlotPhase = "interview" | "spec" | "mockups"

/** Which skill runs each step of a run. Sent as `slots` in POST /api/sessions. */
export type Slots = { interview: string; spec: string; addons: { skill: string; phase: SlotPhase }[] }

export type InstalledSkill = {
  name: string
  description: string
  dirs: string[]
  source: string | null
  commit: string | null
  /** "clearspec" when clearspec installed it as one of its defaults. */
  installedBy: string | null
}

export type SkillsList = { installed: InstalledSkill[]; bundled: string[]; defaults: Slots }

export type SkillHit = { source: string; skill: string; name: string; installs: number | null; description?: string; folder?: string; ref?: string }

export type SkillPreview = {
  source: string
  skill: string
  sha: string
  ref: string
  folder: string
  repo: { stars: number | null; license: string | null; pushedAt: string | null; description: string; archived: boolean }
  frontmatter: { name: string; description: string; license: string | null; disableModelInvocation: boolean; hooks: boolean }
  files: { path: string; size: number; flags: string[] }[]
  flags: { scripts: string[]; hooks: boolean; autoInvoke: boolean; symlinks: boolean }
  skillMd: string
  problems: string[]
}

// ---------- workspace: chats and environments (shapes in lib/workspace.tsx) ----------

export type ChatPage = { items: import("@/lib/workspace").Chat[]; next: string | null }

/** GET /api/chats/:id: the chat and its runs, oldest first. */
export type ChatDetail = { chat: import("@/lib/workspace").Chat; runs: SessionSummary[] }
