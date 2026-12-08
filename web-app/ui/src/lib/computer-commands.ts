import * as React from "react"
import { api } from "@/lib/api"
import type { Config } from "@/lib/types"

/**
 * The login command for a computer: `clearspec login`, with `--server <origin>` only when this origin isn't the default
 * server. `prefix` is the command in dev (`node "<path>"`), else `clearspec`.
 */
export function loginCommand(origin: string, defaultServer: string | null | undefined, prefix = "clearspec"): string {
  return defaultServer === origin ? `${prefix} login` : `${prefix} login --server ${origin}`
}

/** The server config the computer commands need. Null until it has loaded (or when it can't be loaded). */
export function useServerConfig(): Config | null {
  const [config, setConfig] = React.useState<Config | null>(null)
  React.useEffect(() => {
    let alive = true
    api<Config>("/api/config").then((c) => { if (alive) setConfig(c) }).catch(() => {})
    return () => { alive = false }
  }, [])
  return config
}
