// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const leak = vi.hoisted(() => ({ carriesBeat: false, tell: () => {} }))
vi.mock('../../../../lib/micLeak', () => ({
  hearsTheBeat: () => leak.carriesBeat,
  onMicLeak: (callback: () => void) => { leak.tell = callback; return () => {} },
}))
vi.mock('../../../../lib/audioContext', () => ({
  getAudioContext: () => ({
    createMediaStreamSource: () => ({ connect: () => {}, disconnect: () => {} }),
    createAnalyser: () => ({ fftSize: 0, getFloatTimeDomainData: (x: Float32Array) => x.fill(1) }),
  }),
}))

import { LiveMicSign } from '../LiveMicSign'

const mic = { getAudioTracks: () => [{ readyState: 'live' }] } as unknown as MediaStream

describe('a mic that is too loud', () => {
  beforeEach(() => { vi.useFakeTimers(); leak.carriesBeat = false })
  afterEach(() => { cleanup(); vi.useRealTimers() })

  it('says to turn the mic down when it is only the voice', () => {
    render(<LiveMicSign mic={mic} />)
    act(() => { vi.advanceTimersByTime(200) })
    expect(screen.getByRole('status').textContent).toContain('Turn your mic down')
  })

  it('never says that when a mixer sends the beat in too: it would bury the voice', () => {
    render(<LiveMicSign mic={mic} />)
    act(() => { vi.advanceTimersByTime(200) })
    leak.carriesBeat = true // found while recording
    act(() => leak.tell())
    expect(screen.getByRole('status').textContent).toContain('Leave your mic up')
    expect(screen.getByRole('status').textContent).not.toContain('Turn your mic down')
  })
})
