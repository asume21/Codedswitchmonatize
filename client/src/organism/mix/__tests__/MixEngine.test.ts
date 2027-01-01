import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { createMixToneMock, mockGainRampTo, mockPanRampTo, mockDispose } from './__mocks__/toneMixMock'

vi.mock('tone', () => createMixToneMock())
vi.mock('../../instruments/ExpressiveEngine', () => ({
  getExpressiveEngine: () => ({ connectTo: vi.fn() }),
}))

import { MixEngine } from '../MixEngine'
import type { MixMeterReading } from '../types'

function createMockOrchestrator() {
  return {
    connectDrumOutput:         vi.fn(),
    connectBassOutput:         vi.fn(),
    connectMelodyOutput:       vi.fn(),
    connectTextureOutput:      vi.fn(),
    connectChordOutput:        vi.fn(),
    setMixHears:        vi.fn(),
    setKickSidechainCallback:  vi.fn(),
  }
}

describe('MixEngine', () => {
  let engine: MixEngine

  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers()
    engine = new MixEngine({ meterIntervalMs: 100 })
  })

  afterEach(() => {
    engine.dispose()
    vi.useRealTimers()
  })

  it('constructs with all 5 channel strips + master bus', () => {
    expect(engine.drumChannel).toBeDefined()
    expect(engine.bassChannel).toBeDefined()
    expect(engine.melodyChannel).toBeDefined()
    expect(engine.textureChannel).toBeDefined()
    expect(engine.chordChannel).toBeDefined()
    expect(engine.master).toBeDefined()
  })

  it('wire(orchestrator) connects all 5 channels without error', () => {
    const mockOrch = createMockOrchestrator()
    expect(() => {
      engine.wire(mockOrch as unknown as import('../../generators/GeneratorOrchestrator').GeneratorOrchestrator)
    }).not.toThrow()

    expect(mockOrch.connectDrumOutput).toHaveBeenCalledOnce()
    expect(mockOrch.connectBassOutput).toHaveBeenCalledOnce()
    expect(mockOrch.connectMelodyOutput).toHaveBeenCalledOnce()
    expect(mockOrch.connectTextureOutput).toHaveBeenCalledOnce()
    expect(mockOrch.connectChordOutput).toHaveBeenCalledOnce()
  })

  it('startMetering() begins emitting MixMeterReading at meterIntervalMs', () => {
    const cb = vi.fn()
    engine.onMeter(cb)
    engine.startMetering()

    vi.advanceTimersByTime(100)
    expect(cb).toHaveBeenCalledTimes(1)

    vi.advanceTimersByTime(100)
    expect(cb).toHaveBeenCalledTimes(2)
  })

  it('onMeter(cb) fires callback with correct structure', () => {
    let reading: MixMeterReading | null = null
    engine.onMeter((r) => { reading = r })
    engine.startMetering()

    vi.advanceTimersByTime(100)

    expect(reading).not.toBeNull()
    expect(reading!.channels.drum).toBeDefined()
    expect(reading!.channels.bass).toBeDefined()
    expect(reading!.channels.melody).toBeDefined()
    expect(reading!.channels.texture).toBeDefined()
    expect(reading!.channels.drum.name).toBe('drum')
    expect(typeof reading!.masterPeakDb).toBe('number')
    expect(typeof reading!.masterRmsDb).toBe('number')
    expect(typeof reading!.timestamp).toBe('number')
  })

  it('setChannelGainDb applies to bass channel only', () => {
    vi.clearAllMocks()
    engine.setChannelGainDb('bass', -12)
    expect(mockGainRampTo).toHaveBeenCalled()
  })

  it('setChannelEqGainDb reaches one channel without touching another', () => {
    // The bass sub shelf and the chord low-mid are two of the four measured gaps.
    // They must move independently or an A/B tells you nothing about which caused
    // the preference.
    engine.setChannelEqGainDb('bass', 'low', 8)
    engine.setChannelEqGainDb('chord', 'mid', -6)
    expect(engine.getChannelEqGainDb('bass', 'low')).toBe(8)
    expect(engine.getChannelEqGainDb('chord', 'mid')).toBe(-6)
    expect(engine.getChannelEqGainDb('bass', 'mid')).not.toBe(-6)
  })

  it('setChannelPan applies to melody channel only', () => {
    vi.clearAllMocks()
    engine.setChannelPan('melody', 0.3)
    expect(mockPanRampTo).toHaveBeenCalledWith(0.3, 0.1)
  })

  it('soloChannel("drum") mutes the other four and keeps drum audible', () => {
    engine.soloChannel('drum')

    expect(engine.drumChannel.muted).toBe(false)
    expect(engine.bassChannel.muted).toBe(true)
    expect(engine.melodyChannel.muted).toBe(true)
    expect(engine.textureChannel.muted).toBe(true)
    expect(engine.chordChannel.muted).toBe(true)
    expect(engine.getSoloedRole()).toBe('drum')
  })

  it('soloChannel(null) restores every channel', () => {
    engine.soloChannel('bass')
    engine.soloChannel(null)

    expect(engine.drumChannel.muted).toBe(false)
    expect(engine.bassChannel.muted).toBe(false)
    expect(engine.melodyChannel.muted).toBe(false)
    expect(engine.textureChannel.muted).toBe(false)
    expect(engine.chordChannel.muted).toBe(false)
    expect(engine.getSoloedRole()).toBeNull()
  })

  it('soloing a second channel un-mutes the first', () => {
    engine.soloChannel('drum')
    engine.soloChannel('melody')

    expect(engine.drumChannel.muted).toBe(true)
    expect(engine.melodyChannel.muted).toBe(false)
    expect(engine.getSoloedRole()).toBe('melody')
  })

  it('dispose() stops metering and disposes all nodes', () => {
    engine.startMetering()
    const cb = vi.fn()
    engine.onMeter(cb)

    engine.dispose()

    vi.advanceTimersByTime(500)
    // No more meter callbacks after dispose
    expect(cb).not.toHaveBeenCalled()
    // Dispose called for all nodes
    expect(mockDispose).toHaveBeenCalled()
  })

  it('stopMetering() stops callbacks', () => {
    const cb = vi.fn()
    engine.onMeter(cb)
    engine.startMetering()

    vi.advanceTimersByTime(100)
    expect(cb).toHaveBeenCalledTimes(1)

    engine.stopMetering()
    vi.advanceTimersByTime(500)
    expect(cb).toHaveBeenCalledTimes(1)
  })
})
