import { describe, it, expect, vi, beforeEach } from 'vitest'

let constantSources = 0
let oscillators = 0
let convolvers = 0

vi.mock('tone', async () => {
  const makeParam = (initial = 0) => {
    const p: any = {
      value: initial,
      rampTo: vi.fn((val: number) => { p.value = val }),
      setValueAtTime: vi.fn((val: number) => { p.value = val }),
      exponentialRampTo: vi.fn((val: number) => { p.value = val }),
      cancelScheduledValues: vi.fn(),
      connect: vi.fn(),
      disconnect: vi.fn(),
    }
    return p
  }
  const makeNode = (extra: Record<string, unknown> = {}) => ({
    connect: vi.fn().mockReturnThis(),
    disconnect: vi.fn().mockReturnThis(),
    toDestination: vi.fn().mockReturnThis(),
    dispose: vi.fn(),
    start: vi.fn().mockReturnThis(),
    stop: vi.fn().mockReturnThis(),
    triggerAttackRelease: vi.fn(),
    releaseAll: vi.fn(),
    volume: makeParam(0),
    ...extra,
  })

  return {
    now: () => 0,
    dbToGain: (db: number) => Math.pow(10, db / 20),
    Frequency: (val: any) => ({
      toMidi: () => (typeof val === 'number' ? val : 60),
      toNote: () => 'C4',
      toFrequency: () => 261.63,
    }),
    Time: () => ({ toSeconds: () => 0.5 }),
    getTransport: () => ({
      bpm: makeParam(120),
      state: 'stopped',
      position: '0:0:0',
      scheduleRepeat: vi.fn(() => 1),
      scheduleOnce: vi.fn(() => 2),
      clear: vi.fn(),
    }),
    Gain: vi.fn(function (this: any, g = 1) {
      return makeNode({ gain: makeParam(g) })
    }),
    Filter: vi.fn(function (this: any, opts: any = {}) {
      return makeNode({
        frequency: makeParam(typeof opts === 'number' ? opts : (opts?.frequency ?? 1000)),
        gain: makeParam(opts?.gain ?? 0),
        Q: makeParam(opts?.Q ?? 1),
      })
    }),
    BiquadFilter: vi.fn(function (this: any, opts: any = {}) {
      return makeNode({
        frequency: makeParam(opts?.frequency ?? 1000),
        gain: makeParam(opts?.gain ?? 0),
        Q: makeParam(opts?.Q ?? 1),
      })
    }),
    Compressor: vi.fn(function () {
      return makeNode({
        threshold: makeParam(-18),
        ratio: makeParam(2),
        attack: makeParam(0.01),
        release: makeParam(0.1),
      })
    }),
    Panner: vi.fn(function (this: any, p = 0) {
      return makeNode({ pan: makeParam(p) })
    }),
    Analyser: vi.fn(function () {
      return makeNode({ getValue: () => new Float32Array(128) })
    }),
    Distortion: vi.fn(function (this: any, opts: any = {}) {
      return makeNode({
        distortion: opts?.distortion ?? 0,
        wet: makeParam(opts?.wet ?? 1),
      })
    }),
    Limiter: vi.fn(function () {
      return makeNode()
    }),
    WaveShaper: vi.fn(function () {
      return makeNode({ oversample: 'none' })
    }),
    Chorus: vi.fn(function () {
      return makeNode({ wet: makeParam(0.25) })
    }),
    Split: vi.fn(function () {
      return makeNode()
    }),
    Merge: vi.fn(function () {
      return makeNode()
    }),
    Delay: vi.fn(function () {
      return makeNode({ delayTime: makeParam(0.018) })
    }),
    FeedbackDelay: vi.fn(function () {
      return makeNode({ wet: makeParam(1) })
    }),
    Reverb: vi.fn(function () {
      convolvers++
      return makeNode({ wet: makeParam(1) })
    }),
    Vibrato: vi.fn(function () {
      return makeNode({ depth: makeParam(0) })
    }),
    StereoWidener: vi.fn(function () {
      return makeNode()
    }),
    PolySynth: vi.fn(function () {
      return makeNode()
    }),
    FMSynth: vi.fn(function () {
      return makeNode()
    }),
    MonoSynth: vi.fn(function () {
      oscillators++
      return makeNode({ frequency: makeParam(100), portamento: 0 })
    }),
    MembraneSynth: vi.fn(function () {
      oscillators++
      return makeNode({ envelope: { decay: 0.1 } })
    }),
    NoiseSynth: vi.fn(function () {
      return makeNode({ envelope: { decay: 0.1 } })
    }),
    Noise: vi.fn(function () {
      return makeNode()
    }),
    LFO: vi.fn(function () {
      oscillators++
      return makeNode({ frequency: makeParam(1) })
    }),
    Signal: vi.fn(function () {
      constantSources++
      return makeParam(0)
    }),
    Sampler: vi.fn(function () {
      return makeNode({ loaded: true })
    }),
    Part: vi.fn(function () {
      return makeNode({ loop: false, loopEnd: '4m' })
    }),
  }
})

