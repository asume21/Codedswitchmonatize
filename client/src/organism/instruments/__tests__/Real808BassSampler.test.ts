import { beforeEach, describe, expect, it, vi } from 'vitest'

const made = vi.hoisted(() => ({ sources: [] as any[], gains: [] as any[] }))
vi.mock('tone', () => {
  const node = () => ({ connect: vi.fn(function (this: unknown) { return this }), dispose: vi.fn() })
  return {
    Time: (t: number) => ({ toSeconds: () => t }),
    Frequency: () => ({ toMidi: () => 24 }),
    Volume: vi.fn(function () { return node() }),
    Gain: vi.fn(function () {
      const g = { ...node(), gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() } }
      made.gains.push(g)
      return g
    }),
    ToneAudioBuffer: vi.fn(function (this: any, _url: string, done: () => void) {
      this.get = () => null
      queueMicrotask(done)
    }),
    ToneBufferSource: vi.fn(function (opts: any) {
      const s = {
        ...node(), opts, start: vi.fn(), stop: vi.fn(),
        playbackRate: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
      }
      made.sources.push(s)
      return s
    }),
  }
})

import { Real808BassSampler } from '../Real808BassSampler'

describe('one 808 at a time', () => {
  let bass: Real808BassSampler
  beforeEach(async () => {
    made.sources.length = 0
    made.gains.length = 0
    bass = new Real808BassSampler({} as never)
    await bass.load({ url: 'x' } as never)
  })

  // Tone's stop() erases a fade that has already begun, so stopping a faded-out
  // note again brought it back at full level for ~20 ms.
  it('cuts the old note without touching the fade it already has', () => {
    bass.triggerAttackRelease(24, 0.3, 1, 0.8)
    bass.triggerAttackRelease(24, 0.3, 3, 0.8)
    expect(made.sources[0].stop).toHaveBeenCalledTimes(1)
    expect(made.gains[0].gain.setValueAtTime).toHaveBeenCalledWith(1, 3)
    expect(made.gains[0].gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, 3.02)
    expect(made.gains[1].gain.setValueAtTime).not.toHaveBeenCalled()
  })

  it('slides the ringing note instead of cutting it', () => {
    bass.triggerAttackRelease(24, 1, 1, 0.8)
    bass.triggerAttackRelease(31, 1, 2, 0.8, { legato: true })
    expect(made.sources).toHaveLength(1)
    expect(made.gains[0].gain.linearRampToValueAtTime).not.toHaveBeenCalled()
  })

  it('frees both nodes when a note ends', () => {
    bass.triggerAttackRelease(24, 0.3, 1, 0.8)
    made.sources[0].opts.onended()
    expect(made.gains[0].dispose).toHaveBeenCalled()
  })
})
