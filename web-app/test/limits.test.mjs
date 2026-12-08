// Unit tests for the fixed-window rate limits. Run: npm --prefix web-app test
import { test } from "node:test"
import assert from "node:assert/strict"
import { checkRow, codeLimitIp, hitRow, limitsOn } from "../worker/src/limits.ts"

const MIN = 60_000
const T0 = 1_000_000_000_000

/** Feeds hits one at a time through hitRow, the way the Durable Object stores the row between calls. */
function run(times, max, windowMs, lockMs) {
  let row = null
  return times.map((now) => {
    const step = hitRow(row, now, max, windowMs, lockMs)
    row = step.row
    return step
  })
}

test("a window allows max hits, then refuses with the seconds left in the window", () => {
  const steps = run([T0, T0, T0, T0 + 10 * MIN, T0 + 20 * MIN], 3, 60 * MIN)
  assert.deepEqual(steps.slice(0, 3).map((s) => s.ok), [true, true, true])
  assert.equal(steps[3].ok, false)
  assert.equal(steps[3].retryAfterSec, 50 * 60) // window started at T0, one hour long, 10 minutes gone
  assert.equal(steps[4].ok, false, "still refused inside the window")
  assert.equal(steps[4].retryAfterSec, 40 * 60)
  assert.equal(steps[4].row.count, 3, "a refused hit is not counted")
})

test("a new window starts when the old one has run out", () => {
  const steps = run([T0, T0, T0, T0 + 60 * MIN, T0 + 60 * MIN], 3, 60 * MIN)
  assert.equal(steps[3].ok, true, "the first hit after the window is allowed")
  assert.equal(steps[3].row.count, 1)
  assert.equal(steps[3].row.windowStart, T0 + 60 * MIN)
  assert.equal(steps[4].row.count, 2)
})

test("a window that starts in the future (clock moved back) begins again now", () => {
  const row = { count: 3, windowStart: T0 + 5 * MIN, lockedUntil: 0 }
  const step = hitRow(row, T0, 3, 60 * MIN)
  assert.equal(step.ok, true)
  assert.equal(step.row.windowStart, T0)
  assert.equal(step.row.count, 1)
})

test("retry-after is at least one second", () => {
  const row = { count: 1, windowStart: T0, lockedUntil: 0 }
  const step = hitRow(row, T0 + 60 * MIN - 1, 1, 60 * MIN)
  assert.equal(step.ok, false)
  assert.equal(step.retryAfterSec, 1)
})

test("five failures lock for 15 minutes; the fifth failure is still ok, the next hit is refused", () => {
  const lock = { max: 5, windowMs: 15 * MIN, lockMs: 15 * MIN }
  const steps = run([T0, T0, T0, T0, T0, T0 + MIN], lock.max, lock.windowMs, lock.lockMs)
  assert.deepEqual(steps.slice(0, 5).map((s) => s.ok), [true, true, true, true, true])
  assert.equal(steps[4].row.lockedUntil, T0 + 15 * MIN)
  assert.equal(steps[5].ok, false)
  assert.equal(steps[5].retryAfterSec, 14 * 60)
})

test("checkRow refuses while locked, with the time left, and counts nothing", () => {
  const locked = { count: 0, windowStart: T0, lockedUntil: T0 + 15 * MIN }
  const during = checkRow(locked, T0 + 5 * MIN)
  assert.equal(during.ok, false)
  assert.equal(during.retryAfterSec, 10 * 60)
  assert.deepEqual(during.row, locked)
})

test("the lock ends after lockMs and a fresh window starts", () => {
  const lock = { max: 5, windowMs: 15 * MIN, lockMs: 15 * MIN }
  const steps = run([T0, T0, T0, T0, T0], lock.max, lock.windowMs, lock.lockMs)
  const after = T0 + 15 * MIN
  assert.equal(checkRow(steps[4].row, after).ok, true, "unlocked once the lock ends")
  const next = hitRow(steps[4].row, after, lock.max, lock.windowMs, lock.lockMs)
  assert.equal(next.ok, true)
  assert.equal(next.row.count, 1, "counting restarts after the lock")
})

test("a hit during the lock is refused and the lock is not extended", () => {
  const lock = { max: 5, windowMs: 15 * MIN, lockMs: 15 * MIN }
  const steps = run([T0, T0, T0, T0, T0, T0 + 14 * MIN], lock.max, lock.windowMs, lock.lockMs)
  assert.equal(steps[5].ok, false)
  assert.equal(steps[5].row.lockedUntil, T0 + 15 * MIN)
})

test("checkRow with no row is ok", () => {
  assert.equal(checkRow(null, T0).ok, true)
})

test("limitsOn is false only for RATE_LIMITS=off", () => {
  assert.equal(limitsOn({}), true)
  assert.equal(limitsOn({ RATE_LIMITS: "on" }), true)
  assert.equal(limitsOn({ RATE_LIMITS: "off" }), false)
})

const req = (headers = {}) => ({ headers: new Headers(headers) })

test("dev on a local host: no IP limit without the test header, the test header's IP with it", () => {
  const dev = { MODE: "dev" }
  assert.equal(codeLimitIp(req(), dev, true), null, "a CLI sign-in on localhost is not IP-limited")
  assert.equal(codeLimitIp(req({ "x-clearspec-test-ip": "e2e-abc" }), dev, true), "e2e-abc")
  assert.equal(codeLimitIp(req({ "x-clearspec-test-ip": "bad value!" }), dev, true), null, "a malformed test IP is ignored")
})

test("the test header is ignored off localhost and in prod", () => {
  const withHeader = req({ "x-clearspec-test-ip": "e2e-abc", "cf-connecting-ip": "203.0.113.7" })
  assert.equal(codeLimitIp(withHeader, { MODE: "dev" }, false), "203.0.113.7")
  assert.equal(codeLimitIp(withHeader, { MODE: "prod" }, true), "203.0.113.7")
})

test("prod limits by the Cloudflare connecting address, or 'local' when it is missing", () => {
  assert.equal(codeLimitIp(req({ "cf-connecting-ip": "203.0.113.7" }), { MODE: "prod" }, false), "203.0.113.7")
  assert.equal(codeLimitIp(req(), { MODE: "prod" }, false), "local")
})

test("RATE_LIMITS=off gives no IP limit at all", () => {
  assert.equal(codeLimitIp(req({ "cf-connecting-ip": "203.0.113.7" }), { MODE: "prod", RATE_LIMITS: "off" }, false), null)
  assert.equal(codeLimitIp(req({ "x-clearspec-test-ip": "e2e-abc" }), { MODE: "dev", RATE_LIMITS: "off" }, true), null)
})
