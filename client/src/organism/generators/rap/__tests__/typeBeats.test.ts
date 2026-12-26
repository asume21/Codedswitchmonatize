import { afterEach, describe, expect, it } from 'vitest'
import { getTypeBeat, toTypeBeatId, TYPE_BEATS } from '../typeBeats'
import { chordsFor, chordsForTake, compTurnFor, getRapStyle, kicksFor, kicksForTake, RAP_STYLES, setActiveRapStyle, setStyleTake } from '../rapStyles'
import { buildFreeplayDrumHits } from '../../freeplay/DrumImproviser'
import { hashString, mulberry32 } from '../../freeplay/utils'
import { swingForSubGenre } from '../../patterns/DrumPatternLibrary'
import { INSTRUMENT_PERFORMERS } from '../../../performers/InstrumentRegistry'
import { cloneDefaultScenes, MODE_CELLS, SCALES, STYLE_OPTIONS, styleForFamily } from '../../../../features/organism/live/liveModel'

const rap = TYPE_BEATS.flatMap((t) => (t.style ? [{ ...t, style: t.style }] : []))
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
      const { label: _l, references: _r, ...rules } = getTypeBeat(toTypeBeatId(family))!.style!
      const { label: _l2, references: _r2, ...base } = RAP_STYLES[family]
      expect(rules, family).toEqual(base)
    }
    expect(toTypeBeatId('trap')).toBe('metro-boomin')
  })

  it.each(rap)('$label follows the rules every beat needs', ({ style }) => {
    expect(kicksFor(style)[0]).toEqual([style.kicksA, style.kicksB])
    expect(kicksFor(style).length).toBeGreaterThanOrEqual(5)
    expect(chordsFor(style).length).toBeGreaterThanOrEqual(6)
    for (const bar of kicksFor(style).flat()) {
      expect(bar).toContain(0)
      expect(bar.filter((k) => style.snares.includes(k))).toEqual([])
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
    expect(kicksForTake(trap, 404)).toEqual([trap.kicksA, trap.kicksB])
    expect(chordsForTake(trap, 404)).toEqual(trap.progressions[404 % 3])
    expect(compTurnFor(404)).toBe(0)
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
    const zay = getTypeBeat('zaytoven')!.style!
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
