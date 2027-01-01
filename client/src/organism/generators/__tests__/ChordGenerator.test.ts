import { beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganismMode } from '../../physics/types'
import type { PhysicsState } from '../../physics/types'
import { OState } from '../../state/types'
import { createToneMock, mockPartStart } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())

import { ChordGenerator, pocketChordBelowLead } from '../ChordGenerator'
import { getConductor, resetConductor } from '../../conductor/Conductor'
import * as Tone from 'tone'
import { RAP_STYLES, setStyleTake, wayFor } from '../rap/rapStyles'
import { setSessionSalt } from '../freeplay/utils'

function makePhysics(overrides: Partial<PhysicsState> = {}): PhysicsState {
  return {
    bounce: 0.5, swing: 0.5, pocket: 0, presence: 0, density: 0.3,
    mode: OrganismMode.Smoke, pulse: 90, beatDurationMs: 667,
    sixteenthDurationMs: 167, swungSixteenthMs: 334,
    timestamp: 1000, frameIndex: 43, voiceActive: false,
    ...overrides,
  }
}

function makeOrganism(overrides: Partial<import('../../state/types').OrganismState> = {}): import('../../state/types').OrganismState {
  return {
    current: OState.Flow,
    previous: OState.Breathing,
    framesInState: 100,
    msInState: 2300,
    barsInState: 2,
    awakeningProgress: 1,
    breathingWarmth: 0.8,
    flowDepth: 0.6,
    syllabicDensity: 0,
    cadenceLockBars: 0,
    cadenceLockAchieved: true,
    silenceDurationMs: 0,
    lastTransitionPhysics: null,
    timestamp: 1000,
    frameIndex: 43,
    ...overrides,
  }
}

