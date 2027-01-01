// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createToneMock } from '../../../organism/generators/__tests__/__mocks__/toneMock'
vi.mock('tone', () => createToneMock())

import * as Tone from 'tone'
import { act, render, renderHook } from '@testing-library/react'
import React from 'react'
import { OrganismProvider } from '../OrganismProvider'
import { useOrganism } from '../OrganismContext'

const keepBandTake = vi.hoisted(() => vi.fn())
vi.mock('../../../components/studio/boothTake', () => ({ keepBandTake }))

// Mock all organism engines using classes so `new` works
const noop = () => {}

vi.mock('../../../organism/analysis/AudioAnalysisEngine', () => ({
  AudioAnalysisEngine: class {
    subscribe = vi.fn().mockReturnValue(noop)
    start = vi.fn().mockResolvedValue(undefined)
    stop = vi.fn()
    getLastFrame = vi.fn().mockReturnValue(null)
    onReopened = vi.fn().mockReturnValue(noop)
  },
}))

const engines = vi.hoisted(() => ({ machine: null as any, band: null as any, physics: null as any }))

vi.mock('../../../organism/physics/PhysicsEngine', () => ({
  PhysicsEngine: class {
    constructor() { engines.physics = this }
    subscribe = vi.fn().mockReturnValue(noop)
    processFrame = vi.fn()
    getLastState = vi.fn().mockReturnValue(null)
    reset = vi.fn()
    lockMode = vi.fn()
    unlockMode = vi.fn()
  },
}))

vi.mock('../../../organism/state/StateMachine', () => ({
  StateMachine: class {
    constructor() { engines.machine = this }
    getStateFloor = vi.fn().mockReturnValue('BREATHING')
    subscribe = vi.fn().mockReturnValue(noop)
    onTransition = vi.fn().mockReturnValue(noop)
    processFrame = vi.fn()
    setStateFloor = vi.fn()
    forceState = vi.fn()
    getCurrentState = vi.fn().mockReturnValue({
      current: 'DORMANT', previous: null,
      framesInState: 0, msInState: 0, barsInState: 0,
      awakeningProgress: 0, breathingWarmth: 0, flowDepth: 0,
      syllabicDensity: 0, cadenceLockBars: 0, cadenceLockAchieved: false,
      silenceDurationMs: 0, lastTransitionPhysics: null,
      timestamp: 0, frameIndex: 0,
    })
  },
}))

vi.mock('../../../organism/generators/GeneratorOrchestrator', () => ({
  GeneratorOrchestrator: class {
    wire = vi.fn()
    start = vi.fn().mockResolvedValue(undefined)
    stop = vi.fn()
    reset = vi.fn()
    dispose = vi.fn()
    setBpm = vi.fn()
    getBpm = vi.fn().mockReturnValue(120)
    getOutput = vi.fn().mockReturnValue(null)
    forceSubGenre = vi.fn()
    regenerateAll = vi.fn()
    setArrangementEnabled = vi.fn()
    setBeatModeEnabled = vi.fn()
    isBeatModeEnabled = vi.fn().mockReturnValue(false)
    setVoiceReactive = vi.fn()
    isArrangementEnabled = vi.fn().mockReturnValue(true)
    getMusicalState = vi.fn().mockReturnValue(null)
    onChordChange = vi.fn().mockReturnValue(noop)
    getCurrentChord = vi.fn().mockReturnValue(null)
    // Methods used by quickStart / real-beat flow
    primeFrame = vi.fn()
    swapSubGenre = vi.fn()
    setStylePinned = vi.fn()
    clearPerformerState = vi.fn()
    // Drum/groove/voice controls invoked by control handlers in OrganismProvider
    lockDrumPattern = vi.fn()
    unlockDrumPattern = vi.fn()
    setGrooveLocked = vi.fn()
    setHatDensityMultiplier = vi.fn()
    setKickVelocityMultiplier = vi.fn()
    setBassVolumeMultiplier = vi.fn()
    setMelodyVolumeMultiplier = vi.fn()
    setTextureEnabled = vi.fn()
    setMelodicLoopPlayer = vi.fn()
    setAceStemLayer = vi.fn()
    getBeatName = vi.fn().mockReturnValue('Nas')
    // Any other engine call is a no-op.
    constructor() {
      engines.band = this
      return new Proxy(this, {
        get: (t, k) => {
          if (!(k in t) && typeof k === 'string' && k !== 'then') (t as any)[k] = vi.fn()
          return (t as any)[k]
        },
      })
    }
  },
}))

