import * as Tone from 'tone'
import type { OrganismKitSample } from './OrganismKitCache'
import { detectFundamentalHz, hzToMidi } from './pitchDetect'
import { midiToNote } from '../generators/freeplay/utils'
import { CYMATICS_808_FALLBACK } from './OrganismKitCache'
export { findBass808Sample } from './OrganismKitCache'

export type Real808BassSample = OrganismKitSample
export type Real808BassLoadState = 'idle' | 'loading' | 'loaded' | 'error'

/** What a note does with its pitch besides sounding. */
export interface Real808Gesture {
  /** Slide the note that is already ringing to this pitch: no new attack. */
  legato?: boolean
  /** How long a slide takes, seconds. */
  glideSec?: number
  /** Bend the held note, `atSec` after it starts, by `semitones`. */
  bend?: { atSec: number; semitones: number }
  /** Re-attacked notes slide in from the last pitch over this many seconds.
   *  Absent = whatever setPortamento() was given. */
  portamentoSec?: number
}

interface RingingNote { source: Tone.ToneBufferSource; choke: Tone.Gain; midi: number; startsAt: number; endsAt: number }

/** Fade when a new hit cuts the ringing one: short enough to be a cut, long
 *  enough not to click. */
const CHOKE_SEC = 0.02
export const RELEASE_SEC = 0.9

/**
 * Real 808 bass: one recorded 808, one note at a time, pitched by playback rate
 * like a producer plays a single 808 sample across the keys. Holding on to the
 * ringing source is what makes slides possible: a slide is a ramp of that rate.
 * (Tone.Sampler hides its sources, so it could neither slide nor cut a note.)
 */
export class Real808BassSampler {
  private buffer: Tone.ToneAudioBuffer | null = null
  private level: Tone.Volume | null = null
  private rootMidi = 24
  private ringing: RingingNote | null = null
  private readonly sources = new Map<Tone.ToneBufferSource, Tone.Gain>()
  private portamentoSec = 0
  // Any audio node (Gain or Compressor) — the 808 routes through the bass
  // compressor so its recorded transients are controlled like the synth 808.
  private output: Tone.InputNode
  private state: Real808BassLoadState = 'idle'
  private loadPromise: Promise<void> | null = null
  private rootNote: string
  private tuneSemitones: number
  private readonly volume: number

  constructor(
    output: Tone.ToneAudioNode,
    options: {
      rootNote?: string
      tuneSemitones?: number
      volume?: number
    } = {}
  ) {
    this.output = output
    this.rootNote = options.rootNote ?? 'C1'
    this.tuneSemitones = options.tuneSemitones ?? 0
    this.volume = options.volume ?? -4
  }

  load(sample: Real808BassSample): Promise<void> {
    if (this.loadPromise) return this.loadPromise
    this.state = 'loading'

    // The metadata rootNote is a guess ('C1' fallback) — and a wrong root makes
    // every melodic 808 line consistently sharp/flat against the chords. Load
    // the buffer first, MEASURE the sample's true fundamental, and pitch from
    // the detected root instead. Metadata is kept as the fallback
    // when the detector finds no confident pitch.
    this.loadPromise = new Promise((resolve) => {
      const buffer = new Tone.ToneAudioBuffer(
        sample.url,
        () => {
          const rootNote = sample.rootNote || this.rootNote
          this.rootMidi = Tone.Frequency(rootNote).toMidi()
          try {
            const audio = buffer.get()
            if (audio) {
              const f0 = detectFundamentalHz(audio.getChannelData(0), audio.sampleRate)
              if (f0) {
                const detected = midiToNote(Math.round(hzToMidi(f0)))
                if (detected !== rootNote) {
                  console.info('[Real808BassSampler] tuned 808 root by ear', {
                    metadataRoot: sample.rootNote ?? null, detectedRoot: detected, f0: Math.round(f0 * 10) / 10,
                  })
                }
                // Unrounded: an 808 recorded between two keys is pulled into tune.
                this.rootMidi = hzToMidi(f0)
              }
            }
          } catch { /* detection is an enhancement — metadata root still works */ }

          this.buffer = buffer
          this.level = new Tone.Volume(this.volume)
          this.level.connect(this.output)
          this.state = 'loaded'
          resolve()
        },
        (err) => {
          console.warn('[Real808BassSampler] failed to load 808 sample', { sampleUrl: sample.url, err })
          this.state = 'error'
          this.loadPromise = null
          // A kit can list an 808 it cannot serve; the shipped one still can.
          if (sample.url === CYMATICS_808_FALLBACK.url) resolve()
          else void this.load(CYMATICS_808_FALLBACK).then(resolve)
        },
      )
    })

    return this.loadPromise
  }

