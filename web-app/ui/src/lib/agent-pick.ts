import type { Config } from "@/lib/types"
import type { AgentCaps, DeviceCaps } from "@/lib/workspace"

/** A device's agents in the app's usual order (Claude Code first), not the order they happened to answer in. */
export function inConfigOrder(caps: DeviceCaps | null, config: Config): AgentCaps[] {
  const at = (id: string) => { const i = config.agents.findIndex((a) => a.id === id); return i < 0 ? config.agents.length : i }
  return [...(caps?.agents ?? [])].sort((a, b) => at(a.id) - at(b.id))
}

/** What a chat or draft will use: the agent, its model, and the effort ("" = the model's default). */
export type AgentPick = { agentId: string; model: string; effort: string }

/** A pick after checking it against the device: what will actually be used, and why it differs (if it does). */
export type Resolved = AgentPick & { agentName: string; modelName: string; note: string; ready: boolean }

/** Whether an agent can run right now: it answered, and it isn't signed out. */
export const usable = (a?: AgentCaps) => Boolean(a && a.available && a.signedIn !== false)

/** The model's display name on a device, or the raw id when the device hasn't reported it. */
export function modelLabelOf(caps: DeviceCaps | null, agentId: string, model: string): string {
  const m = caps?.agents.find((a) => a.id === agentId)?.models.find((x) => x.id === model)
  return m?.label ?? (model || "Default model")
}

/**
 * Checks a pick against what the device can run. Uses the cached capabilities when they are known; before that, the
 * agent list from the config, so a send is never held up by the probe. A model the device doesn't have falls back to
 * the agent's default, and the note says so. While the device is still being asked (`checking`), an agent that hasn't
 * answered yet is not treated as missing.
 */
export function resolvePick(pick: AgentPick, caps: DeviceCaps | null, config: Config, device: string, checking = false): Resolved {
  const agents = inConfigOrder(caps, config)
  if (!agents.length || (checking && !agents.some((a) => a.id === (pick.agentId || config.agents[0]?.id)))) {
    const cfg = config.agents.find((a) => a.id === pick.agentId) ?? config.agents.find((a) => a.installed) ?? config.agents[0]
    return { agentId: cfg?.id ?? pick.agentId, model: pick.model, effort: pick.effort, agentName: cfg?.name ?? "Agent", modelName: pick.model, note: "", ready: Boolean(cfg) }
  }
  const chosen = agents.find((a) => a.id === pick.agentId)
  let agent: AgentCaps | undefined = usable(chosen) ? chosen : undefined
  let note = ""
  if (pick.agentId && !usable(chosen)) {
    const fallback = agents.find(usable)
    if (fallback) note = `${chosen?.name ?? "That agent"} isn't ready on ${device}; using ${fallback.name}.`
    agent = fallback
  }
  if (!agent) agent = agents.find(usable)
  if (!agent) {
    return { agentId: pick.agentId, model: "", effort: "", agentName: chosen?.name ?? "Agent", modelName: "", note: `No agent is signed in on ${device}.`, ready: false }
  }
  const sameAgent = agent === chosen
  const has = (id: string) => agent!.models.some((m) => m.id === id)
  let model: string
  if (sameAgent && pick.model && has(pick.model)) model = pick.model
  else {
    model = agent.defaultModel && has(agent.defaultModel) ? agent.defaultModel : (agent.models[0]?.id ?? "")
    if (sameAgent && pick.model) note = `${modelLabelOf(caps, agent.id, pick.model)} isn't available on ${device}; using ${modelLabelOf(caps, agent.id, model)}.`
  }
  const m = agent.models.find((x) => x.id === model)
  const effort = m?.efforts?.includes(pick.effort) ? pick.effort : ""
  return { agentId: agent.id, model, effort, agentName: agent.name, modelName: m?.label ?? model, note, ready: true }
}
