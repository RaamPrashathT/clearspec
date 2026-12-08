// Unit tests for the computer states in the web app. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import { deviceState } from "../worker/src/device-state.ts"

const NOW = 1_000_000_000_000
const base = { online: false, lastSeen: NOW, version: "0.4.0", now: NOW, minVersion: null }

test("an open socket is online", () => {
  assert.equal(deviceState({ ...base, online: true }), "online")
})

test("a dropped connection is reconnecting for under two minutes", () => {
  assert.equal(deviceState({ ...base, lastSeen: NOW - 119_000 }), "reconnecting")
  assert.equal(deviceState({ ...base, lastSeen: NOW - 1 }), "reconnecting")
})

test("a dropped connection is offline from two minutes on", () => {
  assert.equal(deviceState({ ...base, lastSeen: NOW - 120_000 }), "offline")
  assert.equal(deviceState({ ...base, lastSeen: NOW - 121_000 }), "offline")
  assert.equal(deviceState({ ...base, lastSeen: NOW - 5 * 60_000 }), "offline")
})

test("a computer older than the minimum helper version needs an update, online or not", () => {
  assert.equal(deviceState({ ...base, version: "0.3.9", minVersion: "0.4.0" }), "needs-update")
  assert.equal(deviceState({ ...base, online: true, version: "0.3.9", minVersion: "0.4.0" }), "needs-update")
})

test("a computer at or above the minimum is not marked", () => {
  assert.equal(deviceState({ ...base, online: true, version: "0.4.0", minVersion: "0.4.0" }), "online")
  assert.equal(deviceState({ ...base, lastSeen: NOW - 10 * 60_000, version: "0.5.0", minVersion: "0.4.0" }), "offline")
})

test("with no minimum set, no computer needs an update", () => {
  assert.equal(deviceState({ ...base, online: true, version: "0.0.1", minVersion: null }), "online")
})
