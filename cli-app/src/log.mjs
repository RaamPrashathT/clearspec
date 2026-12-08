// The service's log: <homeDir>/logs/clearspec.log, rotated at 5 MB with two older files kept (.1 and .2). Every line
// goes through redact(), so bearer tokens, access tokens, PEM keys, signatures, nonces, codes and other secret values
// never reach the file. Only the supervisor writes the log; the service's output is piped into it.
import fs from "node:fs";
import path from "node:path";
import { homeDir } from "./device.mjs";

export const LOG_MAX_BYTES = 5 * 1024 * 1024;
export const LOG_KEEP = 3;

export const logFile = (home = homeDir()) => path.join(home, "logs", "clearspec.log");

// JSON and object-style fields whose values are secrets. Values only: the field names stay so the line still reads.
const SECRET_KEYS = "nonce|sig|code|device_code|verifier|access|token|password|key";

/** Replaces every secret in `text` with [redacted]. Works on one line or several. */
export function redact(text) {
  return String(text)
    // PEM blocks (a whole key on one line, or the lines between BEGIN and END)
    .replace(/-----BEGIN [^-\n]*-----[\s\S]*?-----END [^-\n]*-----/g, "[redacted]")
    .replace(/-----BEGIN [^-\n]*-----[^\n]*/g, "[redacted]")
    // Authorization headers and the device access tokens (v1.<payload>.<signature>)
    .replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [redacted]")
    .replace(/v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[redacted]")
    // "name": "value" (JSON, quoted with either quote)
    .replace(new RegExp(`(["'])(${SECRET_KEYS})\\1(\\s*:\\s*)(["'])(?:(?!\\4).)*\\4`, "g"), (_, q, name, sep, vq) => `${q}${name}${q}${sep}${vq}[redacted]${vq}`)
    // name: 'value' (object dumps)
    .replace(new RegExp(`\\b(${SECRET_KEYS})(\\s*:\\s*)'[^']*'`, "g"), (_, name, sep) => `${name}${sep}'[redacted]'`)
    // ?name=value and &name=value in URLs
    .replace(new RegExp(`([?&](?:${SECRET_KEYS})=)[^&\\s"']*`, "g"), "$1[redacted]")
    // Any base64url run of 43+ characters: a 32-byte key, a signature or a nonce
    .replace(/[A-Za-z0-9_-]{43,}/g, "[redacted]");
}

/**
 * A log writer for one file. `write(level, message)` appends one line per message line: an ISO timestamp, the level and
 * the redacted text. `echo` also prints each line to stdout (a terminal, or CLEARSPEC_LOG_STDOUT=1).
 */
export function createLog({ file = logFile(), maxBytes = LOG_MAX_BYTES, keep = LOG_KEEP, echo = false } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let size = 0;
  try { size = fs.statSync(file).size; } catch {}
  let inPem = false;

  function rotate() {
    fs.rmSync(`${file}.${keep - 1}`, { force: true });
    for (let i = keep - 2; i >= 1; i--) {
      if (fs.existsSync(`${file}.${i}`)) fs.renameSync(`${file}.${i}`, `${file}.${i + 1}`);
    }
    if (keep > 1) fs.renameSync(file, `${file}.1`);
    else fs.rmSync(file, { force: true });
    size = 0;
  }

  /** A line in a PEM block (multi-line key) is replaced whole, from BEGIN to END. */
  function pemState(line) {
    if (inPem) {
      if (line.includes("-----END ")) inPem = false;
      return "[redacted]";
    }
    if (/-----BEGIN [^-]*-----/.test(line) && !/-----END /.test(line)) { inPem = true; return "[redacted]"; }
    return line;
  }

  function write(level, message) {
    for (const raw of String(message).split(/\r?\n/)) {
      const text = redact(pemState(raw));
      if (!text.trim()) continue;
      const line = `${new Date().toISOString()} ${String(level).toUpperCase().padEnd(5)} ${text}\n`;
      const bytes = Buffer.byteLength(line);
      if (size > 0 && size + bytes > maxBytes) rotate();
      fs.appendFileSync(file, line);
      size += bytes;
      if (echo) process.stdout.write(`${text}\n`);
    }
  }

  return { file, write, info: (m) => write("info", m), warn: (m) => write("warn", m), error: (m) => write("error", m) };
}

/**
 * Follows a log file: calls `onText(text)` with each new chunk. Starts at the end (or at the beginning with
 * start: "beginning"). Polls every `interval` ms, and starts again from the top when the file was rotated (a new inode,
 * or a smaller size). Returns a function that stops it.
 */
export function followLog(file, onText, { interval = 500, start = "end" } = {}) {
  let pos = 0, ino = null, primed = false;
  const tick = () => {
    let st;
    try { st = fs.statSync(file); } catch { return; } // no file yet (or between a rotation's renames)
    if (!primed) { primed = true; pos = start === "end" ? st.size : 0; ino = st.ino || null; }
    if (st.size < pos || (ino && st.ino && st.ino !== ino)) pos = 0; // rotated or truncated
    ino = st.ino || ino;
    if (st.size <= pos) return;
    const fd = fs.openSync(file, "r");
    try {
      const buf = Buffer.alloc(st.size - pos);
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      pos += n;
      if (n > 0) onText(buf.subarray(0, n).toString("utf8"));
    } finally { fs.closeSync(fd); }
  };
  const timer = setInterval(tick, interval);
  tick();
  return () => clearInterval(timer);
}
