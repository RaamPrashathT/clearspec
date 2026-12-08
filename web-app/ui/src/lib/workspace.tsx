import * as React from "react"
import type { Connector } from "@/lib/types"

/** A saved place to work: agent defaults plus one folder per device. */
export type Environment = {
  id: string
  name: string
  agentId: string
  model: string
  effort: string
  targets: Record<string, string> // deviceId → folder
  icon?: string // sidebar section icon; "" or missing = folder
  createdAt: number
}

/** What the sidebar lists. id = the first run's id. Needs you = status "waiting". */
export type Chat = {
  id: string
  title: string
  envId: string | null
  deviceId: string
  agentId: string
  agentName: string
  model: string
  projectDir: string
  status: string
  lastActivity: number
  archived: boolean
  pinned: boolean
  icon: string // "" = none
  unread: boolean // finished since it was last opened
  runIds: string[]
}

export type AgentCaps = {
  id: string
  name: string
  available: boolean
  signedIn?: boolean
  models: { id: string; label: string; efforts?: string[] }[]
  defaultModel?: string
}
export type DeviceCaps = { agents: AgentCaps[]; at: number }

/** Shared between the shell (sidebar, device picker, routes) and the center (new chat, chat view). */
export type Workspace = {
  devices: Connector[] | null // null = not loaded yet
  devicesStale: boolean // last refresh failed; list kept
  deviceId: string // selected device for new work
  setDeviceId: (id: string) => void
  environments: Environment[]
  envsLoaded: boolean // false until the environments have been asked for once
  envId: string | null // selected environment for new work
  setEnvId: (id: string | null) => void
  saveEnvironment: (e: Partial<Environment> & { name: string }) => Promise<Environment>
  /** Folder for the selected env on the selected device, or "" when it needs one. */
  target: string
  /** The folder is one the selected computer reported missing: no new chat can start there. */
  targetMissing: boolean
  caps: DeviceCaps | null // cached capabilities of the selected device
  refreshCaps: () => void
  refreshChats: () => void
  openChat: (chatId: string) => void
  newChat: () => void
  /** Opens the device menu's "Choose folder" for the selected env + device. */
  chooseFolder: () => void
  /** Why the last Choose folder failed. Empty when it did not. */
  folderError?: string
}

export const WorkspaceContext = React.createContext<Workspace | null>(null)

export function useWorkspace(): Workspace {
  const ws = React.useContext(WorkspaceContext)
  if (!ws) throw new Error("useWorkspace outside WorkspaceContext")
  return ws
}
