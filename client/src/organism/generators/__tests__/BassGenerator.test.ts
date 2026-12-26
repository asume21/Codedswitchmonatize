import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { LoopClip } from '@shared/loopPack'
import { OrganismMode } from '../../physics/types'
import type { PhysicsState } from '../../physics/types'
import { OState } from '../../state/types'
import type { OrganismState } from '../../state/types'
import { GeneratorName } from '../types'
import { createToneMock, mockPartStart, mockPartClear, mockFilterFreqRampTo } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())

import { BassGenerator } from '../BassGenerator'
import { getConductor, resetConductor } from '../../conductor/Conductor'

// ── Helpers ─────────────────────────────────────────────────────────

function makePhysics(overrides: Partial<PhysicsState> = {}): PhysicsState {
  return {
    bounce: 0.5, swing: 0.5, pocket: 0, presence: 0, density: 0.3,
    mode: OrganismMode.Smoke, pulse: 90, beatDurationMs: 667,
    sixteenthDurationMs: 167, swungSixteenthMs: 334,
    timestamp: 1000, frameIndex: 43, voiceActive: false,
    ...overrides,
  }
}

function makeOrganism(overrides: Partial<OrganismState> = {}): OrganismState {
  return {
    current: OState.Breathing, previous: OState.Awakening,
    framesInState: 100, msInState: 2300, barsInState: 2,
    awakeningProgress: 1, breathingWarmth: 0.6, flowDepth: 0,
    syllabicDensity: 1.5, cadenceLockBars: 0, cadenceLockAchieved: false,
    silenceDurationMs: 0, lastTransitionPhysics: null,
    timestamp: 1000, frameIndex: 43,
    ...overrides,
  }
}

