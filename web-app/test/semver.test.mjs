// Unit tests for the helper version compare. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import { compareVersions, isBelow, parseVersion } from "../worker/src/semver.ts"

test("parseVersion reads major.minor.patch and rejects anything else", () => {
  assert.deepEqual(parseVersion("0.3.0"), [0, 3, 0])
  assert.deepEqual(parseVersion("v1.10.2"), [1, 10, 2])
  assert.equal(parseVersion("0.3"), null)
  assert.equal(parseVersion("0.4.0-beta.1"), null)
  assert.equal(parseVersion(""), null)
})

test("compareVersions compares numerically, not as text", () => {
  assert.equal(compareVersions("0.10.0", "0.9.0"), 1)
  assert.equal(compareVersions("0.9.0", "0.10.0"), -1)
  assert.equal(compareVersions("1.0.0", "1.0.0"), 0)
  assert.equal(compareVersions("1.2.10", "1.2.9"), 1)
  assert.equal(compareVersions("2.0.0", "1.99.99"), 1)
  assert.equal(compareVersions("junk", "1.0.0"), null)
})

test("isBelow is true only for a lower version", () => {
  assert.equal(isBelow("0.3.0", "0.4.0"), true)
  assert.equal(isBelow("0.4.0", "0.4.0"), false)
  assert.equal(isBelow("0.4.1", "0.4.0"), false)
  assert.equal(isBelow("", "0.4.0"), false, "an unknown version is not reported as too old")
})
