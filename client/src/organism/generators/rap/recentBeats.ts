// What the last beats were made of, so a new one is not one of them again.
//
// Only the parts with a handful of versions need this (kicks, chords, key): left
// to the dice alone, one in five comes straight back. Kept in the browser,
// because a refresh is when the same beat used to return. The values are only
// ever compared with ones the app made itself, never played or shown.
export const RECENT_BEATS_KEY = 'organism:recentBeats'
const KEEP = 120
const MAX_LENGTH = 200

/** Used when the browser keeps nothing (private window, full storage). */
let unsaved: string[] = []

function load(): string[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(RECENT_BEATS_KEY) ?? '[]')
    if (Array.isArray(raw)) return raw.filter((x): x is string => typeof x === 'string' && x.length <= MAX_LENGTH).slice(0, KEEP)
  } catch { return unsaved }
  return []
}

/** Newest first. `part` names what is remembered, e.g. "kicks:Nas type beat". */
export function rememberUsed(part: string, value: string): void {
  unsaved = [`${part}=${value}`.slice(0, MAX_LENGTH), ...load()].slice(0, KEEP)
  try { localStorage.setItem(RECENT_BEATS_KEY, JSON.stringify(unsaved)) } catch { /* `unsaved` has it */ }
}

/** The last few different ones, newest first. */
export function lastUsed(part: string, count: number): string[] {
  const used = load().filter((x) => x.startsWith(`${part}=`)).map((x) => x.slice(part.length + 1))
  return [...new Set(used)].slice(0, count)
}

/** The options not used lately. Always leaves at least two to roll between, when there are two. */
export function freshOnly<T>(part: string, options: readonly T[], name: (option: T) => string = String, avoid = 4): T[] {
  const used = load().filter((x) => x.startsWith(`${part}=`)).map((x) => x.slice(part.length + 1))
  const skip = new Set([...new Set(used)].slice(0, Math.max(0, Math.min(avoid, options.length - 2))))
  // Two options leave nothing to skip above, but the last beat's still should not repeat.
  if (options.length === 2 && used.length > 0) skip.add(used[0])
  const fresh = options.filter((o) => !skip.has(name(o)))
  return fresh.length > 0 ? fresh : [...options]
}