describe('BassGenerator', () => {
  let gen: BassGenerator

  beforeEach(() => {
    vi.clearAllMocks()
    resetConductor()
    gen = new BassGenerator()
  })

  it('starts silent (output level 0)', () => {
    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBe(0)
    expect(report.name).toBe(GeneratorName.Bass)
  })

  it('reaches a new section level at the given time, not whenever a frame comes', () => {
    const ramp = vi.spyOn(gen.output.gain, 'rampTo')
    ;(gen as any).activityLevel = 0.8
    gen.applyArrangementMultiplierAt(1, 12.5)
    expect(ramp).toHaveBeenLastCalledWith(expect.any(Number), 0.02, 12.5)
  })

  it('prepares a new section while it is still silent, for the next bar line', () => {
    gen.onStateTransition(OState.Breathing, makePhysics())
    gen.setSectionName('verse', 'a')
    ;(gen as any).lastOutputGain = 0
    ;(gen as any).arrangementMultiplier = 0
    ;(gen as any).lastRebuildTime = -Infinity
    const rebuild = vi.spyOn(gen as any, 'rebuildPart')
    gen.processFrame(makePhysics(), makeOrganism())
    gen.processFrame(makePhysics(), makeOrganism())
    expect(rebuild).toHaveBeenCalled()
    expect((gen as any).sectionPending).toBe(false)
  })

  it('rebuilds its line when the section changes, not at the next chord', () => {
    gen.setSectionName('drop', 'a')
    expect((gen as any).conductorChordDirty).toBe(true)
    ;(gen as any).conductorChordDirty = false
    gen.setSectionName('drop', 'a')
    expect((gen as any).conductorChordDirty).toBe(false)
  })

  it('onStateTransition(BREATHING) → generates notes without error', () => {
    const physics = makePhysics()
    expect(() => gen.onStateTransition(OState.Breathing, physics)).not.toThrow()
  })

  it('BassBehavior.Lock → rebuilds part without error (smoke mode)', () => {
    // Smoke mode maps BREATHING → Lock behavior
    const physics = makePhysics({ mode: OrganismMode.Smoke })
    gen.onStateTransition(OState.Breathing, physics)

    // Part start should have been called after rebuild
    expect(mockPartStart).toHaveBeenCalled()
  })

  it('onStateTransition(FLOW) → updates behavior without error', () => {
    const physics = makePhysics({ mode: OrganismMode.Smoke })
    expect(() => gen.onStateTransition(OState.Flow, physics)).not.toThrow()
  })

  it('sub-genre changes rebuild the bass vocabulary', () => {
    const physics = makePhysics({ mode: OrganismMode.Smoke })
    gen.onStateTransition(OState.Breathing, physics)
    vi.clearAllMocks()

    gen.setSubGenre('trap')

    // A rebuild now mutates the existing looping Part's events in place
    // (spec §13) rather than dispose+recreate, so the signal is clear(), not a
    // new start().
    expect(mockPartClear).toHaveBeenCalled()
  })

  it('high pocket physics → filter cutoff drops', () => {
    const physics = makePhysics({ pocket: 0.9, mode: OrganismMode.Smoke })
    const organism = makeOrganism({ current: OState.Breathing })
    gen.processFrame(physics, organism)

    // Filter frequency rampTo should be called with a low value
    expect(mockFilterFreqRampTo).toHaveBeenCalled()
    const lastCallArgs = mockFilterFreqRampTo.mock.calls[mockFilterFreqRampTo.mock.calls.length - 1]
    // With pocket=0.9 and smoke base=600: 600 * max(0.25, 1 - 0.9*0.75) = 600 * 0.325 ≈ 195
    expect(lastCallArgs[0]).toBeLessThan(250)
  })

  it('processFrame smooths activity level toward target', () => {
    const physics = makePhysics()
    const organism = makeOrganism({ current: OState.Breathing, breathingWarmth: 1.0 })
    gen.onStateTransition(OState.Breathing, physics)

    for (let i = 0; i < 300; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeGreaterThan(0.35)
    expect(report.activityLevel).toBeLessThan(0.65)
  })

  it('Conductor advanceChord defers rebuild and retries if throttled', () => {
    // The Conductor listener fires synchronously inside advanceChord(). If
    // rebuildPart() ran from there, Tone.Part.start() would execute on the
    // audio thread (the bug from reverted commit ea4e43e). Phase 4 prep:
    // listener only sets a dirty flag — rebuild happens on the next
    // processFrame, off the audio callback.
    const nowSpy = vi.spyOn(performance, 'now')
    nowSpy.mockReturnValue(1000)

    try {
      const physics = makePhysics()
      gen.onStateTransition(OState.Breathing, physics)
      const organism = makeOrganism({ current: OState.Breathing, breathingWarmth: 1 })

      vi.clearAllMocks()
      getConductor().advanceChord()

      // The primary guarantee: zero rebuilds from the listener. A rebuild now
      // mutates the existing Part in place (spec §13), so clear() is the rebuild
      // signal — the old dispose+recreate start() is gone.
      expect(mockPartClear).not.toHaveBeenCalled()
      // The dirty flag is the deferred-work signal consumed on a later frame.
      expect((gen as any).conductorChordDirty).toBe(true)

      nowSpy.mockReturnValue(1001)
      gen.processFrame(physics, organism)
      expect(mockPartClear).not.toHaveBeenCalled()
      expect((gen as any).conductorChordDirty).toBe(true)

      // MIN_REBUILD_INTERVAL_MS is 900, so 1600 is only a 600ms gap and the
      // rebuild is still (correctly) throttled. Advance past the real interval.
      nowSpy.mockReturnValue(1000 + 900 + 1)
      gen.processFrame(physics, organism)
      expect(mockPartClear).toHaveBeenCalled()
      expect((gen as any).conductorChordDirty).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('reset() zeros activity level and stops part', () => {
    const physics = makePhysics()
    gen.onStateTransition(OState.Breathing, physics)
    const organism = makeOrganism({ current: OState.Breathing, breathingWarmth: 1 })
    for (let i = 0; i < 100; i++) gen.processFrame(physics, organism)

    gen.reset()
    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBe(0)
  })
})

describe('BassGenerator — loop mode', () => {
  let gen: BassGenerator

  beforeEach(() => {
    vi.clearAllMocks()
    resetConductor()
    gen = new BassGenerator()
  })

  it('loadLoop creates a Tone.Player with loop:true', async () => {
    const { Player } = await import('tone')
    const clip: LoopClip = { id: 'b1', url: 'http://cdn.test/bass.wav', bars: 4 }
    await gen.loadLoop(clip)
    expect(Player).toHaveBeenCalledWith(expect.objectContaining({ url: clip.url, loop: true }))
  })

  it('setLoopMode(true) schedules player start at next bar boundary', async () => {
    const tone = await import('tone')
    const clip: LoopClip = { id: 'b1', url: 'http://cdn.test/bass.wav', bars: 4 }
    await gen.loadLoop(clip)
    gen.setLoopMode(true)
    expect(tone.getTransport().scheduleOnce).toHaveBeenCalledWith(expect.any(Function), '@1m')
  })

  it('setLoopMode(false) stops the player', async () => {
    const tone = await import('tone')
    const clip: LoopClip = { id: 'b1', url: 'http://cdn.test/bass.wav', bars: 4 }
    await gen.loadLoop(clip)
    gen.setLoopMode(true)
    gen.setLoopMode(false)
    // Use last Player result — BassGenerator constructor also creates Player instances
    const mockPlayer = (tone.Player as ReturnType<typeof vi.fn>).mock.results.at(-1)?.value
    expect(mockPlayer?.stop).toHaveBeenCalled()
  })

  it('setLoopMode(false) before loadLoop does not throw', () => {
    expect(() => gen.setLoopMode(false)).not.toThrow()
  })
})
