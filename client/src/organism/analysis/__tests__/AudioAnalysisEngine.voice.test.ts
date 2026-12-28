import { describe, expect, it } from 'vitest'
import { AudioAnalysisEngine } from '../AudioAnalysisEngine'
import type { AnalysisFrame } from '../types'

/** Feed the engine one-second-or-so stretches of sound at a given level, as the worklet would. */
function listen() {
  const engine = new AudioAnalysisEngine()
  const inside = engine as unknown as { analyserNode: unknown; onWorkletFrame(b: Float32Array, i: number): void }
  inside.analyserNode = { getFloatFrequencyData: (d: Float32Array) => d.fill(-90) }
  return (level: number, frames: number): AnalysisFrame[] => Array.from({ length: frames }, (_, i) => {
    const sound = Float32Array.from({ length: 1024 }, (_, n) => level * Math.SQRT2 * Math.sin((2 * Math.PI * 8 * n) / 1024))
    inside.onWorkletFrame(sound, i)
    return engine.getLastFrame()!
  })
}

describe('hearing a voice', () => {
  it('room noise is never a voice, not even while the room is being learned; a voice over it is', () => {
    const hear = listen()
    expect(hear(0.021, 150).some((f) => f.voiceActive)).toBe(false)
    expect(hear(0.2, 20).at(-1)!.voiceActive).toBe(true)
  })
  it('someone already rapping when Listen goes on is still heard', () => {
    const hear = listen()
    expect(hear(0.15, 90).at(-1)!.voiceActive).toBe(true)
  })
})
