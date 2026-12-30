// Keeps the lead out of the chords' way. The riff is written once and repeated
// while the chords move under it, so each note is checked as it plays against
// the chord sounding at that moment.

import { PART_OCTAVES } from '@shared/partOctaves'

const mod12 = (n: number): number => ((Math.round(n) % 12) + 12) % 12

/** A half-step against a chord tone is a rub, not a colour: move the note onto
 *  the chord tone it is rubbing. Anything else is left as written. */
export function settleOnChord(midi: number, chordPcs: ReadonlySet<number>): number {
  if (chordPcs.size === 0 || chordPcs.has(mod12(midi))) return midi
  if (chordPcs.has(mod12(midi - 1))) return midi - 1
  if (chordPcs.has(mod12(midi + 1))) return midi + 1
  return midi
}

/** Which chord sounds from which tick. The Conductor announces a change a bar
 *  early, so "the current chord" is not yet the one being heard. */
export class HarmonyTimeline {
  private entries: Array<{ tick: number; pcs: ReadonlySet<number> }> = []

  /** A later decision about the same or a later moment replaces what was planned. */
  set(tick: number, pitches: readonly number[]): void {
    this.entries = this.entries.filter((e) => e.tick < tick).slice(-3)
    this.entries.push({ tick, pcs: new Set(pitches.map(mod12)) })
  }

  at(tick: number): ReadonlySet<number> | null {
    let found: ReadonlySet<number> | null = null
    for (const e of this.entries) if (e.tick <= tick + 1) found = e.pcs
    return found
  }

  clear(): void { this.entries = [] }
}

/** Where the middle of a lead line should sit: clear of the chords, which are
 *  voiced up to about E4-G4 (64-67). */
const LEAD_CENTRE = { low: 70, keepLow: 66, keepHigh: 84 }

/** Octaves (in semitones) that lift a phrase clear of the chords without
 *  changing its tune. Holds the previous lift while it still works, so the lead
 *  does not hop registers between phrases; stays inside the instrument. */
export function leadLift(midis: readonly number[], range: readonly [number, number] | null, previous: number): number {
  if (midis.length === 0) return previous
  const mean = midis.reduce((a, b) => a + b, 0) / midis.length
  const highest = Math.max(...midis)
  const fits = (lift: number) => !range || highest + lift <= range[1]
  if (fits(previous) && mean + previous >= LEAD_CENTRE.keepLow && mean + previous <= LEAD_CENTRE.keepHigh) return previous
  let lift = 0
  while (mean + lift < LEAD_CENTRE.low && fits(lift + 12)) lift += 12
  return lift
}

/** The Melody octave slider, in semitones. Whole octaves, so the tune is the
 *  same, and never further than the instrument can play. */
export function octaveShift(midis: readonly number[], range: readonly [number, number] | null, octaves: number): number {
  let shift = Math.max(PART_OCTAVES.melody.min, Math.min(PART_OCTAVES.melody.max, Math.round(octaves) || 0)) * 12
  if (!range || midis.length === 0) return shift
  while (shift < 0 && Math.min(...midis) + shift < range[0]) shift += 12
  while (shift > 0 && Math.max(...midis) + shift > range[1]) shift -= 12
  return shift
}

/** The one note per phrase that may carry a flourish: the longest in its second
 *  half (the answer). An ornament on every note is a second melody. */
export function flourishIndex(seconds: readonly number[]): number {
  if (seconds.length === 0) return -1
  const from = Math.floor(seconds.length / 2)
  let best = from
  for (let i = from; i < seconds.length; i++) if (seconds[i] > seconds[best]) best = i
  return best
}
