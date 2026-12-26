import { describe, expect, it, vi, beforeEach } from 'vitest'
import { OrganismMode } from '../../physics/types'
import type { PhysicsState } from '../../physics/types'
import { OState } from '../../state/types'
import type { OrganismState } from '../../state/types'
import { GeneratorName } from '../types'
import { createToneMock, mockGainRampTo, mockFilterFreqRampTo } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())

import * as Tone from 'tone'
import { TextureGenerator, buildTextureBedVoicing, castPad } from '../TextureGenerator'

// ── Helpers ─────────────────────────────────────────────────────────

function makePhysics(overrides: Partial<PhysicsState> = {}): PhysicsState {
  return {
    bounce: 0.5, swing: 0.5, pocket: 0, presence: 0, density: 0.3,
    mode: OrganismMode.Glow, pulse: 90, beatDurationMs: 667,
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

describe('TextureGenerator', () => {
  let gen: TextureGenerator

  beforeEach(() => {
    vi.clearAllMocks()
    gen = new TextureGenerator()
    gen.setEnabled(true)
  })

  it('has correct generator name', () => {
    expect(gen.name).toBe(GeneratorName.Texture)
  })

  it('re-strikes a 2-bar pad when the recording cannot ring that long', () => {
    // The mock has no Tone.Time, so a bar is the 2 s fallback.
    const strikes = (ringSec: number) => {
      const pad = new TextureGenerator() as any
      pad.setEnabled(true)
      const schedule = vi.spyOn(Tone.getTransport(), 'scheduleRepeat')
      vi.spyOn(Tone, 'getTransport').mockReturnValue({ ...Tone.getTransport(), scheduleRepeat: schedule } as any)
      pad.sectionPadHoldBars = 2
      const trigger = vi.fn()
      pad.padSampler = { isLoaded: true, ringSec, releaseAll: vi.fn(), triggerAttackRelease: trigger }
      pad.startPadLoop()
      const bar = schedule.mock.calls.at(-1)![0] as (time: number) => void
      bar(1); bar(3)
      vi.restoreAllMocks()
      return trigger.mock.calls.map((c) => c[1])
    }
    expect(strikes(2.7)).toEqual(['1m', '1m'])
    expect(strikes(9)).toEqual(['2m'])
  })

  it('DORMANT → gain ramps to 0', () => {
    const physics = makePhysics()
    gen.onStateTransition(OState.Dormant, physics)
    expect(mockGainRampTo).toHaveBeenCalledWith(0, 1.0)
  })

  it('AWAKENING → very low activity (< 0.1)', () => {
    const physics = makePhysics()
    const organism = makeOrganism({
      current: OState.Awakening,
      awakeningProgress: 0.5,
    })

    for (let i = 0; i < 200; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    // 0.05 * 0.5 = 0.025 target, should converge near that
    expect(report.activityLevel).toBeLessThan(0.1)
  })

  it('FLOW with flowDepth=1.0 → activity converges toward 0.65', () => {
    const physics = makePhysics()
    gen.setRole('lead')   // measure the pure reactive curve (ceiling 1.0)
    const organism = makeOrganism({
      current: OState.Flow,
      flowDepth: 1.0,
    })

    for (let i = 0; i < 400; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    // Target: 0.55 + 0.10 * 1.0 = 0.65. Pads are the harmonic COLOR, not a
    // subliminal bed (2026-07-11 fire-beats) — the old 0.28 left them inaudible.
    expect(report.activityLevel).toBeGreaterThan(0.55)
    expect(report.activityLevel).toBeLessThan(0.72)
  })

  it('setThinning(true) → target level cut to 40%', () => {
    const physics = makePhysics()
    const organism = makeOrganism({
      current: OState.Flow,
      flowDepth: 1.0,
    })

    gen.setThinning(true)

    for (let i = 0; i < 400; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    // 0.65 target × 0.4 thinning, scaled by the default (non-lead) role ceiling.
    expect(report.activityLevel).toBeLessThan(0.20)
    expect(report.activityLevel).toBeGreaterThan(0.08)
  })

  it('mode change → filter frequency morphs toward new mode target', () => {
    const physicsHeat = makePhysics({ mode: OrganismMode.Heat })
    const organism = makeOrganism({ current: OState.Breathing })

    gen.processFrame(physicsHeat, organism)

    // Heat mode filter target = 800 Hz (per TexturePatternLibrary)
    expect(mockFilterFreqRampTo).toHaveBeenCalledWith(800, 1.0)

    mockFilterFreqRampTo.mockClear()

    const physicsIce = makePhysics({ mode: OrganismMode.Ice })
    gen.processFrame(physicsIce, organism)

    // Ice mode filter target = 1200 Hz (per TexturePatternLibrary)
    expect(mockFilterFreqRampTo).toHaveBeenCalledWith(1200, 1.0)
  })

  it('reset() zeros activity and disables thinning', () => {
    const physics = makePhysics()
    const organism = makeOrganism({ current: OState.Flow, flowDepth: 1 })
    for (let i = 0; i < 100; i++) gen.processFrame(physics, organism)

    gen.reset()
    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBe(0)
    expect(mockGainRampTo).toHaveBeenCalledWith(0, 0.5)
  })

  it('applyVolumeMultiplier stores one shared texture/pad multiplier', () => {
    gen.applyVolumeMultiplier(0.75)
    expect((gen as any).textureVolumeMultiplier).toBe(0.75)
    expect((gen as any).padVolumeMultiplier).toBe(0.75)
  })

  it('uses the existing sampler swap for an explicit texture voice and restores Auto', () => {
    gen.setInstrumentPerformer('choir')
    expect((gen as any).explicitPerformerId).toBe('choir')
    expect(gen.getPadDebug().voice).toBe('soundfont:choir_aahs')

    gen.setInstrumentPerformer(null)
    expect((gen as any).explicitPerformerId).toBeNull()
    expect(gen.getPadDebug().voice).toBe('soundfont:string_ensemble_1')
  })

  it('ignores an instrument that is not texture-capable', () => {
    gen.setInstrumentPerformer('flute')
    expect((gen as any).explicitPerformerId).toBeNull()
  })
})

describe('buildTextureBedVoicing', () => {
  it('does not octave-double the bed and leaves space under a featured lead', () => {
    const voiced = buildTextureBedVoicing([48, 52, 55, 59], { leadPocketed: true, featured: false })
    expect(voiced.length).toBeLessThanOrEqual(2)
    expect(Math.max(...voiced)).toBeLessThanOrEqual(64)
  })

  it('allows a featured texture to carry a fuller four-note voicing', () => {
    expect(buildTextureBedVoicing([48, 52, 55, 59], { leadPocketed: false, featured: true }))
      .toEqual([48, 52, 55, 59])
  })
})

describe('casting the pad', () => {
  it('never doubles the chord instrument or repeats the last beat', () => {
    for (const chord of ['strings', 'organ', 'choir', 'rhodes', null]) {
      for (const previous of ['strings', 'choir', 'organ', 'french-horn', null]) {
        for (let r = 0; r <= 1; r += 0.05) {
          const pick = castPad(r, chord, previous)
          expect(pick).toBeTruthy()
          expect(pick).not.toBe(chord)
          expect(pick).not.toBe(previous)
        }
      }
    }
  })

  it('changes from beat to beat, and replays for the same seed', () => {
    const gen = new TextureGenerator() as any
    const heard: string[] = []
    for (let salt = 1; salt <= 12; salt++) { gen.castForNewBeat(salt); heard.push(gen.padPerformerId) }
    expect(new Set(heard).size).toBeGreaterThanOrEqual(3)
    for (let i = 1; i < heard.length; i++) expect(heard[i]).not.toBe(heard[i - 1])
    gen.castForNewBeat(12)
    expect(gen.padPerformerId).toBe(heard[11])
  })
})
