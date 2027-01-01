import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const { load, toast } = vi.hoisted(() => ({ load: vi.fn(), toast: vi.fn() }))
vi.mock('@/hooks/use-toast', () => ({ toast }))
vi.mock('tone', () => {
  class Sampler {
    notes: string[] = []
    disposed = false
    add(note: string) { this.notes.push(note); return this }
    dispose() { this.disposed = true }
  }
  return { Sampler, ToneAudioBuffer: Object.assign(class {}, { load }) }
})
import { createMultisampleSampler, createStandIn } from '../SamplerUtils'
import { INSTRUMENT_PERFORMERS } from '../../performers/InstrumentRegistry'
import { resetSoundWarnings } from '@/lib/soundWarnings'

const audio = { numberOfChannels: 1, sampleRate: 100, getChannelData: () => new Float32Array(100).fill(0.5) }
const urls = { C3: '/c3', E3: '/e3', G3: '/g3', B3: '/b3' }
const make = () => createMultisampleSampler(urls, { attack: 0, release: 1 }) as ReturnType<typeof createMultisampleSampler> & { notes: string[] }

describe('loading an instrument', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.clearAllMocks(); resetSoundWarnings(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

  it('tries a recording again when its download drops', async () => {
    let drops = 1
    load.mockImplementation(async (url: string) => { if (url === '/g3' && drops-- > 0) throw new Error('dropped'); return audio })
    const s = make()
    await vi.advanceTimersByTimeAsync(0)
    expect(s.isLoaded).toBe(false)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(s.isLoaded).toBe(true)
    expect(s.notes.sort()).toEqual(['B3', 'C3', 'E3', 'G3'])
    expect(toast).not.toHaveBeenCalled()
  })

  it('plays without one recording that never loads, instead of losing the instrument', async () => {
    load.mockImplementation(async (url: string) => { if (url === '/g3') throw new Error('gone'); return audio })
    const s = make()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(s.isLoaded).toBe(true)
    expect(s.notes).toHaveLength(3)
  })

  it('says so when nothing loads, lets go of whoever waits, and recovers when the server is back', async () => {
    let up = false
    load.mockImplementation(async () => { if (!up) throw new Error('server down'); return audio })
    const s = make()
    const waited = vi.fn()
    void s.loadedPromise.then(waited)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(s.isLoaded).toBe(false)
    expect(waited).toHaveBeenCalled()
    expect(toast).toHaveBeenCalledTimes(1)
    up = true
    await vi.advanceTimersByTimeAsync(15_000)
    expect(s.isLoaded).toBe(true)
  })

  it('stops asking for an instrument nobody uses any more', async () => {
    load.mockRejectedValue(new Error('server down'))
    const s = make()
    await vi.advanceTimersByTimeAsync(0)
    s.dispose()
    load.mockClear()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(load).not.toHaveBeenCalled()
  })
})

describe('every instrument is itself', () => {
  it('no two instruments name the same recording', () => {
    const real = INSTRUMENT_PERFORMERS.flatMap((p) => (p.realInstrument ? [p.realInstrument] : []))
    expect(new Set(real).size).toBe(real.length)
  })

  it('a stand-in is the same instrument, or nothing', () => {
    load.mockResolvedValue(audio)
    const withStandIn = INSTRUMENT_PERFORMERS.filter((p) => createStandIn(p, 0))
    expect(withStandIn.map((p) => p.id)).not.toContain('organ')
    const presets = withStandIn.map((p) => p.samplerPreset)
    expect(new Set(presets).size).toBe(presets.length)
  })
})