vi.mock('../../../organism/reactive/ReactiveBehaviorEngine', () => ({
  ReactiveBehaviorEngine: class {
    wire = vi.fn()
    processFrame = vi.fn()
    setEnabled = vi.fn()
  },
}))

vi.mock('../../../organism/mix/MixEngine', () => ({
  MixEngine: class {
    getMutedRoles() { return [] }
    wire = vi.fn()
    startMetering = vi.fn()
    onMeter = vi.fn().mockReturnValue(noop)
    dispose = vi.fn()
    master = { input: {} }
    setBandSilenced = vi.fn()
    getMasterMeter = () => ({ peakDb: -6, rmsDb: -18 })
  },
}))

vi.mock('../../../organism/session/CaptureEngine', () => ({
  CaptureEngine: class {
    setUserId = vi.fn()
    startSession = vi.fn()
    recordFrame = vi.fn()
    recordTransition = vi.fn()
    exportMidi = vi.fn().mockReturnValue(null)
    endRun = vi.fn()
    onCapture = vi.fn().mockReturnValue(noop)
    capture = vi.fn().mockResolvedValue({
      sessionId: 'test', userId: 'user1',
      createdAt: Date.now(), durationMs: 5000,
      dominantMode: 'glow', modeDistribution: {},
      avgPulse: 90, pulseRange: [80, 100],
      avgBounce: 0.5, avgSwing: 0.5,
      avgPresence: 0.4, avgDensity: 0.5,
      timeInFlowMs: 2000, flowPercentage: 0.4,
      longestFlowStreak: 1000, transitionCount: 3,
      cadenceLockEvents: 1, avgSyllabicDensity: 1.5,
      pitchCenter: 200, energyProfile: 'warm',
      physicsTimeline: [], stateTimeline: [],
      transitions: [], generatorEvents: [],
    })
    downloadMidi = vi.fn()
    reset = vi.fn()
  },
}))

function wrapper({ children }: { children: React.ReactNode }) {
  return <OrganismProvider userId="test-user">{children}</OrganismProvider>
}

