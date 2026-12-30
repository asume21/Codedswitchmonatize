/** Turning Band listens off while the mic is still opening must leave no mic on. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Mic = { stopped: boolean }
const h = vi.hoisted(() => ({
  mics: [] as { stopped: boolean }[],
  openMic: [] as (() => void)[],
  loadWorklet: [] as { ok: () => void; fail: (e: Error) => void }[],
  chosen: new Set<() => void>(),
}))

vi.mock('../../../lib/micChoice', () => ({ onMicChosen: (l: () => void) => { h.chosen.add(l); return () => h.chosen.delete(l) } }))
vi.mock('../../../lib/micLeak', () => ({
  hearsTheBeat: () => false,
  tapBeat: () => ({ level: () => 0, stop: () => {} }),
  openLiveMic: () => new Promise((resolve) => {
    const mic: Mic = { stopped: false }
    h.mics.push(mic)
    h.openMic.push(() => resolve({ getTracks: () => [{ stop: () => { mic.stopped = true } }] }))
  }),
}))
vi.mock('../../../lib/audioContext', () => {
  const node = () => ({ connect: () => {}, disconnect: () => {}, gain: { value: 1 } })
  const ctx = {
    sampleRate: 48000,
    destination: {},
    audioWorklet: { addModule: () => new Promise<void>((ok, fail) => { h.loadWorklet.push({ ok, fail }) }) },
    createMediaStreamSource: node, createAnalyser: node, createGain: node,
  }
  return { getAudioContext: () => ctx, resumeAudioContext: async () => {} }
})

import { AudioAnalysisEngine } from '../AudioAnalysisEngine'

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
const on = () => h.mics.filter((m) => !m.stopped).length

async function running() {
  const engine = new AudioAnalysisEngine()
  const started = engine.start()
  h.openMic[0]()
  await settle()
  h.loadWorklet[0].ok()
  await started
  return engine
}

beforeEach(() => {
  h.mics.length = 0; h.openMic.length = 0; h.loadWorklet.length = 0; h.chosen.clear()
  vi.stubGlobal('AudioWorkletNode', class { port = { onmessage: null }; connect() {} disconnect() {} })
})

describe('turning the mic off while it opens', () => {
  it('closes a mic that arrives after stop()', async () => {
    const engine = new AudioAnalysisEngine()
    const started = engine.start()
    engine.stop()
    h.openMic[0]()
    await started
    expect(on()).toBe(0)
    expect(engine.isRunning()).toBe(false)
    expect(engine.getStream()).toBeNull()
  })

  it('closes it when stop() comes while the analyser loads', async () => {
    const engine = new AudioAnalysisEngine()
    const started = engine.start()
    h.openMic[0]()
    await settle()
    engine.stop()
    h.loadWorklet[0].ok()
    await started
    expect(on()).toBe(0)
    expect(engine.isRunning()).toBe(false)
  })

  it('stays off when stopped during a reopen, and tells nobody it reopened', async () => {
    const engine = await running()
    const told = vi.fn()
    engine.onReopened(told)
    h.chosen.forEach((l) => l())
    engine.stop()
    h.openMic[1]()
    await settle()
    expect(on()).toBe(0)
    expect(engine.isRunning()).toBe(false)
    expect(told).not.toHaveBeenCalled()
  })

  it('off and on again keeps exactly one mic', async () => {
    const engine = new AudioAnalysisEngine()
    const first = engine.start()
    engine.stop()
    const second = engine.start()
    h.openMic[1]()
    await settle()
    h.loadWorklet[0].ok()
    await second
    h.openMic[0]()
    await first
    expect(on()).toBe(1)
    expect(h.mics[0].stopped).toBe(true)
    expect(engine.isRunning()).toBe(true)
  })

  it('two starts at once open one mic', async () => {
    const engine = new AudioAnalysisEngine()
    void engine.start()
    void engine.start()
    expect(h.mics).toHaveLength(1)
  })

  it('closes the mic when the analyser fails to load', async () => {
    const engine = new AudioAnalysisEngine()
    const started = engine.start()
    h.openMic[0]()
    await settle()
    h.loadWorklet[0].fail(new Error('no worklet'))
    await expect(started).rejects.toThrow('no worklet')
    expect(on()).toBe(0)
  })
})
