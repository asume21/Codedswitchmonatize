// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { buildFreeplayCompPlan } from '../ChordImproviser'
import { pickBestLoop, rememberBeat, sketchLoop } from '../loopPicker'
import { rapCompBars, tonesOf } from '../rapComp'
import { getSessionSalt, hashString, mulberry32, rerollSessionSalt, setSessionSalt } from '../utils'
import { getRapStyle, setActiveRapStyle, setStyleTake, snareSlots, WAYS, wayFor } from '../../rap/rapStyles'
import { TYPE_BEATS } from '../../rap/typeBeats'

const slotOf = (time: string) => { const [bar, beat, sub] = time.split(':').map(Number); return bar * 16 + beat * 4 + Math.floor(sub) }
const play = (family: string, salt: number, hookMode: boolean, section = 'verse', energy = 0.6) => {
  setSessionSalt(salt)
  setStyleTake(salt)
  return buildFreeplayCompPlan({
    rootMidi: 48, chordIntervals: [0, 3, 7], bars: 4, swing: 0, subGenre: family, energy, density: 0.6, sectionName: section,
    motifSeed: hashString(`chord:${section}:${family}`), kickTimes16ths: [], hookMode, rng: mulberry32(salt),
  })
}
const SALTS = Array.from({ length: 60 }, (_, i) => i * 99991 + 7)
afterEach(() => { setActiveRapStyle(null); setStyleTake(null); rerollSessionSalt(); localStorage.clear() })

describe('the chord rhythm of a rap beat', () => {
  it.each(TYPE_BEATS)('$label: many rhythms really played, leading or behind a lead', ({ family, style }) => {
    setActiveRapStyle(style)
    for (const hook of [true, false]) {
      const played = SALTS.map((salt) => play(family, salt, hook).map((e) => slotOf(e.time)).join())
      const most = Math.max(...played.map((p) => played.filter((q) => q === p).length))
      expect(new Set(played).size, `hook ${hook}`).toBeGreaterThanOrEqual(12)
      expect(most / played.length, `hook ${hook}: one rhythm too often`).toBeLessThanOrEqual(0.25)
    }
  })

  it('stays off the snare, loops its two bars, and is the same every time', () => {
    for (const { family, style, id } of TYPE_BEATS) {
      setActiveRapStyle(style)
      for (const salt of SALTS.slice(0, 20)) for (const hook of [true, false]) {
        const at = play(family, salt, hook).map((e) => slotOf(e.time))
        const snares = snareSlots(getRapStyle(family)!)
        // A steady count and a broken chord go through the snare on purpose.
        if (!['broken', 'pulse'].includes(wayFor(salt, style))) for (const t of at) expect(snares.has(t % 16), `${id} ${salt}`).toBe(false)
        expect(at.filter((t) => t >= 32).map((t) => t - 32), `${id} ${salt}`).toEqual(at.filter((t) => t < 32))
        expect(play(family, salt, hook).map((e) => slotOf(e.time))).toEqual(at)
      }
    }
  })

  it('a new section may change the answer, never the first bar', () => {
    const { family, style } = TYPE_BEATS[0]
    setActiveRapStyle(style)
    for (let turn = 0; turn < 60; turn++) {
      const at = (seed: number) => rapCompBars({ style: getRapStyle(family)!, gesture: 'stabs', turn, seed })
      expect(at(2)[0]).toEqual(at(1)[0])
      expect(at(2)[1].slice(0, 2)).toEqual(at(1)[0].slice(0, 2))
    }
  })

  it.each(TYPE_BEATS)('$label: only one of the chords and the lead is busy', ({ family, style }) => {
    setActiveRapStyle(style)
    for (const salt of SALTS) {
      const way = wayFor(salt, style)
      const chords = play(family, salt, true).filter((e) => slotOf(e.time) < 32)
      const lead = sketchLoop(family, salt)!.lead.filter((n) => n.at < 32)
      if (way === 'loop') expect(chords.length, `${salt}`).toBeLessThanOrEqual(6)
      if (way === 'broken') expect(lead.length, `${salt}`).toBeLessThanOrEqual(4)
      if (way === 'broken' || way === 'pulse') for (const e of chords) expect(slotOf(e.time) % 2, `${salt} uneven`).toBe(0)
      if (way === 'broken') for (const e of chords) expect(typeof e.tones).toBe('number')
    }
  })

  it('every way of playing comes up, and not twice in a row', () => {
    const heard: string[] = []
    for (let i = 0; i < 60; i++) {
      const { family, style } = TYPE_BEATS[(i * 7) % TYPE_BEATS.length]
      setActiveRapStyle(style)
      setSessionSalt(i * 104729 + 11)
      pickBestLoop(family)
      rememberBeat(family)
      heard.push(wayFor(getSessionSalt(), style))
    }
    expect([...new Set(heard)].sort()).toEqual([...WAYS].sort())
    heard.slice(1).forEach((way, i) => expect(way, `beat ${i + 1}`).not.toBe(heard[i]))
  })

  it('a hit never plays a note the chord does not have', () => {
    for (const chord of [[40, 52, 55, 59], [40, 52, 55], [40, 52], [40], []]) {
      for (const tones of ['all', 'upper', 0, 1, 2, 3] as const) {
        const got = tonesOf(chord, tones)
        for (const n of got) expect(chord).toContain(n)
        if (chord.length) expect(got.length).toBeGreaterThan(0)
      }
    }
  })

  it('beats from set 4 still hold one chord a bar there', () => {
    const { family, style } = TYPE_BEATS.find((t) => t.id === 'metro-boomin')!
    setActiveRapStyle(style)
    setStyleTake(7, 4)
    const plan = buildFreeplayCompPlan({
      rootMidi: 48, chordIntervals: [0, 3, 7], bars: 2, swing: 0, subGenre: family, energy: 0.6, density: 0.6, sectionName: 'verse',
      motifSeed: 1, kickTimes16ths: [], compGesture: 'sustain', rng: mulberry32(1),
    })
    expect(plan.map((e) => [slotOf(e.time), e.dur])).toEqual([[0, '1m'], [16, '1m']])
  })
})

it('a new beat does not bring back the lead rhythm of the last ones, whoever the artist', () => {
  const heard: string[] = []
  for (let i = 0; i < 40; i++) {
    const { family, style } = TYPE_BEATS[(i * 7) % TYPE_BEATS.length]
    setActiveRapStyle(style)
    setSessionSalt(i * 7919 + 3)
    pickBestLoop(family)
    rememberBeat(family)
    heard.push(sketchLoop(family, getSessionSalt())!.lead.filter((n) => n.at < 32).map((n) => n.at).join())
  }
  heard.forEach((h, i) => expect(heard.slice(Math.max(0, i - 4), i), `beat ${i}`).not.toContain(h))
})
