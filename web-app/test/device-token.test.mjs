// Unit tests for device access tokens and fingerprint hashes. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import { ACCESS_TTL_MS, fpHash, signAccess, verifyAccess } from "../worker/src/device-token.ts"

const S32 = "a".repeat(32)
const env = { MODE: "prod", DEVICE_TOKEN_SECRET: S32, DEVICE_FP_SECRET: "b".repeat(32), SESSION_SECRET: "c".repeat(32) }
const who = { uid: "123", deviceId: "a1b2c3d4e5" }
const FP = "x".repeat(43)

test("an access token verifies back to its user and device", async () => {
  const { access, exp } = await signAccess(env, who)
  assert.match(access, /^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  assert.equal(exp - Date.now() > ACCESS_TTL_MS - 5000, true)
  assert.deepEqual(await verifyAccess(env, access), who)
})

test("a tampered payload is rejected", async () => {
  const { access } = await signAccess(env, who)
  const [v, payload, mac] = access.split(".")
  const forged = Buffer.from(JSON.stringify({ uid: "999", deviceId: who.deviceId, exp: Date.now() + 60_000 })).toString("base64url")
  assert.equal(await verifyAccess(env, `${v}.${forged}.${mac}`), null)
  assert.notEqual(forged, payload)
})

test("a token from another secret is rejected", async () => {
  const { access } = await signAccess(env, who)
  assert.equal(await verifyAccess({ ...env, DEVICE_TOKEN_SECRET: "z".repeat(32) }, access), null)
})

test("an expired token is rejected", async () => {
  const past = Date.now() - ACCESS_TTL_MS - 60_000
  const { access } = await signAccess(env, who, past)
  assert.equal(await verifyAccess(env, access), null)
})

test("garbage is rejected", async () => {
  assert.equal(await verifyAccess(env, ""), null)
  assert.equal(await verifyAccess(env, "v2.a.b"), null)
  assert.equal(await verifyAccess(env, "v1.%%%.%%%"), null)
})

test("the fingerprint hash is stable for one user and differs across users", async () => {
  const a = await fpHash(env, "123", FP)
  assert.equal(a, await fpHash(env, "123", FP))
  assert.notEqual(a, await fpHash(env, "124", FP))
  assert.notEqual(a, await fpHash(env, "123", "y".repeat(43)))
})

test("the same machine fingerprint under two users gives two different hashes", async () => {
  // Matching for re-adding is per user; a hash that could be compared across users would link them.
  assert.notEqual(await fpHash(env, "1001", FP), await fpHash(env, "1002", FP))
})

test("dev mode derives the token secret from SESSION_SECRET when none is set", async () => {
  const dev = { MODE: "dev", SESSION_SECRET: S32 }
  const { access } = await signAccess(dev, who)
  assert.deepEqual(await verifyAccess(dev, access), who)
  assert.equal(await verifyAccess({ MODE: "dev", SESSION_SECRET: "d".repeat(32) }, access), null)
})