describe('ChordGenerator (Phase 4 — passive Conductor reader)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    resetConductor()
  })

  it('builds a Part on first Flow transition (read from Conductor)', () => {
    const gen = new ChordGenerator()
    gen.onStateTransition(OState.Flow, makePhysics())
    expect(mockPartStart).toHaveBeenCalledTimes(1)
  })

  it('onSectionChange does NOT rotate progression — Orchestrator owns that now', () => {
    const gen = new ChordGenerator()
    gen.onStateTransition(OState.Flow, makePhysics())
    expect(mockPartStart).toHaveBeenCalledTimes(1)
    gen.onSectionChange('verse')
    // Section change only swaps technique — no Part rebuild without a
    // conductor.pickNewProgression() driven by the Orchestrator.
    expect(mockPartStart).toHaveBeenCalledTimes(1)
  })

  it('plays the plain backup sound only when the instrument failed to load', () => {
    const gen = new ChordGenerator()
    const inner = gen as unknown as { synth: { isLoaded?: boolean; gaveUp?: boolean }; fallbackGate: { isOpen: boolean } }
    expect(getConductor().currentVoicing().inner.length).toBeGreaterThan(0)
    inner.synth = { triggerAttackRelease: vi.fn(), isLoaded: true, dispose: vi.fn() } as never
    gen.triggerAnswerStab(10, 0.8)
    expect(inner.fallbackGate.isOpen).toBe(false)

    // Still loading: wait for the real instrument.
    inner.synth.isLoaded = false
    gen.triggerAnswerStab(10, 0.8)
    expect(inner.fallbackGate.isOpen).toBe(false)

    inner.synth.gaveUp = true
    gen.triggerAnswerStab(10, 0.8)
    expect(inner.fallbackGate.isOpen).toBe(true)
    gen.dispose()
  })

  it.each(['lead', 'support'] as const)('plays a broken chord one note at a time, all the way through (%s)', (role) => {
    const salt = Array.from({ length: 500 }, (_, i) => i).find((i) => wayFor(i, RAP_STYLES.trap) === 'broken')!
    setSessionSalt(salt)
    setStyleTake(salt)
    const gen = new ChordGenerator()
    const conductor = getConductor()
    vi.spyOn(conductor, 'getScoreFrame').mockReturnValue({ ...conductor.getScoreFrame(), subGenre: 'trap' })
    const live = vi.spyOn(gen as any, 'createLivePart')
    gen.setRole(role)
    gen.onStateTransition(OState.Flow, makePhysics())
    const events = live.mock.lastCall![1] as Array<{ time: string; notes: string[] }>
    expect(events.every((e) => e.notes.length === 1)).toBe(true)
    expect(new Set(events.map((e) => e.notes[0])).size).toBeGreaterThanOrEqual(3)
    // Behind a lead the plan is four bars: none of them may be cut off.
    expect(new Set(events.map((e) => e.time.split(':')[0])).size).toBe(role === 'lead' ? 2 : 4)
    // Longer notes and less density both strike less often: the harmony must stay whole.
    const whole = new Set(events.map((e) => e.notes[0]))
    const now = () => live.mock.lastCall![1] as typeof events
    const rebuild = () => { (gen as any).lastRebuildTime = -Infinity; (gen as any).rebuildPart('test') }
    gen.setNoteLength(1, 2)
    rebuild()
    expect(now().length).toBeLessThanOrEqual(2)
    for (const e of now()) expect(e.notes.length).toBeGreaterThanOrEqual(3)
    expect(new Set(now().flatMap((e) => e.notes))).toEqual(whole)
    gen.setNoteLength(0.5, 2)
    gen.setPartAmount(0)
    rebuild()
    expect(now().length).toBeLessThan(events.length)
    expect(new Set(now().flatMap((e) => e.notes))).toEqual(whole)
    gen.setPartAmount(0.6)
    rebuild()
    expect(now()).toEqual(events)
    setStyleTake(null)
  })

  it('delegates pickNewProgression to the Conductor', () => {
    const gen = new ChordGenerator()
    const conductor = getConductor()
    const spy = vi.spyOn(conductor, 'pickNewProgression')
    gen.pickNewProgression()
    expect(spy).toHaveBeenCalledTimes(1)
  })

  it('delegates lock/unlock to the Conductor', () => {
    const gen = new ChordGenerator()
    const conductor = getConductor()
    gen.lockProgression()
    expect(conductor.isProgressionLocked()).toBe(true)
    gen.unlockProgression()
    expect(conductor.isProgressionLocked()).toBe(false)
  })

  it('keeps conductor chord dirty until a throttled rebuild actually runs', () => {
    const nowSpy = vi.spyOn(performance, 'now')
    nowSpy.mockReturnValue(1000)

    try {
      const gen = new ChordGenerator()
      const physics = makePhysics()
      const organism = makeOrganism()
      gen.onStateTransition(OState.Flow, physics)

      vi.clearAllMocks()
      getConductor().advanceChord()
      expect(mockPartStart).not.toHaveBeenCalled()
      expect((gen as any).conductorChordDirty).toBe(true)

      nowSpy.mockReturnValue(1001)
      gen.processFrame(physics, organism)
      expect(mockPartStart).not.toHaveBeenCalled()
      expect((gen as any).conductorChordDirty).toBe(true)

      // MIN_REBUILD_INTERVAL_MS is 900, so 1600 is only a 600ms gap and the
      // rebuild is still (correctly) throttled. Advance past the real interval.
      nowSpy.mockReturnValue(1000 + 900 + 1)
      gen.processFrame(physics, organism)
      expect(mockPartStart).toHaveBeenCalled()
      expect((gen as any).conductorChordDirty).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it('freeplay ignores section technique automation so the comp plan owns the rhythm', () => {
    const gen = new ChordGenerator()
    const physics = makePhysics({ mode: OrganismMode.Smoke })
    const organism = makeOrganism()

    gen.onSectionChange('verse')
    gen.onStateTransition(OState.Flow, physics)
    gen.processFrame(physics, organism)

    expect(gen.getTechnique()).toBe('piano-block-chord')
  })

  it('freeplay uses a 4-bar comp loop instead of a tiny 2-bar cell', () => {
    const gen = new ChordGenerator()
    gen.onStateTransition(OState.Flow, makePhysics({ mode: OrganismMode.Smoke }))

    const partMock = Tone.Part as unknown as {
      mock: { instances: Array<{ loopEnd: string }> }
    }
    const part = partMock.mock.instances.at(-1)
    expect(part?.loopEnd).toBe('4m')
  })

  it.each(['lead', 'support'] as const)('a %s comp fills every bar of its loop — no silent second half', (role) => {
    const gen = new ChordGenerator()
    gen.setRole(role)
    gen.onStateTransition(OState.Flow, makePhysics())
    const partMock = Tone.Part as unknown as {
      mock: { calls: Array<[unknown, Array<{ time: string }>]>; instances: Array<{ loopEnd: string }> }
    }
    const bars = new Set(partMock.mock.calls.at(-1)![1].map(e => Number(String(e.time).split(':')[0])))
    expect(bars.size).toBe(parseInt(partMock.mock.instances.at(-1)!.loopEnd, 10))
  })

  it('authored mode still applies section technique automation', () => {
    const gen = new ChordGenerator()
    const physics = makePhysics({ mode: OrganismMode.Smoke })
    const organism = makeOrganism()

    gen.setFreeplay(false)
    gen.onSectionChange('verse')
    gen.onStateTransition(OState.Flow, physics)
    gen.processFrame(physics, organism)

    expect(gen.getTechnique()).toBe('piano-rolled-chord')
  })
})

describe('pocketChordBelowLead', () => {
  it('keeps accompaniment below the lead and limits it to three voices', () => {
    const voiced = pocketChordBelowLead(['C4', 'E4', 'G4', 'B4', 'D5'])
    expect(voiced).toHaveLength(3)
    expect(voiced.map((note) => Tone.Frequency(note).toMidi()).every((midi) => midi <= 67)).toBe(true)
  })
})
