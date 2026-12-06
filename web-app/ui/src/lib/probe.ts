import * as React from "react"
import { api } from "@/lib/api"
import { requestRefresh } from "@/lib/refresh"
import type { AgentInfo, Config } from "@/lib/types"

type Probe = { running: boolean; error: string; agents?: AgentInfo[] }

const IDLE: Probe = { running: false, error: "" }
const probes = new Map<string, Probe>()
const startedAt = new Map<string, number>()
const listeners = new Set<() => void>()

function set(deviceId: string, probe: Probe) {
  probes.set(deviceId, probe)
  listeners.forEach((l) => l())
}

/**
 * Asks a computer which agents it has and which models each offers. The Worker caches every answer as it arrives, and
 * each one triggers a refresh, so the picker fills in agent by agent. Does nothing while a probe is already running,
 * or when the last one started less than `maxAge` ms ago. With no `maxAge`, the computer also looks for its agents
 * afresh, so one installed a moment ago is found.
 */
export async function probeDevice(deviceId: string, maxAge = 0) {
  if (!deviceId || probes.get(deviceId)?.running) return
  if (Date.now() - (startedAt.get(deviceId) ?? 0) < maxAge) return
  startedAt.set(deviceId, Date.now())
  let agents = probes.get(deviceId)?.agents
  set(deviceId, { running: true, error: "", agents })
  try {
    const config = await api<Config>(`/api/connectors/${deviceId}/config`, maxAge ? {} : { fresh: true })
    agents = config.agents
    set(deviceId, { running: true, error: "", agents })
    const installed = config.agents.filter((a) => a.installed && a.id !== "custom")
    const results = await Promise.allSettled(
      installed.map((a) => api("/api/agent-info", { connectorId: deviceId, agentId: a.id }).then(requestRefresh)),
    )
    const failed = results.find((r) => r.status === "rejected")
    set(deviceId, { running: false, error: failed ? (failed.reason as Error).message : "", agents })
  } catch (e) {
    set(deviceId, { running: false, error: (e as Error).message, agents })
  }
  requestRefresh()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** Whether a computer is being asked about its agents right now, and why the last try failed. */
export function useProbe(deviceId: string): Probe {
  return React.useSyncExternalStore(subscribe, () => probes.get(deviceId) ?? IDLE)
}
