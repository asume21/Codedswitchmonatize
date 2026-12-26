import { describe, expect, it } from 'vitest'
import { DEFAULT_HAT_AMOUNT, setHatAmount } from '../hatAmount'
import { DrumInstrument, type DrumHit } from '../../types'

const hit = (instrument: DrumInstrument, time: string, velocity = 0.5): DrumHit => ({ instrument, time, velocity })
const hat = (time: string, velocity?: number) => hit(DrumInstrument.Hat, time, velocity)
const beat = [
  hit(DrumInstrument.Kick, '0:0:0'), hit(DrumInstrument.Snare, '0:2:0'),
  hat('0:0:0'), hat('0:0:2'), hat('0:1:0'), hat('0:1:2'), hat('0:2:0'), hat('0:2:2'), hat('0:3:0'), hat('0:3:2'), hat('0:3:2.5'),
  hit(DrumInstrument.Kick, '1:0:0'), // a bar with no hats
]
const hats = (hits: DrumHit[]) => hits.filter((h) => h.instrument === DrumInstrument.Hat)
const times = (amount: number) => hats(setHatAmount(beat, amount, 0.1)).map((h) => h.time)

describe('Density changes how many hats play', () => {
  it('leaves the beat exactly as written at the default', () => {
    expect(setHatAmount(beat, DEFAULT_HAT_AMOUNT, 0.1)).toEqual(beat)
    expect(setHatAmount(beat, NaN, 0.1)).toEqual(beat)
  })

  it('takes out the roll first and the quarter pulse last', () => {
    expect(times(0.5)).not.toContain('0:3:2.5')
    expect(times(0.25)).toEqual(['0:0:0', '0:1:0', '0:2:0', '0:3:0'])
    expect(times(0)).toEqual([])
  })

  it('only ever adds as it goes up, and fills every 16th, then rolls, at the top', () => {
    for (let a = 0; a < 1; a += 0.05) {
      const next = times(a + 0.05)
      for (const t of times(a)) expect(next).toContain(t)
    }
    // 16 slots, the written roll, and three more (slot 14 already has one).
    expect(times(1)).toHaveLength(20)
    expect(times(1)).toContain('0:3:3.55')
  })

  it('still has somewhere to go on a beat with every 16th full', () => {
    const full = Array.from({ length: 16 }, (_, i) => hat(`0:${Math.floor(i / 4)}:${i % 4}`))
    expect([0.6, 0.8, 1].map((a) => setHatAmount(full, a, 0).length)).toEqual([16, 18, 20])
  })

  it('swings added hats, keeps them quiet and closed, and leaves empty bars empty', () => {
    const added = hats(setHatAmount(beat, 1, 0.1)).slice(9)
    expect(added.map((h) => h.time)).toContain('0:0:1.10')
    expect(added.every((h) => h.velocity < 0.5 && h.open === false && h.time.startsWith('0:'))).toBe(true)
  })

  it('never touches the kick or snare', () => {
    for (const a of [0, 0.3, 1]) {
      const rest = (h: DrumHit) => h.instrument !== DrumInstrument.Hat
      expect(setHatAmount(beat, a, 0.1).filter(rest)).toEqual(beat.filter(rest))
    }
  })
})
