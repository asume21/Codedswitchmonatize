import { describe, expect, it } from 'vitest'
import { softenSampleEnd } from '../SamplerUtils'

const RATE = 1000
const tone = (sec: number) => new Float32Array(sec * RATE).fill(0.5)

describe('softenSampleEnd', () => {
  it('ends a recording that was cut mid-wave in silence, without a step', () => {
    const data = tone(3)
    expect(softenSampleEnd([data], RATE)).toBe(3)
    expect(data.at(-1)).toBe(0)
    const steps = data.slice(1).map((v, i) => Math.abs(v - data[i]))
    expect(Math.max(...steps)).toBeLessThan(0.01)
    expect(data[2700]).toBe(0.5)
  })

  it('fades where the sound stops, not at the padding after it', () => {
    const data = new Float32Array(3 * RATE)
    data.set(tone(2))
    expect(softenSampleEnd([data], RATE)).toBe(2)
    expect(data[1999]).toBe(0)
  })

  it('keeps the attack of a very short hit', () => {
    const data = tone(0.1)
    softenSampleEnd([data], RATE)
    expect(data[70]).toBe(0.5)
  })

  it('survives a silent recording', () => {
    expect(softenSampleEnd([new Float32Array(10)], RATE)).toBe(0)
  })
})
