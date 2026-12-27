import { describe, expect, it, vi } from 'vitest'
vi.mock('tone', () => ({}))
import { DEFAULT_HAT_AMOUNT } from '../hatAmount'
import { setPartAmount } from '../partAmount'

const note = (time: string, pitch: string, dur = '0:0:1') => ({ time, dur, vel: 0.8, pitch })
const len = (dur: string) => Number(dur.split(':')[2])
const riff = [note('0:0:0', 'C4'), note('0:0:3', 'D4'), note('0:2:0', 'E4'), note('0:3:3', 'G4'), note('1:0:0', 'A4', '0:0:16')]
const at = (amount: number, over = false) => setPartAmount(riff, amount, len, over)

describe('Density on the bass, chords and lead', () => {
  it('leaves the part exactly as written at the default', () => {
    expect(at(DEFAULT_HAT_AMOUNT)).toEqual(riff)
    expect(at(NaN)).toEqual(riff)
  })
  it('thins from the weakest notes and never goes silent', () => {
    expect(at(0.3).map((n) => n.time)).toEqual(['0:0:0', '0:2:0', '1:0:0'])
    expect(at(0).map((n) => n.time)).toEqual(['0:0:0', '1:0:0'])
  })
  it('fills gaps with notes the part already plays, quieter', () => {
    const extra = at(1).slice(riff.length)
    expect(extra.map((n) => [n.time, n.pitch])).toEqual([['0:1:2', 'D4'], ['0:2:2', 'E4'], ['0:3:0', 'E4']])
    expect(extra.every((n) => n.vel < 0.8)).toBe(true)
  })
  it('strikes a held note again only where that suits the part, and never overlaps it', () => {
    expect(at(1).some((n) => n.time.startsWith('1:') && n.time !== '1:0:0')).toBe(false)
    const over = at(1, true)
    expect(over.filter((n) => n.time.startsWith('1:'))).toHaveLength(4)
    expect(over.find((n) => n.time === '1:0:0')!.dur).toBe('0:0:6')
  })
  it('only adds as it goes up', () => {
    for (let a = 0; a < 0.95; a += 0.05) {
      const next = at(a + 0.05, true).map((n) => n.time)
      for (const n of at(a, true)) expect(next).toContain(n.time)
    }
  })
})
