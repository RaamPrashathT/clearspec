/**
 * Loose matching for skill names: case, spaces, hyphens and dots are ignored, so "i have adhd", "ihaveadhd" and
 * "i-have-adhd" all find "i-have-adhd".
 */
export const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "")

export const matchesSkill = (name: string, query: string) => {
  const q = squash(query)
  return q === "" || squash(name).includes(q)
}

/** Names that start with the query come before names that only contain it. */
export const skillRank = (name: string, query: string) => (squash(name).startsWith(squash(query)) ? 0 : 1)
