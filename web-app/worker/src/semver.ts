// Pure version helpers for comparing helper versions. No imports, so Node can test this file.

/** major.minor.patch as numbers, or null when the string isn't one. Pre-release tags aren't supported. */
export function parseVersion(v: string): [number, number, number] | null {
  const m = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(v ?? "").trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

/** -1, 0 or 1 when a is lower than, equal to or higher than b. Null when either isn't major.minor.patch. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 | null {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) return null
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  return 0
}

/** True when `version` is lower than `min`. An unknown or unparsable version is not below: we can't tell. */
export function isBelow(version: string, min: string): boolean {
  return compareVersions(version, min) === -1
}
