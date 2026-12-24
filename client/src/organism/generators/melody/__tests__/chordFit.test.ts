import { describe, expect, it } from 'vitest'
import { HarmonyTimeline, flourishIndex, leadLift, settleOnChord } from '../chordFit'

const Fm = new Set([5, 8, 0])

describe('settleOnChord', () => {
  it('moves a note that rubs a half-step onto the chord tone (C# over F minor → C)', () => {
    expect(settleOnChord(73, Fm)).toBe(72)
    expect(settleOnChord(67, Fm)).toBe(68)
  })
  it('leaves chord tones and open colours alone', () => {
    expect(settleOnChord(72, Fm)).toBe(72)
    expect(settleOnChord(70, Fm)).toBe(70)
  })
})

describe('HarmonyTimeline', () => {
  it('keeps the old chord sounding until the bar line of the announced one', () => {
    const h = new HarmonyTimeline()
    h.set(0, [53, 56, 60])
    h.set(1536, [49, 53, 56])
    expect(h.at(1500)!.has(0)).toBe(true)
    expect(h.at(1536)!.has(1)).toBe(true)
    expect(h.at(1536)!.has(0)).toBe(false)
  })
  it('a changed plan for the same bar replaces the first one', () => {
    const h = new HarmonyTimeline()
    h.set(0, [60]); h.set(768, [61]); h.set(768, [62])
    expect([...h.at(800)!]).toEqual([2])
  })
})

describe('leadLift', () => {
  it('lifts a buried line clear of the chords in whole octaves', () => {
    expect(leadLift([53, 56, 60], [40, 100], 0)).toBe(24)
    expect(leadLift([60, 65, 68], [40, 100], 0)).toBe(12)
  })
  it('holds its register between phrases, and respects the instrument', () => {
    expect(leadLift([57, 58, 59], [40, 100], 12)).toBe(12)
    expect(leadLift([48, 50, 52], [36, 64], 0)).toBe(12)
  })
})

it('one flourish per phrase, on the longest note of the answer', () => {
  expect(flourishIndex([1, 0.2, 0.2, 0.5, 0.2])).toBe(3)
  expect(flourishIndex([])).toBe(-1)
})
