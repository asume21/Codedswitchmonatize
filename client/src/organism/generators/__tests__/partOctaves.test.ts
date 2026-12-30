import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createToneMock } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())
const played = vi.hoisted(() => [] as Array<{ role: string; midi: number | null; pitches?: number[] }>)
vi.mock('../../performance/performanceStream', async (original) => ({
  ...(await original<object>()),
  emitNote: (n: (typeof played)[number]) => { played.push(n) },
}))

import * as Tone from 'tone'
import { BassGenerator } from '../BassGenerator'
import { ChordGenerator } from '../ChordGenerator'
import { shiftChord } from '../shiftChord'
import { resetConductor } from '../../conductor/Conductor'
import { OState } from '../../state/types'
import { readScene, cloneDefaultScenes } from '../../../features/organism/live/liveModel'

const physics = { mode: 'smoke', swing: 0.1, pocket: 0, density: 0.6 } as any

/** Every note the part plays in one pass of its loop, at a slider setting. */
function notesAt(gen: { setOctaves(n: number): void }, octaves: number): number[] {
  const calls = (Tone.Part as unknown as { mock: { calls: Array<[(t: number, e: unknown) => void, unknown[]]> } }).mock.calls
  const [play, events] = calls.at(-1)!
  gen.setOctaves(octaves)
  played.length = 0
  events.forEach((e, i) => play(i + 1, e))
  return played.map((n) => n.midi!)
}

describe('octave sliders', () => {
  beforeEach(() => { vi.clearAllMocks(); resetConductor() })

  for (const style808 of [false, true]) {
    it(`bass goes up whole octaves and keeps its line (${style808 ? '808' : 'plain'})`, () => {
      const bass = new BassGenerator()
      bass.setEnabled(true)
      bass.onStateTransition(OState.Flow, physics)
      ;(bass as any).use808Active = style808
      ;(bass as any).getActiveVoice = () => ({ triggerAttackRelease: vi.fn() }) // the mock synth cannot slide
      const normal = notesAt(bass, 0)
      expect(normal.length).toBeGreaterThan(0)
      expect(notesAt(bass, 1)).toEqual(normal.map((m) => m + 12))
      expect(notesAt(bass, 2)).toEqual(normal.map((m) => m + 24))
      expect(notesAt(bass, 0)).toEqual(normal)
    })
  }

  it('chords move an octave, stay the same chord, and move under a solo too', () => {
    const chord = new ChordGenerator()
    chord.onStateTransition(OState.Flow, physics)
    const mean = (n: number[]) => n.reduce((a, b) => a + b, 0) / n.length
    for (const pocketed of [false, true]) {
      ;(chord as any).leadPocketed = pocketed
      const normal = notesAt(chord, 0)
      const pcs = new Set(normal.map((m) => m % 12))
      const up = notesAt(chord, 1)
      const down = notesAt(chord, -1)
      expect(mean(up)).toBeGreaterThan(mean(normal) + 6)
      expect(mean(down)).toBeLessThan(mean(normal) - 3)
      expect([...up, ...down].every((m) => pcs.has(m % 12))).toBe(true)
      expect(Math.min(...down)).toBeGreaterThanOrEqual(36)
      expect(notesAt(chord, 0)).toEqual(normal)
    }
  })

  it('a lowered chord loses its rumbling root, never its body', () => {
    expect(shiftChord([41, 56, 60, 63], -1, null)).toEqual([44, 48, 51])
    expect(shiftChord([41, 56, 60], -1, null)).toEqual([41, 44, 48])
    expect(shiftChord([60, 64, 80], 1, [40, 84])).toEqual([72, 76, 80])
    expect(shiftChord([60, 64], 0, [70, 80])).toEqual([60, 64])
  })

  it('scenes read back their octaves, ones from before play as normal, and junk is ignored', () => {
    const { octaves: _none, ...old } = cloneDefaultScenes()[0]
    const read = (extra: object) => readScene({ ...old, ...extra }, 'x')!.octaves
    expect(read({})).toEqual({ bass: 0, chord: 0, melody: 0, texture: 0 })
    expect(read({ melodyOctave: -1 }).melody).toBe(-1)
    expect(read({ octaves: { bass: 2, chord: -1, melody: -2, texture: 1 } })).toEqual({ bass: 2, chord: -1, melody: -2, texture: 1 })
    expect(read({ octaves: { bass: -1, chord: 1e9, melody: '<b>', texture: NaN } })).toEqual({ bass: 0, chord: 0, melody: 0, texture: 0 })
  })
})
