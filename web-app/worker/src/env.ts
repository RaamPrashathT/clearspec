export interface Env {
  ASSETS: Fetcher
  USER_HUB: DurableObjectNamespace
  RUN: DurableObjectNamespace
  DEVICE_AUTH: DurableObjectNamespace
  /** GitHub OAuth app client id (public). */
  GITHUB_CLIENT_ID: string
  /** Secret: GitHub OAuth app client secret. */
  GITHUB_CLIENT_SECRET: string
  /** Secret: signs session cookies. */
  SESSION_SECRET: string
  /** "prod" requires GitHub sign-in. "dev" skips login for localhost only. Anything else (or unset) is a
   *  configuration error and every request answers 500. wrangler.jsonc sets "prod"; .dev.vars sets MODE=dev locally. */
  MODE?: string
  /** Secret: signs device tokens. At least 32 characters in prod. */
  DEVICE_TOKEN_SECRET?: string
  /** Secret: keys device fingerprints. At least 32 characters in prod. */
  DEVICE_FP_SECRET?: string
  /** "off" turns the sign-in rate limits off (limits.ts). Optional; tests use it. Unset = limits on. */
  RATE_LIMITS?: string
  /** Milliseconds between re-checks of open computer connections. Optional; default 6 hours. Tests can shorten it. */
  REAUTH_INTERVAL_MS?: string
  /** Dev mode only: absolute path to a local checkout's cli-app/bin/clearspec.mjs. When set, "Add a computer" shows
   *  `node "<path>" connect …` so a local run uses this checkout's skill instead of the published npm package. */
  CLEARSPEC_CLI?: string
  /** Optional. The lowest helper version the Worker accepts without asking for an update ("0.4.0"). Unset = no minimum. */
  MIN_HELPER_VERSION?: string
  /** Optional. The server a computer signs in to by default (its origin, e.g. "https://clearspec.example"). Add a computer then
   *  leaves out `--server`. Unset = none, so the commands always name the server. */
  DEFAULT_SERVER?: string
}

export type User = { uid: string; login: string; name: string; avatar: string; email?: string; iat?: number }
