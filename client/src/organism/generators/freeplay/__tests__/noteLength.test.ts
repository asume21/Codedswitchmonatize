import { describe, expect, it, vi } from 'vitest'
vi.mock('tone', () => ({}))
import { DEFAULT_NOTE_LENGTH, setNoteLength } from '../noteLength'

const note = (time: string, dur: number) => ({ time, dur: `0:0:${dur}` })
const len = (dur: string) => Number(dur.split(':')[2])
const riff = [note('0:0:0', 2), note('0:2:0', 4), note('1:0:0', 4), note('1:2:0', 4)]
const at = (amount: number, bars = 2, fewer = false) => setNoteLength(riff, amount, len, bars, fewer).map((n) => [n.time, len(n.dur)])

describe('Note length on the chords and lead', () => {
  it('leaves the part exactly as written in the middle', () => {
    expect(setNoteLength(riff, DEFAULT_NOTE_LENGTH, len, 2, true)).toEqual(riff)
    expect(setNoteLength(riff, NaN, len, 2, true)).toEqual(riff)
  })
  it('turned down, cuts every note short and drops none', () => {
    expect(at(0)).toEqual([['0:0:0', 0.6], ['0:2:0', 1.2], ['1:0:0', 1.2], ['1:2:0', 1.2]])
  })
  it('turned up, rings to the next note', () => {
    expect(at(1)).toEqual([['0:0:0', 7.75], ['0:2:0', 7.75], ['1:0:0', 7.75], ['1:2:0', 7.75]])
    expect(at(0.75)[0][1]).toBeCloseTo(4.88, 1)
  })
  it('never rings past its chord', () => {
    const last = [note('0:3:0', 1), note('1:2:0', 1)]
    expect(setNoteLength(last, 1, len, 1, false).map((n) => len(n.dur))).toEqual([3.75, 7.75])
    expect(setNoteLength(last, 1, len, 2, false).map((n) => len(n.dur))).toEqual([11.75, 7.75])
  })
  it('chords at the top are struck once and held for as long as the harmony stays', () => {
    expect(at(1, 2, true)).toEqual([['0:0:0', 31.75]])
    expect(at(1, 1, true)).toEqual([['0:0:0', 15.75], ['1:0:0', 15.75]])
    expect(at(0.75, 2, true)).toHaveLength(2)
  })
  it('treats notes struck together as one hit', () => {
    const octaves = [note('0:0:0', 4), note('0:0:0', 4), note('0:2:0', 4)]
    expect(setNoteLength(octaves, 1, len, 1, false).map((n) => len(n.dur))).toEqual([7.75, 7.75, 7.75])
  })
})
