import { afterEach, describe, expect, it } from 'vitest'
import { sketchLoop, pickBestLoop } from '../loopPicker'
import { buildFreeplayBassNotes } from '../BassImproviser'
import { rerollSessionSalt, mulberry32, setSessionSalt } from '../utils'
import { getRapStyle, setActiveRapStyle, setStyleTake, snareSlots, TUNE_SHAPES, tuneShapeFor, wayFor } from '../../rap/rapStyles'
import { TYPE_BEATS } from '../../rap/typeBeats'

const SALTS = Array.from({ length: 80 }, (_, i) => i * 99991 + 7)
const tuneOf = (family: string, salt: number) => sketchLoop(family, salt)!.lead.filter((n) => n.at < 32)
afterEach(() => { setActiveRapStyle(null); setStyleTake(null); rerollSessionSalt() })

describe('the lead of a rap beat', () => {
  it.each(TYPE_BEATS)('$label: every shape is easy to hum and leaves room', ({ family, style }) => {
    setActiveRapStyle(style)
    for (const salt of SALTS) {
      const tune = tuneOf(family, salt)
      setStyleTake(salt)
      const snares = snareSlots(getRapStyle(family)!)
      setStyleTake(null)
      const at = tune.map((n) => n.at)
      expect(new Set(at).size).toBe(at.length)
      const way = wayFor(salt, style)
      for (const bar of [0, 1]) expect(at.filter((t) => Math.floor(t / 16) === bar).length).toBeLessThanOrEqual(way === 'loop' ? 8 : way === 'broken' ? 2 : 5)
      expect(at.some((t) => t < 16) && at.some((t) => t >= 16), `${salt}`).toBe(true)
      if (way !== 'loop') for (const t of at) expect(snares.has(t % 16), `${salt} lands on the snare`).toBe(false)
      expect(Math.max(...tune.map((n) => n.midi)) - Math.min(...tune.map((n) => n.midi))).toBeLessThanOrEqual(19)
      // Somewhere in the two bars there is a breath.
      if (way !== 'loop') expect(Math.max(...at.map((t, i) => (at[i + 1] ?? at[0] + 32) - t)), `${salt}`).toBeGreaterThanOrEqual(5)
      expect(tuneOf(family, salt)).toEqual(tune) // the same beat is the same tune
    }
  })

  it('no style is down to a few rhythms any more (2Pac had four)', () => {
    for (const { id, family, style } of TYPE_BEATS) {
      setActiveRapStyle(style)
      const rhythms = new Set(SALTS.map((s) => tuneOf(family, s).map((n) => n.at).join()))
      expect(rhythms.size, id).toBeGreaterThan(30)
    }
  })

  it('new beats use every shape, not only the one the score likes best', () => {
    const heard = new Set(Array.from({ length: 60 }, (_, i) => { setSessionSalt(i * 7777 + 5); return tuneShapeFor(pickBestLoop('trap')) }))
    expect([...heard].sort()).toEqual([...TUNE_SHAPES].sort())
  })
})

describe('the bass of a rap beat', () => {
  it('moves only to notes of the chord, and always lands the 1 on the root', () => {
    for (const { family, style, id } of TYPE_BEATS) {
      setActiveRapStyle(style)
      for (const salt of SALTS) {
        setStyleTake(salt)
        const bass = buildFreeplayBassNotes({
          rootMidi: 36, nextRootMidi: 36, chordIntervals: [0, 3, 7, 10], bars: 2, swing: 0, subGenre: family, energy: 0.7, density: 0.7,
          sectionName: 'verse', motifSeed: 1, kickTimes16ths: [], rng: mulberry32(salt),
        })
        expect(bass[0].pitch, id).toBe('C2')
        for (const n of bass) expect(n.pitch, `${id} ${salt}`).toMatch(/^(C|D#|G|A#)\d$/)
      }
    }
  })
})
