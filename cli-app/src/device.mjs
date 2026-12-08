// This computer's identity: an Ed25519 key pair, the device record from sign-in, and the short-lived access
// token the daemon gets by signing a server nonce. Contract: .scratch/device-connection/protocol.md.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { keyStore, storeNamed } from "./keystore.mjs";

// Read lazily so tests (and a second server) can point CLEARSPEC_HOME somewhere else at any time.
export const homeDir = () => process.env.CLEARSPEC_HOME || path.join(os.homedir(), ".clearspec");
const devicePath = () => path.join(homeDir(), "device.json");
/** The file key store's path (device.key). Only used when device.json says keyStore "file". */
export const keyFilePath = () => path.join(homeDir(), "device.key");
/** Said when the server no longer knows this computer. The service exits with code 3 and the supervisor stops. */
export const REVOKED_MESSAGE = "This computer was removed or its sign-in is no longer valid. Run clearspec login again.";

const b64url = (buf) => Buffer.from(buf).toString("base64url");

function writePrivate(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode: 0o600 });
  try { fs.chmodSync(file, 0o600); } catch {} // writeFileSync keeps an old file's mode; chmod fixes that on POSIX
}

export function readDevice() {
  try { return JSON.parse(fs.readFileSync(devicePath(), "utf8")); } catch { return null; }
}

export function writeDevice(obj) {
  writePrivate(devicePath(), JSON.stringify(obj, null, 2));
}

/** The account a key is stored under in the OS store: one per device and server. */
export const keyAccount = (server, deviceId) => `device:${deviceId}@${origin(server)}`;

/** Removes the device file and the key: from the OS store (when device.json says so) and from device.key. */
export async function deleteDevice() {
  const device = readDevice();
  if (device?.server && device?.deviceId) {
    try {
      const store = await storeNamed(device.keyStore ?? "file", { keyFile: keyFilePath() });
      await store?.delete(keyAccount(device.server, device.deviceId)); // "not found" is fine
    } catch {}
  }
  fs.rmSync(devicePath(), { force: true });
  fs.rmSync(keyFilePath(), { force: true });
}

/** A new Ed25519 key pair. `pub` is the raw 32-byte public key, base64url (43 characters). */
export function newKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
  return { privateKey, pub: publicKey.export({ format: "jwk" }).x };
}

/**
 * Saves the private key in the chosen store (see keystore.mjs). With the OS store, no device.key is left on disk: an old
 * one is removed. Returns the kind ("os" or "file") for device.json's keyStore.
 */
export async function saveKey({ server, deviceId }, privateKey) {
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const store = await keyStore({ keyFile: keyFilePath() });
  await store.set(keyAccount(server, deviceId), pem);
  if (store.kind === "os") fs.rmSync(keyFilePath(), { force: true });
  return store.kind;
}

const MISSING_OS = "The sign-in key is missing from the system keychain. Run clearspec logout, then clearspec login.";
const MISSING_FILE = "The sign-in key is missing. Run clearspec logout, then clearspec login.";

/** The private key for `device`, read from the store device.json names (no keyStore means the file). */
export async function loadKey(device) {
  if (!device) throw new Error("This computer isn't signed in. Run: clearspec login --server <url>");
  const kind = device.keyStore ?? "file";
  let pem = null;
  try {
    const store = await storeNamed(kind, { keyFile: keyFilePath() });
    pem = (await store?.get(keyAccount(device.server, device.deviceId))) ?? null;
  } catch {} // an unreadable entry counts as missing
  if (!pem) throw new Error(kind === "os" ? MISSING_OS : MISSING_FILE);
  return crypto.createPrivateKey(pem);
}

/** Raw 64-byte Ed25519 signature of the UTF-8 message, base64url. */
export function sign(privateKey, message) {
  return b64url(crypto.sign(null, Buffer.from(message, "utf8"), privateKey));
}

function machineId() {
  try {
    if (process.platform === "win32") {
      const out = execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid"], { encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      const m = out.match(/MachineGuid\s+REG_SZ\s+(\S+)/);
      if (m) return m[1];
    } else if (process.platform === "darwin") {
      const out = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/);
      if (m) return m[1];
    } else {
      const id = fs.readFileSync("/etc/machine-id", "utf8").trim();
      if (id) return id;
    }
  } catch {}
  return os.hostname();
}

