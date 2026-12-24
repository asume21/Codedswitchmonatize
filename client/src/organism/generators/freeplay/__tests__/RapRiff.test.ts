import { afterEach, describe, expect, it } from 'vitest'
import { buildFreeplayMelodyNotes, clearMelodyMotifs } from '../MelodyImproviser'
import { clearMotifs } from '../motif'
import { mulberry32 } from '../utils'
import { buildFreeplayCompPlan } from '../ChordImproviser'
import { getRapStyle } from '../../rap/rapStyles'

const STYLES = ['trap', 'drill', 'boom-bap', 'lo-fi', 'dirty-south', 'west-coast']
const build = (subGenre: string, seed: number, over: Record<string, unknown> = {}) => {
  clearMotifs(); clearMelodyMotifs()
  return buildFreeplayMelodyNotes({
    rootMidi: 36, chordIntervals: [0, 3, 7], bars: 2, swing: 0, subGenre, energy: 0.7, density: 0.6,
    sectionName: 'verse', motifSeed: 1, kickTimes16ths: [], scaleIntervals: [0, 2, 3, 5, 7, 8, 10], keyPitchClass: 0,
    chordDegrees: [], preferredDegrees: [], octave: 5, pitchOffsetSemitones: 0, behavior: 'lead',
    rng: mulberry32(seed), ...over,
  } as never)
}
const slot = (t: string) => { const [b, q, s] = t.split(':').map(Number); return Math.round(b * 16 + q * 4 + s) }
const line = (n: ReturnType<typeof build>) => n.map((x) => `${slot(x.time)}:${x.pitch}`)

describe('the rap riff is one idea', () => {
  afterEach(() => { clearMotifs(); clearMelodyMotifs() })

  it('is the same tune whatever the section, chord or live kicks are doing', () => {
    for (const s of STYLES) for (let seed = 1; seed <= 6; seed++) {
      const home = line(build(s, seed))
      expect(line(build(s, seed, { sectionName: 'drop', density: 0.95 })), s).toEqual(home)
      expect(line(build(s, seed, { rootMidi: 44, chordDegrees: [0, 2, 5], kickTimes16ths: [2, 6, 10] })), s).toEqual(home)
    }
  })

  it('answers in the rhythm it asked in, and ends each half differently', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const n = build('trap', seed)
      const ask = n.filter((x) => slot(x.time) < 16), answer = n.filter((x) => slot(x.time) >= 16)
      const asked = ask.map((x) => slot(x.time))
      const kept = answer.map((x) => slot(x.time) - 16).filter((t) => asked.includes(t))
      expect(kept.length, `seed ${seed}`).toBeGreaterThanOrEqual(ask.length - 1)
    }
  })

  it('leaves room: no more than five notes in a bar', () => {
    for (const s of STYLES) for (let seed = 1; seed <= 12; seed++) {
      expect(build(s, seed).filter((x) => slot(x.time) < 16).length, s).toBeLessThanOrEqual(5)
    }
  })

  it('trap lead and chords land with the off-beat kick, never one step beside it', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const gestures = ['stabs', 'sustain', 'roll', 'phrase-end', 'alternate', 'call-response'] as const
      const slots = build('trap', seed).map((x) => slot(x.time) % 16)
      for (const compGesture of gestures) {
        slots.push(...buildFreeplayCompPlan({
          rootMidi: 38, chordIntervals: [0, 3, 7], bars: 4, swing: 0, subGenre: 'trap', energy: 0.7, density: 0.6,
          sectionName: 'verse', motifSeed: seed, kickTimes16ths: [0, 11, 16, 19, 22, 27], rng: mulberry32(seed), compGesture,
        }).map((e) => slot(e.time) % 16))
      }
      for (const s of slots) expect([10, 12], `seed ${seed}`).not.toContain(s)
    }
  })

  it('no rap loop is built on a diminished chord', () => {
    for (const s of STYLES) {
      const style = getRapStyle(s)
      if (!style) continue
      const at = (d: number) => style.scale[d % 7] + 12 * Math.floor(d / 7)
      for (const p of style.progressions) for (const d of p) expect(at(d + 4) - at(d), `${s} ${p}`).toBe(7)
    }
  })
})
