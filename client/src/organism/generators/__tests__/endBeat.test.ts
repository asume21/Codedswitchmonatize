/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createToneMock } from './__mocks__/toneMock'

vi.mock('tone', () => createToneMock())
import * as Tone from 'tone'
import { getConductor } from '../../conductor/Conductor'
import { OrganismMode, type PhysicsState } from '../../physics/types'
import { OState, type OrganismState } from '../../state/types'
import { GeneratorOrchestrator } from '../GeneratorOrchestrator'

const BAR = 192 * 4
const physics = {
  bounce: 0.5, swing: 0.5, pocket: 0, presence: 0, density: 0.3, mode: OrganismMode.Smoke, pulse: 90, beatDurationMs: 667,
  sixteenthDurationMs: 167, swungSixteenthMs: 334, timestamp: 1000, frameIndex: 43, voiceActive: false,
} as PhysicsState
const flow = {
  current: OState.Flow, previous: OState.Breathing, framesInState: 100, msInState: 2300, barsInState: 2, awakeningProgress: 1,
  breathingWarmth: 0.6, flowDepth: 1, syllabicDensity: 1.5, cadenceLockBars: 0, cadenceLockAchieved: false, silenceDurationMs: 0,
  lastTransitionPhysics: null, timestamp: 1000, frameIndex: 43,
} as OrganismState

describe('ending the beat', () => {
  let band: GeneratorOrchestrator
  let events: Array<{ id: number; tick: number; run: (time: number) => void }>
  const transport = Tone.getTransport() as unknown as { ticks: number; scheduleOnce: unknown; clear: unknown; getTicksAtTime: unknown }

  beforeEach(async () => {
    vi.useFakeTimers()
    events = []
    let id = 0
    transport.ticks = 0
    transport.getTicksAtTime = (t: number) => Math.round(t * 1000) // a tick lasts a millisecond here
    transport.scheduleOnce = vi.fn((run: (time: number) => void, at: string) => { events.push({ id: ++id, tick: parseInt(at, 10), run }); return id })
    transport.clear = vi.fn((gone: number) => { events = events.filter((e) => e.id !== gone) })
    band = new GeneratorOrchestrator()
    await band.start(90)
    for (const part of [(band as any).drum, (band as any).bass, (band as any).chord, (band as any).melody]) part.onStateTransition(OState.Flow, physics)
    ;(band as any).drum.loadGeneratedPattern((band as any).buildDrumHits('trap', 0), true)
    await vi.advanceTimersByTimeAsync(100) // drums are built a moment later
    events = []
  })
  afterEach(() => { band.stop(); vi.useRealTimers() })

  /** Play the Transport on to a tick. */
  const playTo = (tick: number) => {
    for (;;) {
      const next = events.filter((e) => e.tick <= tick).sort((a, b) => a.tick - b.tick)[0]
      if (!next) break
      events.splice(events.indexOf(next), 1)
      transport.ticks = next.tick
      next.run(next.tick / 1000)
    }
    transport.ticks = tick
  }

  it.each([[0, 2], [0.5, 2], [1, 2], [1.5, 4], [6.2, 8]])('pressed at bar %s, lands on bar %s: a whole bar to finish, at the end of a riff', (pressed, landing) => {
    transport.ticks = pressed * BAR
    band.endBeat(() => {})
    const hit = vi.spyOn((band as any).chord, 'playLastHit')
    playTo(landing * BAR - 1)
    expect(hit).not.toHaveBeenCalled()
    playTo(landing * BAR)
    expect(hit).toHaveBeenCalledTimes(1)
  })

  it('everyone hits the home chord together, and nothing written plays after it', () => {
    const conductor = getConductor()
    conductor.advanceChord()
    const played: Array<[string, any]> = []
    for (const name of ['drum', 'bass', 'chord'] as const) {
      const part = (band as any)[name]
      expect(part.playEvent, name).toBeTypeOf('function')
      part.playEvent = (_: number, e: any) => played.push([name, e])
    }
    band.endBeat(() => {})
    playTo(2 * BAR)
    const key = conductor.getKeyPitchClass()
    const home = conductor.getProgression().some((c) => c.rootMidi % 12 === key)
    if (home) expect(conductor.currentChord().rootMidi % 12).toBe(key)
    else expect(conductor.currentChord()).toBe(conductor.getProgression()[0])
    expect(played.map(([name]) => name)).toEqual(['drum', 'drum', 'bass', 'chord'])
    expect(played[3][1].notes.length).toBeGreaterThanOrEqual(3)

    // A part built during the ending may play up to the last bar line, never past it.
    const heard: number[] = []
    const late = vi.mocked(Tone.Part)
    ;(band as any).chord.createLivePart((time: number) => heard.push(time), [])
    const play = late.mock.lastCall![0] as unknown as (time: number, event: unknown) => void
    for (const tick of [2 * BAR - 10, 2 * BAR, 3 * BAR]) play(tick / 1000, {})
    expect(heard).toEqual([(2 * BAR - 10) / 1000])
  })

  it('a muted-out part stays out of the last hit', () => {
    band.setDrumEnabled(false)
    const hit = vi.spyOn((band as any).drum, 'playLastHit')
    band.endBeat(() => {})
    playTo(2 * BAR)
    expect(hit).not.toHaveBeenCalled()
  })

  it('says it is over once, after the last hit has rung, and the next beat starts clean', () => {
    const over = vi.fn()
    expect(band.endBeat(over)).toBe(true)
    expect(band.endBeat(over)).toBe(false)
    playTo(3 * BAR - 1)
    vi.advanceTimersByTime(10_000)
    expect(over).not.toHaveBeenCalled()
    playTo(4 * BAR)
    vi.advanceTimersByTime(10_000)
    expect(over.mock.calls).toEqual([[true]])
    band.stop()
    expect(over).toHaveBeenCalledTimes(1)
    expect((band as any).chord.endTicks).toBe(Infinity)
  })

  it('Sleep and From the top call it off; in the last bar it is too late to start over', () => {
    const over = vi.fn()
    band.endBeat(over)
    band.fromTheTop()
    expect(over.mock.calls).toEqual([[false]])
    expect(events).toEqual([])

    band.endBeat(over)
    playTo(3 * BAR)
    expect(band.isClosing()).toBe(true)
    band.fromTheTop()
    expect(over).toHaveBeenCalledTimes(1)
    band.stop()
    expect(over.mock.calls).toEqual([[false], [false]])
    expect(band.isClosing()).toBe(false)
  })

  it('once it is closing, the song does not move on to another section or chord', () => {
    band.endBeat(() => {})
    const moved = vi.spyOn(getConductor(), 'advanceChord')
    const frame = vi.spyOn((band as any).chord, 'processFrame')
    playTo(BAR)
    ;(band as any).onFrame(physics, flow)
    expect(moved).not.toHaveBeenCalled()
    expect(frame).not.toHaveBeenCalled()
  })
})
