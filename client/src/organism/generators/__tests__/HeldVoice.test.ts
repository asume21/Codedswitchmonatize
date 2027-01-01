import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HeldVoice } from '../HeldVoice'
import type { LoadableSampler } from '../../instruments/SamplerUtils'

const loading = () => {
  let done = () => {}
  const next = { isLoaded: false, loadedPromise: new Promise<void>((r) => { done = r }) } as LoadableSampler
  return { next, finish: async (ok: boolean) => { next.isLoaded = ok; done(); await vi.advanceTimersByTimeAsync(0) } }
}

describe('changing instrument', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('keeps the old instrument until the new one has loaded, then lets it ring out', async () => {
    const held = new HeldVoice<{ releaseAll: () => void }>()
    const flute = { releaseAll: vi.fn() }
    const drop = vi.fn()
    const violin = loading()
    held.keep(flute, drop, violin.next)
    expect(held.voice).toBe(flute)
    await violin.finish(true)
    expect(held.voice).toBeNull()
    expect(drop).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(drop).toHaveBeenCalledTimes(1)
  })

  it('keeps playing it when the new one fails', async () => {
    const held = new HeldVoice<{ releaseAll: () => void }>()
    const flute = { releaseAll: vi.fn() }
    const violin = loading()
    held.keep(flute, vi.fn(), violin.next)
    await violin.finish(false)
    expect(held.voice).toBe(flute)
  })

  it('several quick picks keep the one that was sounding', async () => {
    const held = new HeldVoice<{ releaseAll: () => void }>()
    const flute = { releaseAll: vi.fn() }
    const drop = vi.fn()
    const violin = loading()
    const harp = loading()
    held.keep(flute, drop, violin.next)
    held.keep(null, vi.fn(), harp.next)
    expect(held.voice).toBe(flute)
    await harp.finish(true)
    expect(held.voice).toBeNull()
  })

  it('going back to the old one before the change does not throw it away', async () => {
    const held = new HeldVoice<LoadableSampler>()
    const flute = { releaseAll: vi.fn(), isLoaded: true, loadedPromise: Promise.resolve() } as unknown as LoadableSampler
    const drop = vi.fn()
    held.keep(flute, drop, loading().next)
    held.keep(null, vi.fn(), flute)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(drop).not.toHaveBeenCalled()
  })
})
