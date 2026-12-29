import { describe, expect, it, vi, beforeEach } from 'vitest'
import { createMixToneMock, mockConnect, mockGainRampTo, mockDispose } from './__mocks__/toneMixMock'

vi.mock('tone', () => createMixToneMock())

import { MasterBus } from '../channels/MasterBus'

describe('MasterBus', () => {
  let bus: MasterBus

  beforeEach(() => {
    vi.clearAllMocks()
    bus = new MasterBus(0, -1.0, 0.15)
  })

  it('constructs without error', () => {
    expect(bus).toBeDefined()
  })

  it('getMeter() returns -Infinity on silence', () => {
    const meter = bus.getMeter()
    expect(meter.peakDb).toBe(-Infinity)
    expect(meter.rmsDb).toBe(-Infinity)
  })

  it('setGainDb() ramps without error', () => {
    expect(() => bus.setGainDb(-6)).not.toThrow()
    expect(mockGainRampTo).toHaveBeenCalled()
  })

  it('the Master slider sits after the compressor and before the limiter', () => {
    const { saturator, fader, limiter } = bus as unknown as Record<string, unknown>
    expect(mockConnect.mock.calls.some(([to], i) => to === fader && mockConnect.mock.contexts[i] === saturator)).toBe(true)
    expect(mockConnect.mock.calls.some(([to], i) => to === limiter && mockConnect.mock.contexts[i] === fader)).toBe(true)
  })

  it('saturation amount 0 → constructs without error', () => {
    vi.clearAllMocks()
    const bus0 = new MasterBus(0, -1.0, 0)
    expect(bus0).toBeDefined()
    // Verify getMeter still works
    const meter = bus0.getMeter()
    expect(meter.peakDb).toBe(-Infinity)
    bus0.dispose()
  })

  it('the cutoff knob moves both halves of the -24 dB filter', () => {
    bus.setFilterCutoff01(0)
    const { hiCut, hiCut2 } = bus as unknown as Record<string, { frequency: { rampTo: ReturnType<typeof vi.fn> } }>
    expect(hiCut.frequency.rampTo).toHaveBeenCalledWith(250, 0.05)
    expect(hiCut2.frequency.rampTo).toHaveBeenCalledWith(250, 0.05)
  })

  it('dispose() cleans up all nodes', () => {
    expect(() => bus.dispose()).not.toThrow()
    // 14 nodes: input, masterGain, lowShelf, midCut, highShelf, hiCut x2 (-24 dB),
    // compressor, saturator, fader, safetyClip, limiter, tapGain, analyser
    expect(mockDispose).toHaveBeenCalledTimes(14)
  })
})
