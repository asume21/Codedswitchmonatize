import { describe, expect, it, vi, beforeEach } from 'vitest'
import type { LoopClip } from '@shared/loopPack'
import { OrganismMode } from '../../physics/types'
import type { PhysicsState } from '../../physics/types'
import { OState } from '../../state/types'
import type { OrganismState } from '../../state/types'
import { DrumInstrument, GeneratorName } from '../types'
import { createToneMock, mockGainRampTo } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())

import * as Tone from 'tone'
import { DrumGenerator } from '../DrumGenerator'
// Imported AFTER vi.mock('tone') — CompositionClock imports Tone, and a top-level
// import above the mock breaks vitest's hoisting.
import { quantizeGridTime } from '../CompositionClock'

// ── Helpers ─────────────────────────────────────────────────────────

/**
 * loadGeneratedPattern(hits, force=true) defers rebuildPart through
 * setTimeout(0) on purpose — the "TANK BUILD" yield that lets Tone's scheduler
 * drain before a new Part is created (DrumGenerator.ts:346-354). Anything
 * asserting on the REBUILT pattern after a forced load must let that macrotask
 * run first, or it reads the state from before the rebuild.
 */
const flushForcedRebuild = () => new Promise<void>(resolve => setTimeout(resolve, 0))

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

describe('DrumGenerator', () => {
  let gen: DrumGenerator

  beforeEach(() => {
    vi.clearAllMocks()
    gen = new DrumGenerator()
  })

  it('has correct generator name', () => {
    expect(gen.name).toBe(GeneratorName.Drum)
  })

  it('new drums come in with the new pattern, not halfway through the old one', () => {
    const kit = (gen as unknown as { sampledKit: { castForNewBeat: (salt: number, id: string | null) => void } }).sampledKit
    const cast = vi.spyOn(kit, 'castForNewBeat')
    const hits = [{ instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 }]
    const lastPart = () => vi.mocked(Tone.Part).mock.calls.at(-1)![0] as unknown as (time: number, event: unknown) => void
    gen.castForNewBeat(1, 'nas') // nothing plays yet: right away
    expect(cast).toHaveBeenLastCalledWith(1, 'nas')
    gen.loadGeneratedPattern(hits)
    const oldPart = lastPart()
    gen.castForNewBeat(2, 'southside')
    oldPart(1, { ...hits[0], microShift: 0 })
    expect(cast).toHaveBeenCalledTimes(1)
    ;(gen as unknown as { rebuildPart: (h: typeof hits) => void }).rebuildPart(hits)
    lastPart()(2, { ...hits[0], microShift: 0 })
    lastPart()(3, { ...hits[0], microShift: 0 })
    expect(cast).toHaveBeenCalledTimes(2)
    expect(cast).toHaveBeenLastCalledWith(2, 'southside')
  })

  it('getActivityReport() returns level=0 in DORMANT state', () => {
    gen.processFrame(makePhysics(), makeOrganism({ current: OState.Dormant }))
    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeLessThan(0.01)
    expect(report.name).toBe(GeneratorName.Drum)
  })

  it('onStateTransition(AWAKENING) → activityLevel approaches 0.15', () => {
    const physics = makePhysics()
    gen.onStateTransition(OState.Awakening, physics)

    // Simulate several frames in awakening
    const organism = makeOrganism({
      current: OState.Awakening,
      awakeningProgress: 1.0,
    })
    for (let i = 0; i < 200; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeGreaterThan(0.10)
    expect(report.activityLevel).toBeLessThan(0.25)
  })

  it('onStateTransition(BREATHING) → activityLevel approaches 0.55', () => {
    const physics = makePhysics()
    gen.setRole('lead')   // measure the pure reactive curve (ceiling 1.0)
    gen.onStateTransition(OState.Breathing, physics)

    const organism = makeOrganism({
      current: OState.Breathing,
      breathingWarmth: 1.0,
    })
    for (let i = 0; i < 300; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeGreaterThan(0.40)
    expect(report.activityLevel).toBeLessThan(0.65)
  })

  it('onStateTransition(FLOW) → activityLevel approaches 0.85', () => {
    const physics = makePhysics()
    gen.setRole('lead')   // measure the pure reactive curve (ceiling 1.0)
    gen.onStateTransition(OState.Flow, physics)

    const organism = makeOrganism({
      current: OState.Flow,
      flowDepth: 1.0,
    })
    for (let i = 0; i < 400; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeGreaterThan(0.70)
    expect(report.activityLevel).toBeLessThan(0.95)
  })

  it('role "out" silences the part regardless of Flow state (composer sits it out)', () => {
    const physics = makePhysics()
    gen.setRole('out')
    gen.onStateTransition(OState.Flow, physics)

    const organism = makeOrganism({ current: OState.Flow, flowDepth: 1.0 })
    for (let i = 0; i < 400; i++) {
      gen.processFrame(physics, organism)
    }

    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBeLessThan(0.001)
  })

  it('processFrame with high presence → hat velocity reduced (pocket behavior)', () => {
    const physics = makePhysics({ presence: 0.9 })
    gen.onStateTransition(OState.Breathing, physics)

    const organism = makeOrganism({ current: OState.Breathing, breathingWarmth: 1 })
    gen.processFrame(physics, organism)

    // Gain rampTo should have been called (output level applied)
    expect(mockGainRampTo).toHaveBeenCalled()
  })

  it('processFrame with bounce=1.0 → kick velocity increased', () => {
    const physics = makePhysics({ bounce: 1.0 })
    gen.onStateTransition(OState.Breathing, physics)

    const organism = makeOrganism({ current: OState.Breathing })
    gen.processFrame(physics, organism)

    // The drum generator stores bounce for dynamic application
    expect(mockGainRampTo).toHaveBeenCalled()
  })

  it('pattern rebuilds on state transition without error', () => {
    const physics = makePhysics()
    expect(() => gen.onStateTransition(OState.Breathing, physics)).not.toThrow()
    expect(() => gen.onStateTransition(OState.Flow, physics)).not.toThrow()
  })

  it('keeps the backbeat AND the closed-hat pulse when section density is sparse', async () => {
    gen.setSectionDensity(0.25)

    gen.loadGeneratedPattern([
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
      { instrument: DrumInstrument.Snare, time: '0:1:0', velocity: 0.8 },
      { instrument: DrumInstrument.Hat, time: '0:2:0', velocity: 0.5 },   // closed — the pulse
      { instrument: DrumInstrument.Hat, time: '0:2:2', velocity: 0.68 },  // open accent — decoration
      { instrument: DrumInstrument.Perc, time: '0:3:0', velocity: 0.4 },
    ], true)
    await flushForcedRebuild()

    // REVISED 2026-08-08 (user: "drums are very sparse"). The sparse tier used to
    // strip every hat, which the orchestrator's own comment contradicted — it
    // claims a "kick+hat skeleton". In hip-hop the hats ARE the motion, so
    // removing them first reads as broken rather than stripped. Sparse now keeps
    // the backbeat plus the CLOSED hat pulse (42) and drops the loud decoration:
    // perc and open-hat accents.
    const partMock = Tone.Part as unknown as { mock: { calls: Array<[unknown, Array<{ instrument: DrumInstrument }>]> } }
    expect(partMock.mock.calls.at(-1)?.[1].map(hit => hit.instrument))
      .toEqual([DrumInstrument.Kick, DrumInstrument.Snare, DrumInstrument.Hat])
  })


  it('keeps hits in the LAST bar of a long pattern — the loop must not fold', () => {
    // quantizeGridTime wraps times modulo its loopBars argument and DEFAULTS TO 4.
    // Called without it, an 8-bar pattern folded onto bars 0-3 while loopEnd stayed
    // at 8 bars, so the Part played four bars of drums and four bars of SILENCE
    // forever. Measured live: loopEnd 13.33s with hitsPerBar [22,26,22,26].
    // The user: "no way you can build a beat from drums that start and stop".
    const eightBars = quantizeGridTime('7:0:0', 8)
    expect(eightBars.startsWith('7:')).toBe(true)

    // ...and the default really does fold, which is why it must be passed.
    expect(quantizeGridTime('7:0:0').startsWith('3:')).toBe(true)
  })

  it('keeps default runtime pocket tight instead of dragging the kit late', async () => {
    const mockRandom = vi.spyOn(Math, 'random').mockReturnValue(0.5)
    try {
      gen.loadGeneratedPattern([
        { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
        { instrument: DrumInstrument.Snare, time: '0:1:0', velocity: 0.8 },
        { instrument: DrumInstrument.Hat, time: '0:0:1', velocity: 0.5 },
      ], true)
      await flushForcedRebuild()

      const partMock = Tone.Part as unknown as {
        mock: {
          calls: Array<[unknown, Array<{ instrument: DrumInstrument; microShift: number }>]>
        }
      }
      const events = partMock.mock.calls.at(-1)?.[1] ?? []
      const snare = events.find(event => event.instrument === DrumInstrument.Snare)
      const hat = events.find(event => event.instrument === DrumInstrument.Hat)

      // grooveSnareLagMs/grooveHatShiftPct are now seeded off the freeplay
      // session salt (mulberry32), not Math.random() — the Math.random mock
      // above no longer influences them, only whatever other jitter this
      // code path might touch. True range for snare is [0, 0.008)s; the old
      // [0.002, 0.007] window was narrower than that, so ~37.5% of draws
      // legitimately fell outside it (a flaky test, not a flaky
      // implementation) — asserting the actual mathematically-guaranteed
      // bounds instead.
      expect(snare?.microShift).toBeGreaterThanOrEqual(0)
      expect(snare?.microShift).toBeLessThan(0.008)
      expect(hat?.microShift).toBeGreaterThanOrEqual(0)
      expect(hat?.microShift).toBeLessThanOrEqual(0.003)
    } finally {
      mockRandom.mockRestore()
    }
  })

  it('reset() zeros activity level', () => {
    const physics = makePhysics()
    gen.onStateTransition(OState.Breathing, physics)
    const organism = makeOrganism({ current: OState.Breathing, breathingWarmth: 1 })
    for (let i = 0; i < 100; i++) gen.processFrame(physics, organism)

    gen.reset()
    const report = gen.getActivityReport(Date.now())
    expect(report.activityLevel).toBe(0)
  })

  it('supports odd time signatures (3/4, 5/4, 7/8) without crashing', () => {
    const transport = Tone.getTransport()
    
    transport.timeSignature = 3
    expect(() => gen.loadGeneratedPattern([
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
      { instrument: DrumInstrument.Snare, time: '0:1:0', velocity: 0.8 },
      { instrument: DrumInstrument.Hat, time: '0:2:0', velocity: 0.5 },
    ], true)).not.toThrow()

    transport.timeSignature = 5
    expect(() => gen.loadGeneratedPattern([
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
      { instrument: DrumInstrument.Snare, time: '0:2:0', velocity: 0.8 },
      { instrument: DrumInstrument.Hat, time: '0:4:0', velocity: 0.5 },
    ], true)).not.toThrow()

    transport.timeSignature = 7.8
    expect(() => gen.loadGeneratedPattern([
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
      { instrument: DrumInstrument.Snare, time: '0:3:0', velocity: 0.8 },
    ], true)).not.toThrow()
  })

  it('adjusts swingAmount based on the sub-genre', () => {
    gen.setGenreTarget('jazz')
    expect(gen.swingAmount).toBe(0.08)
    
    gen.setGenreTarget('edm')
    expect(gen.swingAmount).toBe(0)
    
    gen.setGenreTarget('boom-bap')
    expect(gen.swingAmount).toBe(0.05)
  })

  it('applies genre-aware velocity profiles to kick/snare while preserving hat accent dynamics for rap', async () => {
    gen.setEnabled(true)
    gen['lastKickTime'] = -100 // Avoid test-induced sidechain ducking
    
    // 1. Test Snare in Trap (compresses kick/snare range for hard punch: 0.5 * 0.25 + 0.75 = 0.875)
    gen.setGenreTarget('trap')
    gen.loadGeneratedPattern([
      { instrument: DrumInstrument.Snare, time: '0:1:0', velocity: 0.5 },
      { instrument: DrumInstrument.Hat,   time: '0:0:0', velocity: 0.35 },
    ], true)
    await flushForcedRebuild()
    
    let partMock = Tone.Part as any
    let lastCall = partMock.mock.calls.at(-1)
    let callback = lastCall[0]
    let events = lastCall[1]
    
    let spy = vi.spyOn(gen['sampledKit']!, 'trigger').mockReturnValue(true)
    callback(0, events[0])
    expect(spy).toHaveBeenCalledWith(DrumInstrument.Snare, expect.any(Number), 0.875, 0.5, false)

    // 2. Hat in Trap keeps its authored accent-map velocity (0.35, NOT flattened to 0.8375)
    spy.mockClear()
    callback(0, events[1])
    expect(spy).toHaveBeenCalledWith(DrumInstrument.Hat, expect.any(Number), 0.35, 0.35, false)
  })

  it('plays every hit at the time it was given, though notes are queued ahead', async () => {
    // As in the app: Tone.now() runs 0.8s ahead of what is sounding, and hands
    // over notes 0.4s at a time. Clamping to it piled each batch up at its end.
    vi.mocked(Tone.immediate).mockReturnValue(10)
    vi.mocked(Tone.now).mockReturnValue(10.8)
    try {
      gen.setEnabled(true)
      gen.loadGeneratedPattern([{ instrument: DrumInstrument.Hat, time: '0:0:0', velocity: 0.4, microShift: 0 }], true)
      await flushForcedRebuild()
      const [callback, events] = (Tone.Part as any).mock.calls.at(-1)
      const trigger = vi.spyOn(gen['sampledKit']!, 'trigger').mockReturnValue(true)
      const times = [10.41, 10.517, 10.624, 10.731]
      for (const t of times) callback(t, events[0])
      expect(trigger.mock.calls.map((call) => call[1])).toEqual(times)
    } finally {
      vi.mocked(Tone.immediate).mockReturnValue(0)
      vi.mocked(Tone.now).mockReturnValue(0)
    }
  })

  it('supports pattern locking and unlocking', async () => {
    const hits = [
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 },
      { instrument: DrumInstrument.Snare, time: '0:2:0', velocity: 0.8 },
    ]
    gen.loadGeneratedPattern(hits, true)
    await flushForcedRebuild()
    
    expect(gen.isPatternLocked()).toBe(false)
    
    const locked = gen.lockPattern()
    expect(gen.isPatternLocked()).toBe(true)
    expect(locked.length).toBe(2)
    expect(gen.getLockedHits()).toEqual(locked)
    
    // Rebuilds should be blocked when locked
    gen.onStateTransition(OState.Breathing, makePhysics())
    expect(gen.getLockedHits()).toEqual(locked)
    
    gen.unlockPattern()
    expect(gen.isPatternLocked()).toBe(false)
    expect(gen.getLockedHits()).toEqual([])
  })

  it('blocks all pattern rebuilds and immediate hits when disabled', () => {
    gen.setEnabled(false)
    
    const hits = [{ instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 }]
    gen.loadGeneratedPattern(hits, true)
    expect(gen['part']).toBeNull()
    
    const spy = vi.spyOn(gen['sampledKit']!, 'trigger').mockReturnValue(true)
    gen.triggerImmediateHit(DrumInstrument.Kick, 0.8)
    expect(spy).not.toHaveBeenCalled()
  })

  it('triggers kick sidechain callback when kick is played', () => {
    const callback = vi.fn()
    gen.setKickTriggerCallback(callback)
    
    vi.spyOn(gen['sampledKit']!, 'trigger').mockReturnValue(true)
    gen['triggerDrum'](DrumInstrument.Kick, 1.5, 0.8, 0.8)
    expect(callback).toHaveBeenCalledWith(expect.any(Number))
  })

  it('triggers cinematic impact hits', () => {
    const kickSubSpy = vi.spyOn(gen['kickSub']!, 'triggerAttackRelease')
    const hatOpenSpy = vi.spyOn(gen['hatOpen']!, 'triggerAttackRelease')
    
    gen.triggerImpact(5.0, 0.95)
    
    expect(kickSubSpy).toHaveBeenCalledWith('G0', '2n', expect.any(Number), 0.95)
    expect(hatOpenSpy).toHaveBeenCalledWith('4n', expect.any(Number), 0.95 * 0.7)
  })

  it('throttles pattern rebuilds to MIN_REBUILD_INTERVAL_MS', () => {
    const rebuildSpy = vi.spyOn(gen as any, 'rebuildPart')
    const hits = [{ instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 }]
    
    const originalNow = performance.now
    performance.now = vi.fn().mockReturnValue(1000)
    
    gen.loadGeneratedPattern(hits, false)
    expect(rebuildSpy).toHaveBeenCalledTimes(1)
    
    rebuildSpy.mockClear()
    gen.loadGeneratedPattern(hits, false)
    expect(rebuildSpy).not.toHaveBeenCalled()
    
    // MIN_REBUILD_INTERVAL_MS is 900 (DrumGenerator.ts:335). This step used to
    // advance to 1600 — only a 600ms gap — which the throttle correctly rejects.
    // Advance past the real interval instead of encoding a stale 500ms guess.
    performance.now = vi.fn().mockReturnValue(1000 + 900 + 1)
    gen.loadGeneratedPattern(hits, false)
    expect(rebuildSpy).toHaveBeenCalledTimes(1)
    
    performance.now = originalNow
  })

  it('broadcasts beat pattern to BeatMaker and deduplicates it', async () => {
    const originalWindow = global.window
    const dispatchSpy = vi.fn()
    global.window = { dispatchEvent: dispatchSpy } as any
    
    const hits = [
      { instrument: DrumInstrument.Kick, time: '0:0:0', velocity: 0.9 }
    ]
    
    gen.loadGeneratedPattern(hits, true)
    await flushForcedRebuild()
    expect(dispatchSpy).toHaveBeenCalledTimes(1)
    
    const event = dispatchSpy.mock.calls[0][0]
    expect(event.type).toBe('ai:loadBeatPattern')
    expect(event.detail.tracks.find((t: any) => t.id === 'kick').pattern[0].active).toBe(true)
    
    global.window = originalWindow
  })

  it('nullifies references on dispose() to avoid memory leaks', () => {
    gen.dispose()
    expect(gen['kickSub']).toBeNull()
    expect(gen['kickClick']).toBeNull()
    expect(gen['snareBody']).toBeNull()
    expect(gen['snareTone']).toBeNull()
    expect(gen['hat']).toBeNull()
    expect(gen['hatOpen']).toBeNull()
    expect(gen['perc']).toBeNull()
    expect(gen['sampledKit']).toBeNull()
  })
})

describe('DrumGenerator — loop mode', () => {
  let gen: DrumGenerator

  beforeEach(() => {
    vi.clearAllMocks()
    gen = new DrumGenerator()
  })

  it('loadLoop creates a Tone.Player with loop:true', async () => {
    const { Player } = await import('tone')
    const clip: LoopClip = { id: 'd1', url: 'http://cdn.test/drums.wav', bars: 4 }
    await gen.loadLoop(clip)
    expect(Player).toHaveBeenCalledWith(expect.objectContaining({ url: clip.url, loop: true }))
  })

  it('setLoopMode(true) schedules player start at next bar boundary', async () => {
    const tone = await import('tone')
    const clip: LoopClip = { id: 'd1', url: 'http://cdn.test/drums.wav', bars: 4 }
    await gen.loadLoop(clip)
    gen.setLoopMode(true)
    expect(tone.getTransport().scheduleOnce).toHaveBeenCalledWith(expect.any(Function), '@1m')
  })

  it('setLoopMode(false) stops the player', async () => {
    const tone = await import('tone')
    const clip: LoopClip = { id: 'd1', url: 'http://cdn.test/drums.wav', bars: 4 }
    await gen.loadLoop(clip)
    gen.setLoopMode(true)
    gen.setLoopMode(false)
    // The mock player's stop should have been called — use last result since
    // SampledDrumKit also creates Player instances in DrumGenerator's constructor
    const mockPlayer = (tone.Player as ReturnType<typeof vi.fn>).mock.results.at(-1)?.value
    expect(mockPlayer?.stop).toHaveBeenCalled()
  })

  it('stopLoopPlayback clears pending loop starts before they can fire later', async () => {
    const tone = await import('tone')
    const clip: LoopClip = { id: 'd1', url: 'http://cdn.test/drums.wav', bars: 4 }
    await gen.loadLoop(clip)
    gen.setLoopMode(true)

    gen.stopLoopPlayback()

    expect(tone.getTransport().clear).toHaveBeenCalledWith(0)
    const mockPlayer = (tone.Player as ReturnType<typeof vi.fn>).mock.results.at(-1)?.value
    expect(mockPlayer?.stop).toHaveBeenCalled()
  })

  it('setLoopMode(false) before loadLoop does not throw', () => {
    expect(() => gen.setLoopMode(false)).not.toThrow()
  })
})

// ── Loop length follows the pattern ──────────────────────────────────
// The Part was pinned to loopEnd '4m'. Once the orchestrator builds a whole
// SECTION (the locked 4-bar core tiled across 16 bars with a turnaround on the
// last one), a 4-bar loop point would replay bars 1-4 forever and the turnaround
// would never sound. The loop length has to be the pattern's own length.
describe('DrumGenerator — loop length follows the pattern', () => {
  const barsOfKicks = (bars: number) =>
    Array.from({ length: bars }, (_, b) => ({
      instrument: DrumInstrument.Kick,
      time: `${b}:0:0.00`,
      velocity: 0.9,
    }))

  it('loops a 4-bar pattern at 4 bars', () => {
    const drum = new DrumGenerator()
    drum.loadGeneratedPattern(barsOfKicks(4))
    expect((drum as any).part.loopEnd).toBe('4m')
  })

  it('loops a 16-bar section pattern over all 16 bars', () => {
    const drum = new DrumGenerator()
    drum.loadGeneratedPattern(barsOfKicks(16))
    expect((drum as any).part.loopEnd).toBe('16m')
  })
})
