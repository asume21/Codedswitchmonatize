// The repetition discipline: each (generator, section) commits to ONE rhythm
// motif and develops it. "Repetition IS the rhyme" — never re-roll per bar.

import { getSessionSalt, hashString, mulberry32 } from './utils'

export interface RhythmMotif {
  /** Sorted unique 16th slots (0..15) that fire within one bar. */
  slots: number[]
}

const motifStore = new Map<string, RhythmMotif>()

/** Clear all committed motifs (called on orchestrator cold start). */
export function clearMotifs(): void {
  motifStore.clear()
}

/** Clear only committed motifs whose key starts with `prefix` (e.g. 'songcell:'
 *  when the band's style changes, so stale-style cells can't linger and split
 *  the section into different ideas). */
export function clearMotifsByPrefix(prefix: string): void {
  for (const key of motifStore.keys()) {
    if (key.startsWith(prefix)) motifStore.delete(key)
  }
}

/** Downbeat-first candidate order so motifs feel grounded, not random.
 *
 *  This is the band's shared notion of SLOT STRENGTH: downbeat, then the other
 *  quarters, then the strong offbeats, then ornamental 16ths. It is exported
 *  because reduction needs it as badly as construction does — thinning a motif
 *  by array order silently means "keep the earliest slots", which is not a
 *  musical statement about anything. Thin by this instead. */
export const SLOT_PRIORITY = [0, 8, 4, 12, 6, 14, 2, 10, 3, 7, 11, 15, 1, 5, 9, 13]
const WEIGHTED_SLOTS = SLOT_PRIORITY

/** Get (or commit) the section's motif. Anchors (e.g. kick slots) always kept.
 *
 *  The idea comes from its own name and the session salt, never from the
 *  caller's random stream. It used to draw from that stream only the first time,
 *  so the first rebuild read shifted numbers and the "locked" riff became
 *  another tune. `seed` lets a caller name the idea differently. */
export function getSectionMotif(
  key: string,
  density: number,
  anchorSlots: number[] = [],
  seed: number = hashString(key),
): RhythmMotif {
  const storeKey = `${key}@${getSessionSalt()}`
  const existing = motifStore.get(storeKey)
  if (existing) return existing

  const rng = mulberry32(seed + getSessionSalt())
  const slots = new Set<number>([0])
  for (const a of anchorSlots) slots.add(((Math.floor(a) % 16) + 16) % 16)
  const target = Math.max(2, Math.min(8, 2 + Math.round(density * 4) + anchorSlots.length))
  for (const c of WEIGHTED_SLOTS) {
    if (slots.size >= target) break
    if (rng() < 0.6) slots.add(c)
  }
  if (slots.size < 2) slots.add(8)

  const motif: RhythmMotif = { slots: [...slots].sort((a, b) => a - b) }
  motifStore.set(storeKey, motif)
  return motif
}

/** One development operation: add ONE, drop ONE, or shift ONE onset by a 16th.
 *  Never touches the downbeat. Bounded — this is variation, not a new idea. */
export function varyMotif(motif: RhythmMotif, rng: () => number): RhythmMotif {
  const slots = new Set(motif.slots)
  const movable = motif.slots.filter(s => s !== 0)
  const op = Math.floor(rng() * 3)

  if (op === 0 && slots.size < 8) {
    slots.add(Math.floor(rng() * 16))
  } else if (op === 1 && slots.size > 2 && movable.length > 0) {
    slots.delete(movable[Math.floor(rng() * movable.length)])
  } else if (movable.length > 0) {
    const s = movable[Math.floor(rng() * movable.length)]
    slots.delete(s)
    slots.add(Math.min(15, Math.max(1, s + (rng() < 0.5 ? -1 : 1))))
  }

  const out = [...slots].sort((a, b) => a - b)
  return { slots: out.length >= 2 ? out : motif.slots }
}
