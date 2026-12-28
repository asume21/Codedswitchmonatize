// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../audioContext', () => ({ getAudioContext: () => ({ createAnalyser: () => ({ getFloatTimeDomainData() {} }), createMediaStreamSource: () => ({ connect() {}, disconnect() {} }) }) }))
const beatOut = { connect: vi.fn(), disconnect: vi.fn() }
const hiss = vi.fn()
vi.mock('tone', () => ({ getDestination: () => beatOut, connect: vi.fn() }))
const openMic = vi.fn(async (c: MediaTrackConstraints) => mic('USB', c))
vi.mock('../micChoice', () => ({
  openMic: (c: MediaTrackConstraints) => openMic(c),
  chosenMic: () => null,
  RAW_VOICE: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
}))
const mic = (label: string, constraints?: unknown) =>
  ({ constraints, getTracks: () => [{ stop: vi.fn() }], getAudioTracks: () => [{ label }] }) as unknown as MediaStream

const RATE = 48000, N = 32768
let seed = 1
const noise = () => { seed = (seed * 16807) % 2147483647; return seed / 1073741824 - 1 }
/** A beat with hits in it, long enough to cut delayed copies from. */
const song = (() => { let s = 0; return Float32Array.from({ length: N + 9600 }, (_, i) => (s = s * 0.7 + noise() * Math.exp(-(i % 6000) / 1500) * 0.3)) })()
const beat = song.slice(9600)
const leak = (delay: number, gain: number) => song.slice(9600 - delay, 9600 - delay + N).map((v) => v * gain)
const voice = () => Float32Array.from({ length: N }, () => noise() * 0.2)

let lib: typeof import('../micLeak')
beforeEach(async () => {
  localStorage.clear()
  vi.resetModules()
  openMic.mockClear()
  hiss.mockClear()
  lib = await import('../micLeak')
})

describe('the beat leaking into the mic', () => {
  it('is recognised late, loud and upside down; a voice or a held bass note is not', () => {
    const hit = lib.matchSound(leak(4800, -7), beat, RATE)
    expect(hit.match).toBeGreaterThan(0.9)
    expect(hit.delayMs).toBeCloseTo(100, 0)
    expect(lib.matchSound(voice(), beat, RATE).match).toBeLessThan(0.4)
    const withBass = beat.map((v, i) => v + 0.3 * Math.sin((2 * Math.PI * 50 * i) / RATE))
    const hum = Float32Array.from({ length: N }, (_, i) => 0.02 * Math.sin((2 * Math.PI * 50 * i) / RATE) + noise() * 0.02)
    expect(lib.matchSound(hum, withBass, RATE).match).toBeLessThan(0.6)
  })

  const run = (heard: () => Float32Array, playing: () => Float32Array, ms = 2500) => {
    vi.useFakeTimers()
    const taps = [heard, playing]
    const ctx = {
      state: 'running',
      sampleRate: RATE,
      createAnalyser: () => { const read = taps.shift()!; return { fftSize: 0, getFloatTimeDomainData: (o: Float32Array) => o.set(read()) } },
      createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
      createBuffer: (_c: number, n: number) => ({ getChannelData: () => new Float32Array(n) }),
      createBufferSource: () => ({ start: hiss, disconnect: vi.fn() }),
    } as unknown as AudioContext
    const leaked = vi.fn(), checked = vi.fn()
    lib.onMicLeak(leaked)
    const stop = lib.watchForLeak(mic('USB'), ctx, checked)
    vi.advanceTimersByTime(ms)
    stop()
    vi.useRealTimers()
    return { leaked, checked }
  }

  it('reports it once, and that mic opens with echo cancellation from then on', async () => {
    const { leaked, checked } = run(() => leak(4800, 5), () => beat)
    expect(checked.mock.calls).toEqual([['checking'], ['leaks']])
    expect(leaked).toHaveBeenCalledTimes(1)
    await lib.openLiveMic()
    expect(openMic).toHaveBeenLastCalledWith(expect.objectContaining({ echoCancellation: true, autoGainControl: false }))
  })

  it.each([['a voice over the beat', voice, beat, ['checking', 'clean']], ['silence', () => new Float32Array(N), beat, ['checking', 'clean']], ['no beat yet', voice, new Float32Array(N), ['checking', 'clean']]] as const)(
    '%s: the mic stays raw', async (_name, heard, playing, states) => {
      const { leaked, checked } = run(heard, () => playing, 5000)
      expect(checked.mock.calls.flat()).toEqual(states)
      expect(leaked).not.toHaveBeenCalled()
      await lib.openLiveMic()
      expect(openMic).toHaveBeenCalledTimes(1)
      expect(openMic).toHaveBeenLastCalledWith(expect.objectContaining({ echoCancellation: false }))
    })

  it('a beat that starts later is checked too, before anything is played back over it', () => {
    let reads = 0
    const { checked } = run(() => leak(4800, 5), () => (++reads > 5 ? beat : new Float32Array(N)), 4000)
    expect(checked.mock.calls.flat()).toEqual(['checking', 'clean', 'checking', 'leaks'])
  })

  it('with no beat, a soft hiss finds the leak before the voice is played back', () => {
    const { checked } = run(() => leak(4800, 5), () => (hiss.mock.calls.length ? beat : new Float32Array(N)))
    expect(hiss).toHaveBeenCalledTimes(1)
    expect(checked.mock.calls.flat()).toEqual(['checking', 'leaks'])
  })

  it('waits for a mic that is still waking up instead of passing it', () => {
    let reads = 0
    const { checked } = run(
      () => (++reads < 8 ? new Float32Array(N) : leak(4800, 5)),
      () => (hiss.mock.calls.length ? beat : new Float32Array(N)), 4000)
    expect(checked.mock.calls.flat()).toEqual(['checking', 'leaks'])
  })

  it('a howl is cut off even if the check missed the leak', () => {
    const { checked } = run(() => voice().map((v) => Math.sign(v) * 0.9), () => new Float32Array(N))
    expect(checked.mock.calls.flat()).toEqual(['leaks'])
  })

  it('a mic known to leak is opened once, already cleaned', async () => {
    localStorage.setItem('studio:leaky-mics', '["Default - USB"]')
    vi.stubGlobal('navigator', { mediaDevices: { enumerateDevices: async () => [{ kind: 'audioinput', deviceId: 'default', label: 'Default - USB' }] } })
    await lib.openLiveMic()
    vi.unstubAllGlobals()
    expect(openMic.mock.calls).toEqual([[expect.objectContaining({ echoCancellation: true })]])
  })

  it('survives damaged storage', async () => {
    for (const bad of ['{', '5', '[7,null]']) {
      localStorage.setItem('studio:leaky-mics', bad)
      await expect(lib.openLiveMic()).resolves.toBeTruthy()
    }
  })
})
