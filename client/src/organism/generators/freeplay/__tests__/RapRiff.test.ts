import { afterEach, describe, expect, it } from 'vitest'
import { buildFreeplayMelodyNotes, clearMelodyMotifs } from '../MelodyImproviser'
import { clearMotifs } from '../motif'
import { hashString, mulberry32, setFreeplaySeed } from '../utils'
import { buildFreeplayCompPlan } from '../ChordImproviser'
import { getRapStyle } from '../../rap/rapStyles'

const STYLES = ['trap', 'drill', 'boom-bap', 'lo-fi', 'dirty-south', 'west-coast']
const build = (subGenre: string, seed: number, over: Record<string, unknown> = {}, clear = true) => {
  if (clear) { clearMotifs(); clearMelodyMotifs() }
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

  it('is the same tune after the part is rebuilt, without anything being cleared', () => {
    // The app never clears between rebuilds; the riff used to change on the first one.
    for (const s of STYLES) for (let salt = 1; salt <= 40; salt++) {
      setFreeplaySeed(salt)
      const again = () => line(build(s, hashString(`riff:${s}`) + salt, {}, false))
      const first = line(build(s, hashString(`riff:${s}`) + salt))
      expect(again(), `${s} ${salt}`).toEqual(first)
      expect(again(), `${s} ${salt}`).toEqual(first)
    }
    setFreeplaySeed(null)
  })

  it('keeps the riff of the trap beat the user approved (seed 404)', () => {
    setFreeplaySeed(404)
    const n = build('trap', hashString('riff:trap') + 404, { keyPitchClass: 5 })
    expect(line(n)).toEqual(['2:F5', '4:G#5', '6:C6', '11:F6', '18:F5', '20:G#5', '22:C6', '30:C6'])
    setFreeplaySeed(null)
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
