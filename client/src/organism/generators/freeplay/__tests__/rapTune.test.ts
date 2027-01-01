import { afterEach, describe, expect, it } from 'vitest'
import { sketchLoop, pickBestLoop } from '../loopPicker'
import { buildFreeplayMelodyNotes } from '../MelodyImproviser'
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

describe('the second riff, for the hook', () => {
  const riff = (family: string, salt: number, sectionName: string, set: 6 | 7 = 7, secondRiff = sectionName.startsWith('drop')) => {
    setSessionSalt(salt); setStyleTake(salt, set)
    const style = getRapStyle(family)!
    return buildFreeplayMelodyNotes({
      rootMidi: 36, chordIntervals: [0, 3, 7], bars: 2, swing: 0, subGenre: family, energy: 0.7, density: 0.7, sectionName, motifSeed: 0,
      kickTimes16ths: [], scaleIntervals: style.scale, keyPitchClass: 0, chordDegrees: [], preferredDegrees: [], octave: 5, length16ths: 32,
      behavior: 'lead', secondRiff, rng: mulberry32(salt),
    })
  }
  const said = (notes: ReturnType<typeof riff>) => notes.map((n) => `${n.time}:${n.pitch}`)

  it.each(TYPE_BEATS)('$label: another riff, out of the same one, and the same each time the hook comes', ({ family, style }) => {
    setActiveRapStyle(style)
    for (const salt of SALTS) {
      const verse = riff(family, salt, 'verse'), hook = riff(family, salt, 'drop')
      expect(said(hook), `${salt}`).not.toEqual(said(verse))
      expect(said(riff(family, salt, 'drop2'))).toEqual(said(hook))
      // Written while the breakdown is still playing, it is already whole.
      expect(said(riff(family, salt, 'breakdown', 7, true))).toEqual(said(hook))
      // The verse is still the beat's riff, before and after.
      expect(said(riff(family, salt, 'build'))).toEqual(said(verse))
      // Related: it shares most of its rhythm with the riff, in one bar or the other.
      const slots = (notes: typeof verse) => new Set(notes.map((n) => n.time.split(':').slice(1).join(':')))
      const own = slots(verse)
      expect([...slots(hook)].filter((t) => own.has(t)).length / slots(hook).size, `${salt}`).toBeGreaterThanOrEqual(0.99)
      expect(hook.some((n) => n.time.startsWith('0')) && hook.some((n) => n.time.startsWith('1'))).toBe(true)
      expect(new Set(hook.map((n) => n.time)).size).toBe(hook.length)
    }
  })

  it('older beats, and a band told to keep one riff, do', () => {
    for (const { family, style } of TYPE_BEATS) {
      setActiveRapStyle(style)
      for (const salt of SALTS.slice(0, 20)) {
        expect(said(riff(family, salt, 'drop', 6))).toEqual(said(riff(family, salt, 'verse', 6)))
        expect(said(riff(family, salt, 'drop', 7, false))).toEqual(said(riff(family, salt, 'verse')))
      }
    }
  })
})
