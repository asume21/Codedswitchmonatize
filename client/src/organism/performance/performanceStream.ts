/**
 * Performance stream — the ONE note pipe from the Organism's scheduled
 * generators to live visualizers and Web MIDI output.
 *
 * Ring-buffered (max 2048 events, pruned older than 6s on emit) so it allocates
 * almost nothing and never grows unbounded. Subscribers are isolated so a
 * throwing listener cannot break audio scheduling or sibling subscribers.
 */

import type { DrumSound, NoteSlide } from './noteSound'

export type PerfRole = 'drum' | 'bass' | 'chord' | 'melody' | 'texture'

export interface PerfNote {
  role: PerfRole
  /** Scheduled AudioContext time in seconds (as passed by Tone.Part). */
  time: number
  /** Duration in seconds. */
  dur: number
  /** MIDI note number (null for unpitched drums / texture level pulses). */
  midi: number | null
  /** Normalized velocity / level (0..1). */
  vel: number
  /** Drum voice classification when role === 'drum'. */
  drum?: 'kick' | 'snare' | 'hat' | 'perc'
  /** An open hat, when drum is 'hat'. */
  open?: boolean
  /** Every pitch of a pad chord, which streams as one note with midi null. */
  pitches?: readonly number[]
  /** The instrument that sounded it, so an editor can play the same one. */
  voice?: string
  /** The recording a drum hit played. */
  sound?: DrumSound
  /** How an 808 note slides in. */
  slide?: NoteSlide
}

const MAX_BUFFER_SIZE = 2048
const RETENTION_SEC = 6

let buffer: PerfNote[] = []
const subscribers = new Set<(n: PerfNote) => void>()

export function emitNote(n: PerfNote): void {
  const cutoff = n.time - RETENTION_SEC
  if (buffer.length >= MAX_BUFFER_SIZE) {
    buffer = buffer.filter((ev) => ev.time >= cutoff)
    if (buffer.length >= MAX_BUFFER_SIZE) {
      buffer = buffer.slice(buffer.length - (MAX_BUFFER_SIZE - 1))
    }
  } else if (buffer.length > 0 && buffer[0].time < cutoff && buffer.length % 128 === 0) {
    buffer = buffer.filter((ev) => ev.time >= cutoff)
  }

  buffer.push(n)

  for (const fn of subscribers) {
    try {
      fn(n)
    } catch {
      // Isolate subscriber errors from the audio scheduler and sibling listeners
    }
  }
}

export function subscribe(fn: (n: PerfNote) => void): () => void {
  subscribers.add(fn)
  return () => {
    subscribers.delete(fn)
  }
}

export function recentNotes(sinceTime: number): readonly PerfNote[] {
  return buffer.filter((ev) => ev.time >= sinceTime)
}

export function clearStream(): void {
  buffer = []
}
