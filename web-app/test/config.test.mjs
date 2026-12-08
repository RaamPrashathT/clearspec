// Unit tests for the Worker's startup config and request-origin helpers. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import { configProblem, isLocalHost, recentSignIn, sameOrigin } from "../worker/src/config.ts"

const S32 = "a".repeat(32)
const prodEnv = () => ({
  MODE: "prod",
  GITHUB_CLIENT_ID: "client-id",
  GITHUB_CLIENT_SECRET: S32,
  SESSION_SECRET: S32,
  DEVICE_TOKEN_SECRET: S32,
  DEVICE_FP_SECRET: S32,
})

test("missing MODE is a configuration error", () => {
  assert.equal(configProblem({}), "Server misconfigured: MODE must be prod or dev")
})

test("MODE with the wrong case is a configuration error", () => {
  assert.equal(configProblem({ MODE: "Prod" }), "Server misconfigured: MODE must be prod or dev")
})

test("MODE=dev needs no secrets", () => {
  assert.equal(configProblem({ MODE: "dev" }), null)
})

test("MODE=prod with all secrets is ok", () => {
  assert.equal(configProblem(prodEnv()), null)
})

for (const name of ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET", "DEVICE_TOKEN_SECRET", "DEVICE_FP_SECRET"]) {
  test(`MODE=prod names ${name} when it is missing`, () => {
    const env = prodEnv()
    delete env[name]
    const problem = configProblem(env)
    assert.ok(problem, "expected a problem")
    assert.match(problem, /^Server misconfigured: missing or too short: /)
    assert.ok(problem.split(": ").pop().split(", ").includes(name), problem)
  })
}

test("MODE=prod rejects a 31-character secret", () => {
  const env = prodEnv()
  env.DEVICE_FP_SECRET = "a".repeat(31)
  assert.equal(configProblem(env), "Server misconfigured: missing or too short: DEVICE_FP_SECRET")
})

test("isLocalHost accepts loopback hosts and rejects others", () => {
  assert.equal(isLocalHost(new URL("http://localhost:8787/")), true)
  assert.equal(isLocalHost(new URL("http://127.0.0.1:8787/")), true)
  assert.equal(isLocalHost(new URL("http://[::1]:8787/")), true)
  assert.equal(isLocalHost(new URL("https://example.com/")), false)
})

test("sameOrigin is true only for a matching Origin header", () => {
  const url = new URL("https://app.example.com/api/x")
  const withOrigin = (origin) => new Request(url, { method: "POST", headers: { origin } })
  assert.equal(sameOrigin(withOrigin("https://app.example.com"), url), true)
  assert.equal(sameOrigin(withOrigin("https://evil.example.net"), url), false)
  assert.equal(sameOrigin(new Request(url, { method: "POST" }), url), false)
})

test("recentSignIn accepts a fresh sign-in", () => {
  const now = 1_000_000_000_000
  assert.equal(recentSignIn(now - 60_000, 300_000, now), true)
})

test("recentSignIn rejects an old sign-in", () => {
  const now = 1_000_000_000_000
  assert.equal(recentSignIn(now - 600_000, 300_000, now), false)
})

test("recentSignIn rejects a non-number", () => {
  assert.equal(recentSignIn(undefined, 300_000), false)
  assert.equal(recentSignIn("123", 300_000), false)
})

test("recentSignIn rejects a sign-in in the future", () => {
  const now = 1_000_000_000_000
  assert.equal(recentSignIn(now + 120_000, 300_000, now), false)
  assert.equal(recentSignIn(now + 30_000, 300_000, now), true)
})
