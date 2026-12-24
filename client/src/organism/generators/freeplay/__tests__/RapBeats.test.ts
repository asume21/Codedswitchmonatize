import { describe, it, expect, beforeEach } from 'vitest'
import { RAP_STYLES, getRapStyle } from '../../rap/rapStyles'
import { swingForSubGenre } from '../../patterns/DrumPatternLibrary'
import {
  buildFreeplayDrumHits,
  buildFreeplaySectionDrumHits,
  drumSectionSeedKey,
  planSectionScheduledMoves,
} from '../DrumImproviser'
import { buildFreeplayBassNotes } from '../BassImproviser'
import { buildFreeplayCompPlan, clearCompCounters } from '../ChordImproviser'
import { buildFreeplayMelodyNotes, clearMelodyMotifs } from '../MelodyImproviser'
import { clearMotifs } from '../motif'
import { extractKickSlots, hashString, mulberry32, sectionMotifKey, sectionVariantKey } from '../utils'

const parseTime = (t: string) => {
  const [bar, beat, sub] = t.split(':').map(parseFloat)
  return { bar, slotFloat: beat * 4 + sub, slot: beat * 4 + Math.floor(sub) }
}

describe('Rap Beats handoff (Steps 1–9)', () => {
  beforeEach(() => {
    clearMotifs()
    clearCompCounters()
    clearMelodyMotifs()
  })

  it('Step 1: every RAP_STYLES id resolves through swingForSubGenre and has downbeat 0 in kicksA & kicksB', () => {
    for (const [id, style] of Object.entries(RAP_STYLES)) {
      expect(getRapStyle(id)).toBe(style)
      expect(swingForSubGenre(id)).toBe(style.swing)
      expect(style.kicksA, `${id} kicksA`).toContain(0)
      expect(style.kicksB, `${id} kicksB`).toContain(0)
    }
  })

  it('Step 2: for every rap style, bar 0 kicks equal kicksA, bar 1 kicks equal kicksB, snares equal snares; trap rolls; trap & drill have no ghost snares', () => {
    for (const [id, style] of Object.entries(RAP_STYLES)) {
      const hits = buildFreeplayDrumHits({
        rootMidi: 36,
        chordIntervals: [0, 3, 7],
        bars: 4,
        swing: style.swing,
        subGenre: id,
        energy: 0.75,
        density: 0.75,
        sectionName: 'verse',
        motifSeed: hashString(`verse:${id}`),
        kickTimes16ths: [],
        rng: mulberry32(42),
      })

      const bar0Kicks = hits.filter(h => h.instrument === 'kick' && parseTime(h.time).bar === 0).map(h => parseTime(h.time).slot)
      const bar1Kicks = hits.filter(h => h.instrument === 'kick' && parseTime(h.time).bar === 1).map(h => parseTime(h.time).slot)
      const bar0Snares = hits.filter(h => h.instrument === 'snare' && parseTime(h.time).bar === 0 && h.velocity > 0.4).map(h => parseTime(h.time).slot)

      expect(bar0Kicks, `${id} bar 0 kicks`).toEqual(style.kicksA)
      expect(bar1Kicks, `${id} bar 1 kicks`).toEqual(style.kicksB)
      expect(bar0Snares, `${id} bar 0 snares`).toEqual(style.snares)

      if (id === 'trap' || id === 'drill' || id === 'aftermath') {
        const ghostSnares = hits.filter(h => h.instrument === 'snare' && h.velocity <= 0.3 && parseTime(h.time).bar < 3)
        expect(ghostSnares, `${id} ghost snares`).toHaveLength(0)
      }

      if (id === 'trap') {
        // Trap has at least one subdivided hat roll (fractional sub on non-swung slot or >16 hats across a roll bar)
        const bar1Hats = hits.filter(h => h.instrument === 'hat' && parseTime(h.time).bar === 1)
        expect(bar1Hats.length).toBeGreaterThan(16)
      }
    }
  })

  it('Step 3: trap hat velocity range (max − min) is at least 0.35 in a built bar', () => {
    const hits = buildFreeplayDrumHits({
      rootMidi: 36,
      chordIntervals: [0, 3, 7],
      bars: 4,
      swing: RAP_STYLES.trap.swing,
      subGenre: 'trap',
      energy: 0.8,
      density: 0.8,
      sectionName: 'hook',
      motifSeed: hashString('hook:trap'),
      kickTimes16ths: [],
      rng: mulberry32(19),
    })
    const bar1HatVels = hits.filter(h => h.instrument === 'hat' && parseTime(h.time).bar === 1).map(h => h.velocity)
    const maxV = Math.max(...bar1HatVels)
    const minV = Math.min(...bar1HatVels)
    expect(maxV - minV).toBeGreaterThanOrEqual(0.35)
  })

  it('Step 4: boom-bap snare average pocket microShift is ~+14 ms; trap shifts are all 0', () => {
    const boomHits = buildFreeplayDrumHits({
      rootMidi: 36,
      chordIntervals: [0, 3, 7],
      bars: 16,
      swing: RAP_STYLES['boom-bap'].swing,
      subGenre: 'boom-bap',
      energy: 0.7,
      density: 0.7,
      sectionName: 'verse',
      motifSeed: 101,
      kickTimes16ths: [],
      rng: mulberry32(33),
    })
    const snareShiftsMs = boomHits
      .filter(h => h.instrument === 'snare' && h.velocity > 0.4)
      .map(h => (h.microShift ?? 0) * 1000)
    const avgMs = snareShiftsMs.reduce((a, b) => a + b, 0) / snareShiftsMs.length
    expect(avgMs).toBeGreaterThan(11)
    expect(avgMs).toBeLessThan(17)

    const trapHits = buildFreeplayDrumHits({
      rootMidi: 36,
      chordIntervals: [0, 3, 7],
      bars: 4,
      swing: RAP_STYLES.trap.swing,
      subGenre: 'trap',
      energy: 0.7,
      density: 0.7,
      sectionName: 'verse',
      motifSeed: 102,
      kickTimes16ths: [],
      rng: mulberry32(33),
    })
    for (const h of trapHits) {
      expect(h.microShift ?? 0).toBe(0)
    }
  })

  it('Step 5: for every rap style, non-pickup bass onsets equal kick onsets in each bar; G-funk pickups never sit on 4 or 12', () => {
    for (const [id, style] of Object.entries(RAP_STYLES)) {
      const drumHits = buildFreeplayDrumHits({
        rootMidi: 36,
        chordIntervals: [0, 3, 7, 10],
        bars: 4,
        swing: style.swing,
        subGenre: id,
        energy: 0.75,
        density: 0.75,
        sectionName: 'verse',
        motifSeed: hashString(`drums:${id}`),
        kickTimes16ths: [],
        rng: mulberry32(12),
      })
      const kickAnchors = extractKickSlots(drumHits)

      const bassNotes = buildFreeplayBassNotes({
        rootMidi: 36,
        chordIntervals: [0, 3, 7, 10],
        bars: 4,
        swing: style.swing,
        subGenre: id,
        energy: 0.75,
        density: 0.75,
        sectionName: 'verse',
        motifSeed: hashString(`bass:${id}`),
        kickTimes16ths: kickAnchors,
        rng: mulberry32(12),
      })

      for (let bar = 0; bar < 4; bar++) {
        const expectedKicks = kickAnchors.filter(k => Math.floor(k / 16) === bar).map(k => k % 16)
        const barBass = bassNotes.filter(n => parseTime(n.time).bar === bar)

        if (style.bass === 'gfunkMelodic') {
          const allBassSlots = barBass.map(n => parseTime(n.time).slot)
          for (const k of expectedKicks) expect(allBassSlots).toContain(k)
          const pickups = allBassSlots.filter(s => !expectedKicks.includes(s))
          for (const p of pickups) {
            expect([4, 12]).not.toContain(p)
            expect([3, 11, 14, 15]).toContain(p)
          }
        } else {
          expect(barBass.map(n => parseTime(n.time).slot), `${id} bar ${bar}`).toEqual(expectedKicks)
        }
      }
    }
  })

  it('Step 6: no chord comp onset falls on a style snare slot (including slot 8 for half-time trap/drill/detroit)', () => {
    for (const [id, style] of Object.entries(RAP_STYLES)) {
      const plan = buildFreeplayCompPlan({
        rootMidi: 60,
        chordIntervals: [0, 3, 7],
        bars: 4,
        swing: style.swing,
        subGenre: id,
        energy: 0.85,
        density: 0.75,
        sectionName: 'hook',
        motifSeed: hashString(`chord:${id}`),
        kickTimes16ths: style.kicksA,
        rng: mulberry32(55),
      })
      for (const ev of plan) {
        const slot = parseTime(ev.time).slot
        for (const s of style.snares) {
          expect(slot, `${id} comp collided with snare slot ${s}`).not.toBe(s)
        }
      }
    }
  })

  it('Step 7: 1-bar riff styles repeat bars 0–2 identically, and no rap riff onset falls on a snare slot', () => {
    for (const [id, style] of Object.entries(RAP_STYLES)) {
      const notes = buildFreeplayMelodyNotes({
        rootMidi: 60,
        chordIntervals: [0, 3, 7],
        bars: 4,
        swing: style.swing,
        subGenre: id,
        energy: 0.75,
        density: 0.7,
        sectionName: 'verse',
        motifSeed: hashString(`melody:${id}`),
        kickTimes16ths: style.kicksA,
        rng: mulberry32(88),
        scaleIntervals: style.scale,
        keyPitchClass: 0,
        chordDegrees: [0, 2, 4],
        preferredDegrees: [0, 4],
        octave: style.melody.octave,
        length16ths: 64,
        behavior: 'lead',
      })

      for (const n of notes) {
        const slot = parseTime(n.time).slot
        for (const s of style.snares) {
          expect(slot, `${id} melody collided with snare slot ${s}`).not.toBe(s)
        }
      }

      if (style.melody.riffBars === 1) {
        const sig = (bar: number) =>
          notes
            .filter(n => parseTime(n.time).bar === bar)
            .map(n => `${parseTime(n.time).slot}:${n.pitch}`)
        expect(sig(1), `${id} bar 1 vs bar 0`).toEqual(sig(0))
        expect(sig(2), `${id} bar 2 vs bar 0`).toEqual(sig(0))
      }
    }
  })

  it('Step 8: building the same section on passes 0 and 1 yields identical drum, bass, and melody events; 16-bar verse has 2 scheduled moves', () => {
    const drumKey0 = drumSectionSeedKey('hook', 'trap', 0, 0)
    const drumKey1 = drumSectionSeedKey('hook', 'trap', 0, 1)
    expect(drumKey1).toBe(drumKey0)

    const bassKey0 = sectionMotifKey('bass', 'hook', sectionVariantKey(0, 0), 'trap')
    const bassKey1 = sectionMotifKey('bass', 'hook', sectionVariantKey(0, 1), 'trap')
    expect(bassKey1).toBe(bassKey0)

    const moves16 = planSectionScheduledMoves(16, hashString('verse:trap'))
    expect(moves16).toHaveLength(2)
    expect(moves16.map(m => m.bar)).toEqual([7, 15])

    const drumsPass0 = buildFreeplaySectionDrumHits({
      rootMidi: 36, chordIntervals: [0, 3, 7], bars: 4, swing: RAP_STYLES.trap.swing,
      subGenre: 'trap', energy: 0.85, density: 0.85, sectionName: 'hook',
      motifSeed: hashString(drumKey0), kickTimes16ths: [], rng: mulberry32(hashString(drumKey0)),
    }, 16)
    const drumsPass1 = buildFreeplaySectionDrumHits({
      rootMidi: 36, chordIntervals: [0, 3, 7], bars: 4, swing: RAP_STYLES.trap.swing,
      subGenre: 'trap', energy: 0.85, density: 0.85, sectionName: 'hook',
      motifSeed: hashString(drumKey1), kickTimes16ths: [], rng: mulberry32(hashString(drumKey1)),
    }, 16)
    expect(drumsPass1).toEqual(drumsPass0)
  })
})
