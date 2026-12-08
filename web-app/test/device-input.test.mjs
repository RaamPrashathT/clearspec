// Unit tests for the device sign-in input checks and the PKCE check. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import crypto from "node:crypto"
import { authorizeFields, callbackUrl, deviceFields, parsePort, pkceMatches } from "../worker/src/device-input.ts"

const b64 = (buf) => Buffer.from(buf).toString("base64url")
const PUB = b64(crypto.randomBytes(32))
const KEY = b64(crypto.randomBytes(32))
const base = () => ({ port: "8123", state: KEY, challenge: KEY, pub: PUB, name: "box", platform: "win32-x64", fp: KEY, version: "0.3.0" })

test("parsePort accepts 1024 to 65535 and nothing else", () => {
  assert.equal(parsePort("1024"), 1024)
  assert.equal(parsePort("65535"), 65535)
  for (const bad of ["1023", "80", "65536", "0", "-1", "8080x", "", undefined, "1e3", " 8080"]) assert.equal(parsePort(bad), null, String(bad))
})

test("authorizeFields accepts a complete request", () => {
  const f = authorizeFields(base())
  assert.equal(f.port, 8123)
  assert.equal(f.state, KEY)
  assert.equal(f.name, "box")
})

test("authorizeFields rejects a bad port, state or challenge", () => {
  assert.equal(authorizeFields({ ...base(), port: "80" }), null)
  assert.equal(authorizeFields({ ...base(), state: "short" }), null)
  assert.equal(authorizeFields({ ...base(), challenge: KEY + "A" }), null)
  assert.equal(authorizeFields({ ...base(), state: undefined }), null)
})

test("authorizeFields applies the device limits (name, platform, fp, version, pub)", () => {
  assert.equal(authorizeFields({ ...base(), name: "   " }), null)
  assert.equal(authorizeFields({ ...base(), name: "x".repeat(81) }), null)
  assert.equal(authorizeFields({ ...base(), platform: "Win32" }), null)
  assert.equal(authorizeFields({ ...base(), fp: "x" }), null)
  assert.equal(authorizeFields({ ...base(), version: "v".repeat(21) }), null)
  assert.equal(authorizeFields({ ...base(), pub: PUB + "A" }), null)
})

test("deviceFields trims the name", () => {
  assert.equal(deviceFields({ ...base(), name: "  box  " }).name, "box")
})

test("pkceMatches is true only for the verifier that made the challenge", async () => {
  const verifier = b64(crypto.randomBytes(32))
  const challenge = b64(crypto.createHash("sha256").update(verifier).digest())
  assert.equal(await pkceMatches(verifier, challenge), true)
  assert.equal(await pkceMatches(verifier + "x", challenge), false)
  assert.equal(await pkceMatches(verifier, KEY), false)
})

test("callbackUrl only ever points at 127.0.0.1 on the given port", () => {
  const url = new URL(callbackUrl(9000, { code: "abc", state: "s1" }))
  assert.equal(url.origin, "http://127.0.0.1:9000")
  assert.equal(url.pathname, "/callback")
  assert.equal(url.searchParams.get("code"), "abc")
  assert.equal(url.searchParams.get("state"), "s1")
})

test("each signed purpose has its own first line, and the CLI builds the same text", async () => {
  const { signedMessage, REAUTH_ANSWER_MS, REAUTH_DEFAULT_MS } = await import("../worker/src/device-input.ts")
  const cli = await import("../../cli-app/src/device.mjs")
  const args = ["https://app.example", "a1b2c3d4e5", "NONCE"]
  assert.equal(signedMessage("session", ...args), "clearspec-device-v1\nhttps://app.example\na1b2c3d4e5\nNONCE")
  assert.equal(signedMessage("revoke", ...args), "clearspec-revoke-v1\nhttps://app.example\na1b2c3d4e5\nNONCE")
  assert.equal(signedMessage("reauth", ...args), "clearspec-reauth-v1\nhttps://app.example\na1b2c3d4e5\nNONCE")
  for (const purpose of ["session", "revoke", "reauth"]) {
    assert.equal(cli.signedMessage(purpose, "https://app.example/some/path", "a1b2c3d4e5", "NONCE"), signedMessage(purpose, ...args), `CLI and Worker differ for ${purpose}`)
  }
  assert.equal(REAUTH_ANSWER_MS, 30_000)
  assert.equal(REAUTH_DEFAULT_MS, 6 * 60 * 60_000)
})

test("REAUTH_INTERVAL_MS is a positive number of milliseconds, else six hours", async () => {
  const { reauthIntervalMs, REAUTH_DEFAULT_MS } = await import("../worker/src/device-input.ts")
  assert.equal(reauthIntervalMs(undefined), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs(""), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs("   "), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs("abc"), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs("0"), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs("-5"), REAUTH_DEFAULT_MS)
  assert.equal(reauthIntervalMs("5000"), 5000)
  assert.equal(reauthIntervalMs("1.5"), 1.5)
})
