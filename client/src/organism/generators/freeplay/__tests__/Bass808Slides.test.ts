import { afterEach, describe, expect, it } from 'vitest'
import { buildFreeplayBassNotes } from '../BassImproviser'
import { mulberry32, setFreeplaySeed } from '../utils'
import type { FreeplayContext } from '../types'

const ctx = (over: Partial<FreeplayContext> = {}): FreeplayContext => ({
  rootMidi: 41, nextRootMidi: 41, chordIntervals: [0, 3, 7], bars: 4, swing: 0,
  subGenre: 'trap', energy: 0.6, density: 0.6, sectionName: 'drop', motifSeed: 7,
  kickTimes16ths: [], rng: mulberry32(1), ...over,
} as FreeplayContext)
const slot = (t: string) => { const [b, q, s] = t.split(':').map(Number); return b * 16 + q * 4 + s }

describe('808 slides', () => {
  afterEach(() => { setFreeplaySeed(null) })

  it('bends a held note at the end of each answer bar, in the same spot', () => {
    const notes = buildFreeplayBassNotes(ctx())
    const bends = notes.filter((n) => n.slideSemitones)
    expect(bends.map((n) => Math.round(slot(n.time) + n.slideAt16ths!))).toEqual([30, 62])
    expect(new Set(bends.map((n) => n.slideSemitones)).size).toBe(1)
  })

  it('writes the identical line on every rebuild, whatever the dice say', () => {
    setFreeplaySeed(99)
    const line = (r: number) => buildFreeplayBassNotes(ctx({ rng: mulberry32(r) })).map((n) => [n.pitch, n.time, n.slideSemitones, n.slideAt16ths, n.legato])
    expect(line(1)).toEqual(line(2))
  })

  it('leads to the next root when the harmony moves', () => {
    for (const next of [37, 46, 44, 36]) {
      for (const n of buildFreeplayBassNotes(ctx({ nextRootMidi: next })).filter((x) => x.slideSemitones)) {
        expect((((41 + n.slideSemitones!) - next) % 12 + 12) % 12).toBe(0)
        expect(Math.abs(n.slideSemitones!)).toBeLessThanOrEqual(7)
      }
    }
  })

  it('only ever lands on the root, fifth or octave when the chord holds', () => {
    for (const subGenre of ['trap', 'drill']) {
      for (let seed = 0; seed < 40; seed++) {
        for (const n of buildFreeplayBassNotes(ctx({ subGenre, motifSeed: seed }))) {
          if (n.slideSemitones) expect([7, 12]).toContain(n.slideSemitones)
        }
      }
    }
  })

  it('drill also glides note to note, once per answer bar', () => {
    const glides = buildFreeplayBassNotes(ctx({ subGenre: 'drill' })).filter((n) => n.legato)
    expect(glides).toHaveLength(2)
  })
})