function osUsername() {
  try { return os.userInfo().username; } catch { return process.env.USER || process.env.USERNAME || ""; }
}

/**
 * Sent at sign-in as `fp`: b64url(sha256("clearspec-device-v1\0" + machineId + "\0" + username)).
 * TEST ONLY: when CLEARSPEC_TEST_FP is set, the fingerprint is sha256-b64url of that string instead, so the e2e
 * tests can make two computers on one machine look different. Never set it in real use.
 */
export function fingerprint() {
  if (process.env.CLEARSPEC_TEST_FP) return crypto.createHash("sha256").update(process.env.CLEARSPEC_TEST_FP, "utf8").digest("base64url");
  return crypto.createHash("sha256").update(`clearspec-device-v1\0${machineId()}\0${osUsername()}`, "utf8").digest("base64url");
}

/** The origin of a saved server URL: the value the protocol signs and stores. */
export const origin = (server) => new URL(server).origin;

/** POST JSON. Throws on a network failure (or when `signal` aborts); otherwise returns { ok, status, data }. */
export async function postJson(url, body, signal) {
  let res;
  try {
    res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal });
  } catch (err) {
    throw new Error(`Couldn't reach ${new URL(url).origin}: ${err.cause?.message ?? err.message}`);
  }
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, headers: res.headers, data };
}

/**
 * The text a device signs, by purpose. The first line names the purpose, so one purpose's signature can't be replayed
 * for another. Must match signedMessage() in web-app/worker/src/device-input.ts (a test checks both).
 */
export const SIGN_PURPOSE_LINE = {
  session: "clearspec-device-v1",
  revoke: "clearspec-revoke-v1",
  reauth: "clearspec-reauth-v1",
};
export function signedMessage(purpose, server, deviceId, nonce) {
  return [SIGN_PURPOSE_LINE[purpose], origin(server), deviceId, nonce].join("\n");
}

/** The answer to the server's reauth nonce, as the daemon sends it: { t: "reauth", sig }. */
export function reauthAnswer(privateKey, server, deviceId, nonce) {
  return { t: "reauth", sig: sign(privateKey, signedMessage("reauth", server, deviceId, nonce)) };
}

/**
 * Trade the device key for a 15-minute access token: challenge, then signed session.
 * Throws an Error with `.status`; `.revoked` is true when the server no longer knows this device.
 */
export async function getAccess(device, privateKey) {
  const base = origin(device.server);
  const fail = (what, r) => {
    const err = new Error(r.data.error ?? `${what} failed (HTTP ${r.status})`);
    err.status = r.status;
    err.revoked = (what === "challenge" && r.status === 404) || (what === "session" && r.status === 401);
    return err;
  };
  const ch = await postJson(`${base}/api/device/challenge`, { uid: device.uid, deviceId: device.deviceId });
  if (!ch.ok) throw fail("challenge", ch);
  const sig = sign(privateKey, signedMessage("session", base, device.deviceId, ch.data.nonce));
  const se = await postJson(`${base}/api/device/session`, { uid: device.uid, deviceId: device.deviceId, nonce: ch.data.nonce, sig });
  if (!se.ok) throw fail("session", se);
  return { access: se.data.access, exp: se.data.exp };
}

/**
 * Asks the server to remove this computer (`clearspec logout`): challenge, then a signed revoke. Returns "revoked" when
 * the server removed it (or had already), "failed" otherwise. Never throws; `signal` bounds the wait.
 */
export async function revokeOnServer(device, privateKey, signal) {
  try {
    const base = origin(device.server);
    const ch = await postJson(`${base}/api/device/challenge`, { uid: device.uid, deviceId: device.deviceId }, signal);
    if (ch.status === 404) return "revoked"; // the server doesn't know this computer any more
    if (!ch.ok) return "failed";
    const sig = sign(privateKey, signedMessage("revoke", base, device.deviceId, ch.data.nonce));
    const r = await postJson(`${base}/api/device/revoke`, { uid: device.uid, deviceId: device.deviceId, nonce: ch.data.nonce, sig }, signal);
    return r.ok ? "revoked" : "failed";
  } catch {
    return "failed";
  }
}
