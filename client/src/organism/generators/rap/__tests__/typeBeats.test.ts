import { afterEach, describe, expect, it } from 'vitest'
import { getTypeBeat, toTypeBeatId, TYPE_BEATS } from '../typeBeats'
import {
  chordsFor, chordsForTake, compTurnFor, compTurns, feelIndex, feelsFor, getRapStyle, kicksFor, kicksForTake, RAP_STYLES, setActiveRapStyle, setStyleTake, snareSlots,
} from '../rapStyles'
import { BEAT_BOOKS, bookOf, drumsOf } from '../beatBooks'
import { buildFreeplayDrumHits } from '../../freeplay/DrumImproviser'
import { hashString, mulberry32 } from '../../freeplay/utils'
import { swingForSubGenre } from '../../patterns/DrumPatternLibrary'
import { INSTRUMENT_PERFORMERS } from '../../../performers/InstrumentRegistry'
import { cloneDefaultScenes, MODE_CELLS, SCALES, STYLE_OPTIONS, styleForFamily } from '../../../../features/organism/live/liveModel'

const rap = TYPE_BEATS
const NEW_IN_3 = ['phonk', 'bounce', 'afrobeat', 'jersey-club', 'reggaeton', 'chill']
const kicks = (family: string) =>
  buildFreeplayDrumHits({
    rootMidi: 36, chordIntervals: [0, 3, 7], bars: 2, swing: 0, subGenre: family, energy: 0.7, density: 0.7,
    sectionName: 'verse', motifSeed: hashString('x'), kickTimes16ths: [], rng: mulberry32(1),
  }).filter((h) => h.instrument === 'kick' && h.time.startsWith('0:')).map((h) => {
    const [, beat, sub] = h.time.split(':').map(parseFloat)
    return beat * 4 + Math.floor(sub)
  })

afterEach(() => { setActiveRapStyle(null); setStyleTake(null) })

