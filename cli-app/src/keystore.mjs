// Where this computer's private key is kept. Two kinds, recorded in device.json as keyStore:
//   "os"    the system's secret store through @napi-rs/keyring: Windows Credential Manager, macOS Keychain, or the Linux
//           Secret Service. No secret is on disk.
//   "file"  device.key beside device.json, PKCS#8 PEM, readable only by the user (mode 0600; on Windows the ACL is
//           restricted to the user). Used when no OS store works (headless Linux, containers).
//
// CLEARSPEC_KEYSTORE forces a kind. These are for tests and support only; never set them in real use:
//   file   always the file store. The OS store is not touched.
//   os     always the OS store. Fails with an error when it isn't available, with no fallback.
//   fake   an in-memory map, exported as fakeStore, so tests can see what was saved. Nothing touches disk or the OS.
// CLEARSPEC_TEST_KEYRING_FAIL=1 makes the OS store's availability check fail, so tests can check the file fallback.
//
// The env vars are read on every call, and the availability check runs once per process (resetKeyStoreProbe() clears it).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const SERVICE = "clearspec";
/** What `clearspec status` says for an OS-kept key. */
export const OS_STORE_NAME = "system keychain (Windows Credential Manager / macOS Keychain / Linux Secret Service)";
/** Test-only in-memory store; the key for an account is its PEM. */
export const fakeStore = new Map();

let probed = null; // Promise<store | null>, once per process
let warnedAcl = false;

/** Forgets the availability check so the next call probes again. Tests use this after changing the env vars. */
export function resetKeyStoreProbe() {
  probed = null;
  warnedAcl = false;
}

const forced = () => process.env.CLEARSPEC_KEYSTORE || "";

function fakeOsStore() {
  return {
    kind: "os",
    get: (account) => fakeStore.get(account) ?? null,
    set: (account, pem) => { fakeStore.set(account, pem); },
    delete: (account) => { fakeStore.delete(account); },
  };
}

/** The real OS store, or null when the native module can't load (missing binary, unsupported platform). */
async function nativeOsStore() {
  let Entry;
  try {
    ({ Entry } = await import("@napi-rs/keyring"));
  } catch {
    return null;
  }
  return {
    kind: "os",
    get: (account) => new Entry(SERVICE, account).getPassword() ?? null,
    set: (account, pem) => { new Entry(SERVICE, account).setPassword(pem); },
    delete: (account) => new Entry(SERVICE, account).deletePassword(),
  };
}

/** The OS store if a write, read and delete of a throwaway entry all work; otherwise null. Runs once per process. */
function probeOsStore() {
  if (!probed) {
    probed = (async () => {
      try {
        if (process.env.CLEARSPEC_TEST_KEYRING_FAIL) throw new Error("keyring unavailable (test)");
        const store = await nativeOsStore();
        if (!store) return null;
        const account = `probe:${crypto.randomUUID()}`;
        store.set(account, "probe");
        const works = store.get(account) === "probe";
        store.delete(account);
        return works ? store : null;
      } catch {
        return null;
      }
    })();
  }
  return probed;
}

/** Restricts a file to the current user on Windows (icacls). Warns once when that fails; never throws. */
function restrictToUser(file) {
  if (process.platform !== "win32") return;
  try {
    const name = os.userInfo().username;
    const who = process.env.USERDOMAIN ? `${process.env.USERDOMAIN}\\${name}` : name;
    execFileSync("icacls", [file, "/inheritance:r", "/grant:r", `${who}:F`], { windowsHide: true, stdio: "ignore", timeout: 10_000 });
  } catch {
    if (!warnedAcl) {
      warnedAcl = true;
      console.warn(`  Couldn't restrict ${file} to your user with icacls. Check who can read it.`);
    }
  }
}

function fileStore(file) {
  return {
    kind: "file",
    get: () => {
      try { return fs.readFileSync(file, "utf8"); } catch (err) { if (err.code === "ENOENT") return null; throw err; }
    },
    set: (_account, pem) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, pem, { mode: 0o600 });
      try { fs.chmodSync(file, 0o600); } catch {} // writeFileSync keeps an old file's mode; chmod fixes that on POSIX
      restrictToUser(file);
    },
    delete: () => { fs.rmSync(file, { force: true }); },
  };
}

/**
 * The store for a new key: the forced kind, else the OS store when it works, else the file. `keyFile` is device.key's
 * path. Returns { kind, get(account), set(account, pem), delete(account) }.
 */
export async function keyStore({ keyFile }) {
  const f = forced();
  if (f === "file") return fileStore(keyFile);
  if (f === "fake") return fakeOsStore();
  const native = await probeOsStore();
  if (native) return native;
  if (f === "os") throw new Error("The system keychain isn't available on this computer, so the sign-in key can't be saved there.");
  return fileStore(keyFile);
}

/**
 * The store device.json names (`kind`), for reading or deleting an existing key. Doesn't probe. Returns null when that
 * store can't be used (the OS store with no native module).
 */
export async function storeNamed(kind, { keyFile }) {
  if (kind === "file") return fileStore(keyFile);
  if (kind === "os") return forced() === "fake" ? fakeOsStore() : nativeOsStore();
  return null;
}