  /** Play into another channel from now on. */
  setOutput(output: Tone.InputNode): void {
    if (output === this.output) return
    this.output = output
    this.level?.disconnect()
    this.level?.connect(output)
  }

  getState(): Real808BassLoadState {
    return this.state
  }

  /** The recording and the pitch it was measured at, for an offline render. */
  recording(): { buffer: AudioBuffer; rootMidi: number; gain: number } | null {
    const buffer = this.buffer?.get()
    return buffer ? { buffer, rootMidi: this.rootMidi, gain: Tone.dbToGain(this.volume) } : null
  }

  isLoaded(): boolean {
    return this.state === 'loaded'
  }

  private rate(midi: number): number {
    return Math.pow(2, (midi - this.rootMidi) / 12)
  }

  private slide(source: Tone.ToneBufferSource, from: number, to: number, at: number, sec: number): void {
    source.playbackRate.setValueAtTime(this.rate(from), at)
    source.playbackRate.exponentialRampToValueAtTime(this.rate(to), at + Math.max(0.01, sec))
  }

  triggerAttackRelease(
    note: string | number,
    duration: Tone.Unit.Time,
    time: number,
    velocity: number,
    gesture: Real808Gesture = {},
  ): boolean {
    if (!this.buffer || !this.level || this.state !== 'loaded') return false
    try {
      const midi = typeof note === 'number' ? note : Tone.Frequency(note).toMidi()
      const endsAt = time + Tone.Time(duration).toSeconds()
      const held = this.ringing && this.ringing.startsAt < time ? this.ringing : null
      const stillHeld = held !== null && held.endsAt >= time - 0.03
      const glideSec = gesture.glideSec ?? 0.08

      if (gesture.legato && held && stillHeld) {
        this.slide(held.source, held.midi, midi, time, glideSec)
        held.midi = midi
        held.endsAt = Math.max(held.endsAt, endsAt)
        held.source.stop(held.endsAt)
        this.bend(held, time, gesture)
        return true
      }

      // MONOPHONIC: the new hit cuts whatever is ringing. Two 808 pitches at
      // once is a second bass line, and the cut is part of the sound.
      // Cut on its own gain: a second source.stop() erases a fade already under
      // way, and the old note came back at full level until the cut finished.
      if (held) {
        held.choke.gain.setValueAtTime(1, time)
        held.choke.gain.linearRampToValueAtTime(0, time + CHOKE_SEC)
      }

      const choke = new Tone.Gain(1)
      choke.connect(this.level)
      const source = new Tone.ToneBufferSource({
        url: this.buffer,
        playbackRate: this.rate(midi),
        curve: 'exponential',
        fadeIn: 0.001,
        fadeOut: RELEASE_SEC,
        onended: () => { this.sources.delete(source); choke.dispose() },
      }).connect(choke)
      this.sources.set(source, choke)
      const slideIn = gesture.portamentoSec ?? this.portamentoSec
      if (slideIn > 0 && held && stillHeld && held.midi !== midi) this.slide(source, held.midi, midi, time, slideIn)
      source.start(time, 0, undefined, Math.max(0, Math.min(1, velocity)))
      source.stop(endsAt)
      this.ringing = { source, choke, midi, startsAt: time, endsAt }
      this.bend(this.ringing, time, gesture)
      return true
    } catch (err) {
      console.warn('[Real808BassSampler] trigger failed', { note, err })
      return false
    }
  }

  private bend(note: RingingNote, time: number, gesture: Real808Gesture): void {
    if (!gesture.bend || gesture.bend.semitones === 0) return
    const target = note.midi + gesture.bend.semitones
    this.slide(note.source, note.midi, target, time + gesture.bend.atSec, gesture.glideSec ?? 0.08)
    note.midi = target
  }

  getPortamento(): number {
    return this.portamentoSec
  }

  /** Slide time for re-attacked notes that follow a note still being held. */
  setPortamento(portamento: number): void {
    this.portamentoSec = Math.max(0, portamento)
  }

  dispose(): void {
    for (const [source, choke] of this.sources) {
      try { source.dispose() } catch { /* already ended */ }
      choke.dispose()
    }
    this.sources.clear()
    this.ringing = null
    this.level?.dispose()
    this.level = null
    this.buffer = null
    this.state = 'idle'
    this.loadPromise = null
  }
}
