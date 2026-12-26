import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let clock = 0
vi.mock('tone', () => ({ immediate: () => clock }))

import { VoiceGate } from '../VoiceGate'

const advance = (sec: number) => {
  clock += sec
  vi.advanceTimersByTime(sec * 1000)
}

describe('VoiceGate', () => {
  const source = { connect: vi.fn(), disconnect: vi.fn() }
  const dest = {}
  let gate: VoiceGate

  beforeEach(() => {
    vi.useFakeTimers()
    clock = 0
    source.connect.mockClear()
    source.disconnect.mockClear()
    gate = new VoiceGate(source, dest)
  })
  afterEach(() => {
    gate.dispose()
    vi.useRealTimers()
  })

  it('starts unplugged, plugs in on open, unplugs after the deadline', () => {
    expect(source.connect).not.toHaveBeenCalled()
    gate.open(2)
    expect(source.connect).toHaveBeenCalledExactlyOnceWith(dest)
    advance(1.9)
    expect(gate.isOpen).toBe(true)
    advance(0.3)
    expect(source.disconnect).toHaveBeenCalledExactlyOnceWith(dest)
    expect(gate.isOpen).toBe(false)
  })

  it('a later note extends the window; an earlier one never shortens it', () => {
    gate.open(1)
    gate.open(4)
    gate.open(2)
    advance(3.5)
    expect(gate.isOpen).toBe(true)
    advance(1)
    expect(gate.isOpen).toBe(false)
    expect(source.connect).toHaveBeenCalledTimes(1)
  })

  it('waits for the audio clock when it falls behind the wall clock', () => {
    gate.open(1)
    vi.advanceTimersByTime(3000)
    expect(gate.isOpen).toBe(true)
    clock = 1
    vi.advanceTimersByTime(1100)
    expect(gate.isOpen).toBe(false)
  })

  it('holds open until closeAt, and can reopen', () => {
    gate.open(Infinity)
    advance(60)
    expect(gate.isOpen).toBe(true)
    gate.closeAt(clock + 1)
    advance(1.2)
    expect(gate.isOpen).toBe(false)
    gate.open(clock + 1)
    expect(source.connect).toHaveBeenCalledTimes(2)
  })
})