describe('type beats', () => {
  it('replaces every genre name on the menu', () => {
    expect(STYLE_OPTIONS.map((s) => s.id)).toEqual(TYPE_BEATS.map((t) => t.id))
    for (const s of STYLE_OPTIONS) expect(s.label).toMatch(/ type beat$/)
    expect(new Set(TYPE_BEATS.map((t) => t.id)).size).toBe(TYPE_BEATS.length)
    for (const m of Object.values(MODE_CELLS)) expect(getTypeBeat(m.defaultStyle)).not.toBeNull()
    for (const s of cloneDefaultScenes()) expect(getTypeBeat(s.style)).not.toBeNull()
  })

  it('keeps the approved trap beat: the first type beat of a family changes no rule', () => {
    for (const family of Object.keys(RAP_STYLES)) {
      const { label: _l, references: _r, ...rules } = getTypeBeat(toTypeBeatId(family))!.style
      const { label: _l2, references: _r2, ...base } = RAP_STYLES[family]
      expect(rules, family).toEqual(base)
    }
    expect(toTypeBeatId('trap')).toBe('metro-boomin')
  })

  it.each(rap)('$label follows the rules every beat needs', ({ style }) => {
    expect(kicksFor(style)[0]).toEqual([style.kicksA, style.kicksB])
    // Every bar of a Jersey club beat is one kick figure, so it has fewer to give.
    expect(kicksFor(style).length).toBeGreaterThanOrEqual(style.id === 'jersey-club' ? 10 : 18)
    expect(chordsFor(style).length).toBeGreaterThanOrEqual(19)
    expect(feelsFor(style).length).toBeGreaterThanOrEqual(9)
    expect(compTurns()).toBe(240)
    for (const bar of kicksFor(style).flat()) {
      expect(bar).toContain(0)
      // In club music the kick lands under the clap on purpose.
      if (style.id !== 'jersey-club') expect(bar.filter((k) => style.snares.includes(k))).toEqual([])
    }
    for (const feel of feelsFor(style)) {
      const played = { ...style, ...feel }
      for (const line of feel.hatBars ?? []) expect(line).toMatch(style.hats === 'drillSkip' ? /^[x.]{12}$/ : /^[xo.]{16}$/)
      for (const line of feel.bassBars ?? []) expect(line.every((s) => s >= 0 && s < 16)).toBe(true)
      if (feel.bassBars) expect(feel.bassBars.map((b) => b[0])).toEqual([0, 0])
      if (feel.percBar) expect(feel.percBar).toMatch(/^[x.]{16}$/)
      if (feel.snaresB) for (const [, b] of kicksFor(style)) expect(b.filter((k) => feel.snaresB!.includes(k))).toEqual([])
      expect([...snareSlots(played)]).toEqual(expect.arrayContaining(style.snares)) // the backbeat stays
    }
    // A diminished chord never settles, so no loop may use one.
    for (const degree of chordsFor(style).flat()) {
      const tone = (n: number) => style.scale[n % 7] + 12 * Math.floor(n / 7)
      expect(tone(degree + 4) - tone(degree), `degree ${degree}`).not.toBe(6)
    }
    for (const role of ['lead', 'bass', 'chord'] as const) {
      expect(style.band[role].length).toBeGreaterThan(0)
      for (const id of style.band[role]) {
        expect(INSTRUMENT_PERFORMERS.find((p) => p.id === id)?.roles, `${id} as ${role}`).toContain(role)
      }
    }
    // The menu sends the scale by name; an unknown one silently became minor.
    expect(Object.values(SCALES).map(String)).toContain(String(style.scale))
  })

  it('still plays the approved trap beat, note for note, on its own number', () => {
    const { trap } = RAP_STYLES
    setStyleTake(404, 3) // the set it was heard in
    expect(kicksForTake(trap, 404)).toEqual([trap.kicksA, trap.kicksB])
    expect(chordsForTake(trap, 404)).toEqual(trap.progressions[404 % 3])
    expect(compTurnFor(404)).toBe(0)
    expect(feelsFor(trap)[feelIndex(5, 404)]).toEqual({}) // its own hats
  })

  // Frozen copies of what these numbers played before each artist had a book.
  it('replays a beat saved before the artists had their own books, note for note', () => {
    const zay = getTypeBeat('zaytoven')!.style
    setStyleTake(5, 1)
    expect(kicksFor(zay)).toEqual([
      [[0, 6, 11], [0, 3, 11, 14]], [[0, 6, 10], [0, 6, 11, 14]], [[0, 3, 10], [0, 3, 10, 14]],
      [[0, 6, 14], [0, 3, 6, 10]], [[0, 10], [0, 6, 10, 14]], [[0, 3, 6], [0, 3, 11, 14]],
    ])
    expect(chordsFor(zay)).toEqual([[0, 5], [0, 3], [0, 6], [0, 2], [0, 4], [0, 5, 6, 0], [0, 6, 5, 6], [0, 3, 5, 6], [0, 5, 2, 6]])
    expect(feelsFor(zay)).toEqual([{}])
    setActiveRapStyle(zay)
    const old = getRapStyle('trap')!
    expect(old.hatBars).toBeUndefined()
    setStyleTake(5) // a new beat with the same number is its own beat
    expect(getRapStyle('trap')).not.toBe(old)
  })

  it('gives every type beat its own book', () => {
    expect(Object.keys(BEAT_BOOKS).sort()).toEqual(TYPE_BEATS.map((t) => t.id).sort())
    for (const bad of ['__proto__', 'constructor', 'toString', '', null, undefined]) expect(bookOf(bad)).toBeNull()
  })

  it('no two artists are close: kicks, chords, hats and drum sounds are mostly their own', () => {
    const shared = <T,>(a: T[], b: T[]) => {
      const has = new Set(b.map((x) => JSON.stringify(x)))
      return a.filter((x) => has.has(JSON.stringify(x))).length
    }
    setStyleTake(null, 3) // what each book writes out
    for (const a of rap) for (const b of rap) {
      if (a.id >= b.id) continue
      const pair = `${a.id} / ${b.id}`
      const sameFamily = a.family === b.family
      expect(shared(kicksFor(a.style), kicksFor(b.style)), `kicks ${pair}`).toBeLessThanOrEqual(sameFamily ? 0 : 1)
      expect(shared(chordsFor(a.style), chordsFor(b.style)), `chords ${pair}`).toBeLessThanOrEqual(3)
      if (sameFamily) expect(shared(feelsFor(a.style), feelsFor(b.style)), `hats ${pair}`).toBe(0)
    }
    for (const a of TYPE_BEATS) for (const b of TYPE_BEATS) {
      if (a.id >= b.id) continue
      const pair = `${a.id} / ${b.id}`
      const sameFamily = a.family === b.family
      const [x, y] = [BEAT_BOOKS[a.id].drums, BEAT_BOOKS[b.id].drums]
      for (const voice of ['kick', 'snare', 'hatClosed', 'hatOpen', 'perc'] as const) {
        const limit = sameFamily ? 0 : voice === 'hatClosed' ? 4 : 2
        expect(shared(x[voice], y[voice]), `${voice} ${pair}`).toBeLessThanOrEqual(limit)
      }
    }
  })

  it('beats from before set 3 keep the general rules, their old kicks and the two old open hats', () => {
    for (const { id, family, style } of TYPE_BEATS.filter((t) => t.style.since)) {
      setActiveRapStyle(style)
      const rules = (set: 1 | 2 | 3) => { setStyleTake(7, set); return getRapStyle(family) }
      expect([rules(1), rules(2)], family).toEqual([null, null])
      expect(rules(3)?.beat).toBe(id)
      const heard = (set: 1 | 2) => new Set(Array.from({ length: 60 }, (_, seed) => { setStyleTake(seed, set); return kicks(family).join() })).size
      expect(heard(2), family).toBeGreaterThanOrEqual(4)
      expect(heard(1), family).toBe(1)
    }
    expect(TYPE_BEATS.filter((t) => t.style.since).map((t) => t.family)).toEqual(NEW_IN_3)
    for (const { id } of TYPE_BEATS) {
      expect(drumsOf(id, 2)?.hatOpen.map((f) => f.split('/').pop()), id).toEqual(['hat-open.wav', 'hat-open-2.wav'])
      expect(new Set(drumsOf(id, 3)?.hatOpen).size, id).toBe(3)
    }
  })

  it('grows a book only out of what the artist already plays', () => {
    for (const { id, style } of TYPE_BEATS) {
      const written = (setStyleTake(null, 3), { kicks: kicksFor(style), chords: chordsFor(style), feels: feelsFor(style) })
      setStyleTake(null)
      const json = (xs: unknown[]) => new Set(xs.map((x) => JSON.stringify(x)))
      const [first, second] = [json(written.kicks.map((k) => k[0])), json(written.kicks.map((k) => k[1]))]
      for (const [a, b] of kicksFor(style)) {
        expect(first.has(JSON.stringify(a)) || second.has(JSON.stringify(a)), id).toBe(true)
        expect(first.has(JSON.stringify(b)) || second.has(JSON.stringify(b)), id).toBe(true)
      }
      const moves = (loop: number[]) => loop.map((d, i) => `${d}>${loop[(i + 1) % loop.length]}`)
      const known = new Set(written.chords.flatMap(moves))
      for (const loop of chordsFor(style)) for (const move of moves(loop)) expect(known.has(move), `${id} ${loop}`).toBe(true)
      // What the book wrote is still in there, in its old places.
      expect(kicksFor(style).slice(0, written.kicks.length)).toEqual(written.kicks)
      expect(feelsFor(style).slice(0, written.feels.length)).toEqual(written.feels)
    }
  })

  it('gives Memphis its cowbell, on its own rhythm and never as a clap', () => {
    expect(drumsOf('three-6-mafia', 3)?.perc).toEqual(['/api/samples/percussion_cowbell-808.wav'])
    expect(drumsOf('three-6-mafia', 2)?.perc).toEqual(['Clap - Tape.wav', 'Clap - Vinyl 1.wav', 'Perc - Analog 2.wav'])
    const memphis = getTypeBeat('three-6-mafia')!.style
    expect(memphis.clapLayer).toBe(false)
    for (const feel of feelsFor(memphis)) expect(feel.percBar).toContain('x')
  })

  it('keeps what makes Jersey club and dembow what they are, in every beat', () => {
    for (let seed = 0; seed < 60; seed++) {
      setStyleTake(seed)
      const club = getRapStyle('jersey-club')!
      expect(club.kicksA.filter((k) => k >= 8).length).toBeGreaterThanOrEqual(2)
      expect([...snareSlots(getRapStyle('reggaeton')!)].sort((a, b) => a - b)).toEqual([3, 6, 11, 14])
    }
  })

  it('holds one kick pattern and one chord loop for the whole beat', () => {
    setStyleTake(7)
    const first = getRapStyle('trap')!
    expect(first.progressions).toHaveLength(1)
    expect(getRapStyle('trap')).toBe(first)
    expect(kicks('trap')).toEqual(first.kicksA)
  })

  it('no two type beats share the same drums, harmony and band', () => {
    const prints = rap.map(({ style: { label: _l, references: _r, ...rules } }) => JSON.stringify(rules))
    expect(new Set(prints).size).toBe(prints.length)
  })

  it('the band reads the type beat, and only for its own family', () => {
    const zay = getTypeBeat('zaytoven')!.style
    expect(setActiveRapStyle(zay)).toBe(true)
    expect(setActiveRapStyle(zay)).toBe(false)
    expect(kicks('trap')).toEqual(zay.kicksA)
    expect(kicks('drill')).toEqual(RAP_STYLES.drill.kicksA)
    setActiveRapStyle(getTypeBeat('mobb-deep')!.style)
    expect(swingForSubGenre('boom-bap')).toBe(0.22)
    setActiveRapStyle(null)
    expect(getRapStyle('trap')).toBe(RAP_STYLES.trap)
  })

  it('loads old saved styles and refuses tampered ones', () => {
    expect(toTypeBeatId('phonk')).toBe('three-6-mafia')
    expect(toTypeBeatId('zaytoven')).toBe('zaytoven')
    for (const bad of ['__proto__', 'constructor', '<img src=x onerror=alert(1)>', '', null, undefined, 7, {}]) {
      expect(toTypeBeatId(bad)).toBeNull()
    }
  })

  it('keeps the chosen type beat when the engine only reports its family', () => {
    expect(styleForFamily('zaytoven', 'trap')).toBe('zaytoven')
    expect(styleForFamily('zaytoven', 'drill')).toBe('pop-smoke')
    expect(styleForFamily('zaytoven', 'house')).toBeNull()
  })
})