import { MixEngine } from '../MixEngine'
import { ChordGenerator } from '../../generators/ChordGenerator'
import { MelodyGenerator } from '../../generators/MelodyGenerator'

describe('Organism Live engine controls (Task 2)', () => {
  beforeEach(() => {
    constantSources = 0
    oscillators = 0
    convolvers = 0
  })

  it('combines user mute and solo cleanly: muted A stays silent during & after soloing B, and un-muting restores A', () => {
    const mix = new MixEngine()

    mix.setChannelMuted('drum', true)
    expect(mix.getMutedRoles()).toEqual(['drum'])
    expect(mix.drumChannel.output.gain.value).toBe(0)

    // Solo bass: drum stays silent, bass is audible, chord is solo-muted
    mix.soloChannel('bass')
    expect(mix.drumChannel.output.gain.value).toBe(0)
    expect(mix.bassChannel.output.gain.value).toBe(1)
    expect(mix.chordChannel.output.gain.value).toBe(0)

    // Un-solo: chord returns, drum STAYS silent because userMuted is still true
    mix.soloChannel(null)
    expect(mix.chordChannel.output.gain.value).toBe(1)
    expect(mix.drumChannel.output.gain.value).toBe(0)

    // Un-mute drum: drum becomes audible again
    mix.setChannelMuted('drum', false)
    expect(mix.getMutedRoles()).toEqual([])
    expect(mix.drumChannel.output.gain.value).toBe(1)
  })

  it('maps setMasterFilter(0..1) exponentially from 250 Hz to ~19.7 kHz and clamps out-of-range inputs', () => {
    const mix = new MixEngine()

    mix.setMasterFilter(0)
    expect(mix.master.getFilterCutoffHz()).toBeCloseTo(250, 1)

    mix.setMasterFilter(1)
    expect(mix.master.getFilterCutoffHz()).toBeGreaterThan(19600)
    expect(mix.master.getFilterCutoffHz()).toBeLessThan(19800)

    mix.setMasterFilter(-5)
    expect(mix.master.getFilterCutoffHz()).toBeCloseTo(250, 1)

    mix.setMasterFilter(99)
    expect(mix.master.getFilterCutoffHz()).toBeGreaterThan(19600)
  })

  it('maps reverb & delay send setters around their tuned defaults (0.3 -> unity, 0 -> 0) and creates zero new audio nodes', () => {
    const mix = new MixEngine()
    const chord = new ChordGenerator()
    const melody = new MelodyGenerator()

    const beforeConst = constantSources
    const beforeOsc = oscillators
    const beforeConv = convolvers

    chord.setReverbSendAmount(0.3)
    melody.setReverbSendAmount(0.3)
    melody.setDelaySendAmount(0.2)
    expect((chord as any).reverbSend.gain.value).toBeCloseTo(0.24, 4)
    expect((melody as any).reverbSend.gain.value).toBeCloseTo(0.08, 4)
    expect((melody as any).delaySend.gain.value).toBeCloseTo(0.10, 4)

    chord.setReverbSendAmount(0)
    melody.setReverbSendAmount(0)
    melody.setDelaySendAmount(0)
    expect((chord as any).reverbSend.gain.value).toBe(0)
    expect((melody as any).reverbSend.gain.value).toBe(0)
    expect((melody as any).delaySend.gain.value).toBe(0)

    mix.setMasterDrive(0.5)
    mix.setMasterFilter(0.75)

    // Strictly zero new always-running Signal/Oscillator/Convolver nodes constructed by setters
    expect(constantSources).toBe(beforeConst)
    expect(oscillators).toBe(beforeOsc)
    expect(convolvers).toBe(beforeConv)
  })
})
