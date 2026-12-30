// The recipe of the beat that is playing. A beat is improvised from numbers, so
// these few (plus the settings on the screen) are enough to play it again.
import type { BeatSet } from './rap/rapStyles'

export const BAND_ROLES = ['lead', 'bass', 'chord', 'texture'] as const
export type BandRole = (typeof BAND_ROLES)[number]

export const LOOP_ROWS = ['drums', 'bass', 'melody', 'chords', 'texture'] as const
export type LoopRow = (typeof LOOP_ROWS)[number]

export interface BeatRecipe {
  /** Decides every part's notes, the kicks, the chords and (from set 2) the drum sounds. */
  seed: number
  /** Decides the phrasing (in set 1 the drum sounds too): rolled on Wake, kept through New take. */
  cast: number
  /** The instrument each part was played on. */
  band: Partial<Record<BandRole, string>>
  /** How many times each part was rolled again. */
  rolls: Record<string, number>
  /** The recorded loops it was built on, and which parts played them. */
  loops?: { pack: string; rows: LoopRow[] }
  /** Which set of patterns `seed` points into. Missing = 1, from before there were two. */
  set?: BeatSet
}

// Asked for when it is needed: the band can change instruments mid-beat.
let playing: (() => BeatRecipe) | null = null
let queued: BeatRecipe | null = null
const listeners = new Set<() => void>()

export const getPlayingBeat = (): BeatRecipe | null => playing?.() ?? null

export function setPlayingBeat(beat: (() => BeatRecipe) | null): void {
  playing = beat
  listeners.forEach((tell) => tell())
}

export function onPlayingBeat(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** The next start plays this beat instead of a new one. */
export function queueBeat(beat: BeatRecipe | null): void {
  queued = beat
}

export const peekQueuedBeat = (): BeatRecipe | null => queued

export function takeQueuedBeat(): BeatRecipe | null {
  const beat = queued
  queued = null
  return beat
}
