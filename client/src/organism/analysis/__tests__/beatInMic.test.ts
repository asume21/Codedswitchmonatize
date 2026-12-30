import { describe, expect, it } from 'vitest'
import { BeatInMic } from '../beatInMic'

/** A beat with hits, back in the mic 100 ms (5 frames) late and `gain` times as loud. */
const beat = (i: number) => (i < 0 ? 0 : 0.05 + 0.1 * Math.exp(-(i % 24) / 6))
const run = (guard: BeatInMic, from: number, frames: number, gain: number, voice = 0) =>
  Array.from({ length: frames }, (_, n) => guard.hearsVoice(Math.hypot(beat(from + n - 5) * gain, voice), beat(from + n)))
const share = (heard: boolean[]) => heard.filter(Boolean).length / heard.length

describe('a mixer that sends the beat back in with the voice', () => {
  it.each([0.3, 1, 5])('the beat alone is never a rapper, a rapper over it is (beat back at x%s)', (gain) => {
    const guard = new BeatInMic()
    expect(share(run(guard, 0, 600, gain))).toBe(0)
    expect(share(run(guard, 600, 100, gain, 0.4 * gain))).toBeGreaterThan(0.9)
    expect(share(run(guard, 700, 200, gain).slice(20))).toBe(0)
  })

  it('a long verse does not turn into the beat', () => {
    const guard = new BeatInMic()
    run(guard, 0, 100, 1)
    expect(share(run(guard, 100, 1400, 1, 0.4).slice(-100))).toBeGreaterThan(0.8)
  })

  it('leaves the voice alone when no beat plays', () => {
    expect(new BeatInMic().hearsVoice(0.1, 0)).toBe(true)
  })
})
