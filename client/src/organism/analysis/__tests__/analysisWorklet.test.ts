import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

type Processor = { process(inputs: Float32Array[][]): boolean; port: { postMessage: ReturnType<typeof vi.fn> } }

/** The worklet is a plain file the browser loads, so run that file. */
function load(frameSize: number): Processor {
  const code = readFileSync(resolve('client/public/organism/worklets/analysis-worklet-processor.js'), 'utf8')
  let Registered: (new (options: unknown) => Processor) | undefined
  class Base { port = { postMessage: vi.fn() } }
  new Function('AudioWorkletProcessor', 'registerProcessor', code)(Base, (_: string, c: typeof Registered) => { Registered = c })
  return new Registered!({ processorOptions: { frameSize } })
}

describe('analysis worklet', () => {
  it('sends whole frames, every sample once and in order, not one message per 128-sample block', () => {
    const worklet = load(1024)
    for (let block = 0; block < 24; block++) {
      worklet.process([[Float32Array.from({ length: 128 }, (_, i) => block * 128 + i)]])
    }
    const frames = worklet.port.postMessage.mock.calls.map(([m]) => m)
    expect(frames.map((f) => [f.frameIndex, f.buffer.length])).toEqual([[0, 1024], [1, 1024], [2, 1024]])
    expect(frames.flatMap((f) => [...f.buffer])).toEqual(Array.from({ length: 3072 }, (_, i) => i))
  })
  it('keeps going with no mic input', () => {
    expect(load(1024).process([[]])).toBe(true)
  })
})
