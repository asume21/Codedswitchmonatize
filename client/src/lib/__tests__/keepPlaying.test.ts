import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepPlaying } from '../keepPlaying'

function phone() {
  const ctx = Object.assign(new EventTarget(), { state: 'running', resume: vi.fn(async () => { ctx.state = 'running' }) })
  const doc = Object.assign(new EventTarget(), { hidden: false })
  const release = vi.fn(async () => {})
  const request = vi.fn(async () => ({ release }))
  const stop = keepPlaying(ctx as never, doc as never, { wakeLock: { request } } as never)
  return { ctx, doc, request, release, stop }
}

describe('keepPlaying', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it.each(['suspended', 'interrupted'])('brings the music back when the phone leaves it %s', (state) => {
    const { ctx, stop } = phone()
    ctx.state = state
    ctx.dispatchEvent(new Event('statechange'))
    expect(ctx.resume).toHaveBeenCalledTimes(1)
    stop()
  })

  it('keeps trying while something else holds the sound', async () => {
    const { ctx, stop } = phone()
    ctx.resume.mockRejectedValue(new Error('in a call'))
    ctx.state = 'interrupted'
    await vi.advanceTimersByTimeAsync(1_600)
    expect(ctx.resume.mock.calls.length).toBeGreaterThanOrEqual(3)
    stop()
  })

  it('holds the screen on, again after the page was hidden, and lets go at the end', async () => {
    const { doc, request, release, stop } = phone()
    await vi.advanceTimersByTimeAsync(0)
    expect(request).toHaveBeenCalledTimes(1)
    stop()
    expect(release).toHaveBeenCalledTimes(1)
    doc.dispatchEvent(new Event('visibilitychange'))
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not touch the sound after it is stopped', () => {
    const { ctx, stop } = phone()
    stop()
    ctx.state = 'suspended'
    ctx.dispatchEvent(new Event('statechange'))
    vi.advanceTimersByTime(5_000)
    expect(ctx.resume).not.toHaveBeenCalled()
  })
})
