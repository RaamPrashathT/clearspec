export interface Env {
  ASSETS: Fetcher
  USER_HUB: DurableObjectNamespace
  RUN: DurableObjectNamespace
  PAIRING: DurableObjectNamespace
  /** GitHub OAuth app client id (public). */
  GITHUB_CLIENT_ID: string
  /** Secret: GitHub OAuth app client secret. */
  GITHUB_CLIENT_SECRET: string
  /** Secret: signs session cookies. */
  SESSION_SECRET: string
  /** "prod" requires GitHub sign-in. Anything else (unset, "dev") is dev mode: no login, everyone is the dev user.
   *  wrangler.jsonc sets "prod" for deploys; .dev.vars overrides it with MODE=dev locally. */
  MODE?: string
}

export type User = { uid: string; login: string; name: string; avatar: string }
