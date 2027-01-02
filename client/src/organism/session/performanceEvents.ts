import type { PerfNote } from '../performance/performanceStream'
import type { EventSection, GeneratorEvent } from './types'

/** Open hats keep their own MIDI note so an editor can tell them from closed ones. */
const DRUM_PITCH = { kick: 36, snare: 38, hat: 42, openHat: 46, perc: 50 } as const

export interface PerformanceClock {
  /** Transport position, in 16th notes, at an audio time. */
  stepAt: (audioTime: number) => number
  bpm: number
  sectionAt?: (step: number) => EventSection | undefined
  /** The audio time being heard now, and the wall clock (ms) at the same moment. */
  heardSec: number
  nowMs: number
}

function pitchesOf(note: PerfNote): readonly number[] {
  if (note.role === 'drum') {
    if (note.drum === 'hat') return [note.open ? DRUM_PITCH.openHat : DRUM_PITCH.hat]
    return [DRUM_PITCH[note.drum ?? 'perc']]
  }
  return note.pitches ?? (note.midi === null ? [] : [note.midi])
}

/**
 * A note the band actually played, as capture events. The position is musical
 * (16ths on the Transport), so swing survives and tempo changes cannot move it.
 */
export function toGeneratorEvents(note: PerfNote, clock: PerformanceClock): GeneratorEvent[] {
  const step = Math.max(0, clock.stepAt(note.time))
  if (!Number.isFinite(step)) return []
  const section = clock.sectionAt?.(step)
  return pitchesOf(note).map((pitch) => ({
    frameIndex: 0,
    timestamp: clock.nowMs + (note.time - clock.heardSec) * 1000,
    generator: note.role,
    eventType: 'note_on',
    pitch,
    velocity: Math.max(1, Math.min(127, Math.round(note.vel * 127))),
    durationMs: note.dur * 1000,
    step,
    lengthSteps: (note.dur * clock.bpm) / 15,
    bpm: clock.bpm,
    instrument: note.voice,
    ...(section ? { section } : {}),
    ...(note.sound ? { sound: note.sound } : {}),
    ...(note.slide ? { slide: note.slide } : {}),
  }))
}