describe('OrganismProvider', () => {
  it('renders children without crashing', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current).toBeDefined()
  })

  it('useOrganism() outside provider → throws error', () => {
    expect(() => {
      renderHook(() => useOrganism())
    }).toThrow('useOrganism must be used inside OrganismProvider')
  })

  it('isRunning starts as false', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.isRunning).toBe(false)
  })

  it('error starts as null', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.error).toBeNull()
  })

  it('isCapturing starts as false', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.isCapturing).toBe(false)
  })

  it('texture starts enabled by default', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.textureEnabled).toBe(true)
  })

  it('starts with Auto texture voice and no full-song feature owner', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.instrumentAssignments.texture).toBeNull()
    expect(result.current.featuredPerformance).toBe('none')
  })

  it('lastSessionDNA starts as null', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })
    expect(result.current.lastSessionDNA).toBeNull()
  })

  it('enabling React to Voice from Auto selects Mic and opens the monitor', () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })

    expect(result.current.inputSource).toBe('autoGenerate')
    expect(result.current.micMonitoringEnabled).toBe(false)

    act(() => {
      result.current.setReactToVoiceEnabled(true)
    })

    expect(result.current.reactToVoiceEnabled).toBe(true)
    expect(result.current.inputSource).toBe('mic')
    expect(result.current.micMonitoringEnabled).toBe(true)
    expect(result.current.error).toBeNull()
  })

  it('startRealBeat exposes the three Real Beat presets', async () => {
    const { result } = renderHook(() => useOrganism(), { wrapper })

    expect(result.current.startRealBeat).toBeDefined()
    expect(result.current.quickStartPresets.map(p => p.id)).toContain('real-beat-trap-140')
    expect(result.current.quickStartPresets.map(p => p.id)).toContain('real-beat-boombap-90')
    expect(result.current.quickStartPresets.map(p => p.id)).toContain('real-beat-drill-144')
  })

  it('does not touch the beat when Record is pressed, only keeps it from fading', async () => {
    vi.stubGlobal('MediaRecorder', class {
      static isTypeSupported = () => true
      state = 'inactive'; mimeType = 'audio/webm'; onstop?: () => void
      start() { this.state = 'recording' }
      stop() { this.state = 'inactive'; this.onstop?.() }
    })
    vi.spyOn(Tone, 'getContext').mockReturnValue({ rawContext: { createMediaStreamDestination: () => ({ stream: {} }) }, currentTime: 0 } as any)
    vi.spyOn(Tone, 'getTransport').mockReturnValue({ getTicksAtTime: () => 0, PPQ: 192, state: 'started' } as any)
    const mic = { getAudioTracks: () => [], getTracks: () => [] } as unknown as MediaStream
    const { result } = renderHook(() => useOrganism(), { wrapper })
    engines.machine.getCurrentState.mockReturnValue({ current: 'FLOW' })
    engines.physics.getLastState.mockReturnValue({ presence: 0.5 })
    await act(async () => { await result.current.start({ bpm: 140 }) })
    const { machine, band } = engines
    const changes = [machine.forceState, band.setArrangementEnabled, band.setGrooveLocked, band.setTextureEnabled, band.regenerateAll]
    changes.forEach((change) => change.mockClear())
    machine.setStateFloor.mockClear()

    await act(async () => { await result.current.startRecording(mic) })
    expect(result.current.isRecording).toBe(true)
    expect(machine.setStateFloor).toHaveBeenLastCalledWith('FLOW')
    await act(async () => { await result.current.stopRecording() })
    expect(machine.setStateFloor).toHaveBeenLastCalledWith('BREATHING') // as it was

    changes.forEach((change) => expect(change).not.toHaveBeenCalled())
    keepBandTake.mockClear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("drops the last take, and one still recording, when the account changes", async () => {
    class FakeRecorder {
      static isTypeSupported = () => true
      state = 'inactive'; mimeType = 'audio/webm'
      onstop?: () => void; ondataavailable?: (e: { data: Blob }) => void
      start() { this.state = 'recording' }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['voice']) }); this.onstop?.() }
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder)
    const clock = { rawContext: { createMediaStreamDestination: () => ({ stream: {} }) }, currentTime: 0 }
    vi.spyOn(Tone, 'getContext').mockReturnValue(clock as any)
    vi.spyOn(Tone, 'getTransport').mockReturnValue({ getTicksAtTime: () => 0, PPQ: 192, state: 'stopped' } as any)
    const mic = { getAudioTracks: () => [], getTracks: () => [] } as unknown as MediaStream
    let ctx!: ReturnType<typeof useOrganism>
    const Probe = () => { ctx = useOrganism(); return null }
    const tree = (id: string) => <OrganismProvider userId={id}><Probe /></OrganismProvider>
    const { rerender } = render(tree('user-a'))

    await act(async () => { await ctx.startRecording(mic) })
    await act(async () => { await ctx.stopRecording() })
    expect(keepBandTake).toHaveBeenCalledTimes(1) // with no MAKE page open to catch it
    expect(keepBandTake).toHaveBeenCalledWith(expect.objectContaining({ vocalBlob: expect.any(Blob), band: expect.objectContaining({ mutedParts: [] }) }), expect.objectContaining({ turn: expect.any(Number) }))

    await act(async () => { rerender(tree('user-b')) })

    await act(async () => { await ctx.startRecording(mic) })
    expect(ctx.isRecording).toBe(true)
    await act(async () => { rerender(tree('guest-user')) })
    expect(ctx.isRecording).toBe(false)
    expect(keepBandTake).toHaveBeenCalledTimes(1)
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })
})
