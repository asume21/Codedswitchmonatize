// Section 04 — Texture Generator → Synth Pads / Keys
//
// Originally a pure noise/air texture bed. It is now a SYNTH PADS / KEYS player:
// it comps the Conductor's current chord voicing with a real recorded Cymatics
// keys sample (pitch-shifted by Tone.Sampler), layered over the original — now
// subliminal — noise air-bed. The loop-pack JSON key stays `texture` for
// backward compatibility; only the audible voice and UI label changed. Loop
// mode and the section riser are unchanged.

import * as Tone from 'tone'
import { VoiceGate } from './VoiceGate'
import type { LoopClip } from '@shared/loopPack'
import { GeneratorBase }      from './GeneratorBase'
import { GeneratorName }      from './types'
import { shiftChord }         from './shiftChord'
import { TEXTURE_BY_MODE }    from './patterns/TexturePatternLibrary'
import type { PhysicsState }  from '../physics/types'
import type { OrganismState } from '../state/types'
import { OState }             from '../state/types'
import { createMultisampleSampler, createSoundfontSampler, type LoadableSampler } from '../instruments/SamplerUtils'
import { getConductor }       from '../conductor/Conductor'
import { getRealInstrumentNotes, realInstrumentsReady } from '../instruments/realInstruments'
import { INSTRUMENT_PERFORMERS_BY_ID, type InstrumentPerformerId } from '../performers'
import { emitNote } from '../performance/performanceStream'
import { hashString, mulberry32 } from './freeplay/utils'

type TextureVoiceSpec = {
  key: string
  kind: 'real' | 'soundfont'
  instrumentId: string
  attack: number
  release: number
  volume: number
}

// The bed voice must SUSTAIN. An el-piano (tried for heat/gravel/smoke) decays
// to silence within seconds of its once-per-bar attack, so the soloed texture
// stem measured -55 dB RMS (2026-07-15 bench) no matter how the gain math was
// lifted — the two earlier "raise the pad bed" fixes failed because the voice,
// not the level, was the bug. Rhodes color belongs to the ChordGenerator's
// animator; the pad's one job is to hold the space, so every mode gets a
// sustaining string bed (the mode filter + reverb still differentiate them).
// MEASURED (2026-07-16 in-page meter): the raw VSCO2 string sampler at
// velocity 0.56 / volume -4 sustains at only -38..-45 dB — Versilian samples
// are recorded at natural orchestral dynamics, unnormalized. +12 here is
// makeup gain toward a ~-30 dB soloed bed, not a taste choice. If you swap
// the instrument, re-measure with the fire-beats bench before trusting it.
const TEXTURE_VOICE_BY_MODE: Record<string, TextureVoiceSpec> = {
  heat:   { key: 'strings', kind: 'real',      instrumentId: 'VSCO2_StringSection', attack: 0.14, release: 3.0, volume: 12 },
  gravel: { key: 'strings', kind: 'real',      instrumentId: 'VSCO2_StringSection', attack: 0.14, release: 3.0, volume: 12 },
  smoke:  { key: 'strings', kind: 'real',      instrumentId: 'VSCO2_StringSection', attack: 0.16, release: 3.2, volume: 12 },
  glow:   { key: 'strings', kind: 'real',      instrumentId: 'VSCO2_StringSection', attack: 0.18, release: 3.6, volume: 12 },
  ice:    { key: 'strings', kind: 'real',      instrumentId: 'VSCO2_StringSection', attack: 0.22, release: 4.0, volume: 12 },
}

// WHO HOLDS THE PAD. Strings alone meant every beat in the app shared one bed.
// Each start casts one voice; all of these sustain (see the note above), and the
// volumes are measured (2026-12-23, same F minor voicing, velocity 0.56) to sit
// where the string bed sits. Re-measure before adding or retrimming one.
const PAD_CAST: ReadonlyArray<{ performer: InstrumentPerformerId; voice: Partial<TextureVoiceSpec> | null }> = [
  { performer: 'strings', voice: null }, // the mode's own string spec, unchanged
  { performer: 'choir', voice: { key: 'choir', kind: 'soundfont', instrumentId: 'choir_aahs', volume: 13 } },
  { performer: 'organ', voice: { key: 'organ', kind: 'real', instrumentId: 'SK_Organ01', volume: 10 } },
  { performer: 'french-horn', voice: { key: 'horn', kind: 'real', instrumentId: 'SSO_Horn', volume: -8 } },
]

/** Pick this beat's pad: never the instrument already playing the chords, and
 *  not the previous beat's pad. `roll` is 0..1. */
export function castPad(roll: number, chordId: string | null, previousId: string | null): InstrumentPerformerId {
  const free = PAD_CAST.map((c) => c.performer).filter((id) => id !== chordId && id !== previousId)
  return free[Math.min(free.length - 1, Math.floor(roll * free.length))]
}

const TEXTURE_VOICE_FALLBACK: Record<string, TextureVoiceSpec> = {
  rhodes:  { key: 'rhodes',  kind: 'soundfont', instrumentId: 'electric_piano_1',  attack: 0.01, release: 2.8, volume: -6 },
  strings: { key: 'strings', kind: 'soundfont', instrumentId: 'string_ensemble_1', attack: 0.18, release: 3.6, volume: -4 },
}

/** Build a warm pad bed without the old unconditional octave lift/doubling. */
export function buildTextureBedVoicing(
  inner: number[],
  options: { leadPocketed: boolean; featured: boolean },
): number[] {
  if (inner.length === 0) return []
  const floor = options.leadPocketed ? 43 : 48
  const ceiling = options.leadPocketed ? 64 : 72
  const normalized = [...new Set(inner.map((value) => {
    let midi = Math.round(value)
    while (midi > ceiling) midi -= 12
    while (midi < floor) midi += 12
    return midi
  }))].sort((a, b) => a - b)
  const maxVoices = options.featured ? 4 : options.leadPocketed ? 2 : 3
  if (normalized.length <= maxVoices) return normalized
  const indexes = Array.from(
    { length: maxVoices },
    (_, index) => Math.round(index * (normalized.length - 1) / (maxVoices - 1)),
  )
  return [...new Set(indexes.map((index) => normalized[index]))]
}

export class TextureGenerator extends GeneratorBase {
  readonly output: Tone.Gain

  private noiseSource: Tone.Noise
  private highpass:    Tone.Filter      // keeps pink noise out of sub/bass range
  private filter:      Tone.Filter
  private reverb:      Tone.Reverb
  private gain:        Tone.Gain

  // ── Riser sub-chain ────────────────────────────────────────────────
  // Separate noise + bandpass + gain so we can fire upward sweeps at section
  // boundaries without disturbing the steady-state texture bed. Output joins
  // `this.output` so it inherits the same channel-strip routing.
  private riserNoise:  Tone.Noise
  private riserFilter: Tone.Filter
  private riserGain:   Tone.Gain
  // Unplugged whenever their gain sits at 0.
  private riserGate:   VoiceGate
  private bedGate:     VoiceGate
  private riserStarted: boolean = false

  // Thinning state (responds to DensityComputer.thinningRequested)
  private thinningActive: boolean = false
  private noiseStarted:   boolean = false
  private enabled:        boolean = false  // controlled by orchestrator textureEnabled toggle

  // ── Synth Pads / Keys voice ────────────────────────────────────────
  // A real recorded Cymatics keys sample comps the Conductor's chord voicing.
  // This is the audible voice of the generator now; the noise bed above is kept
  // as subliminal air. Loop mode bypasses this (the _loopMode guard).
  private padSampler: LoadableSampler
  private padReverb:  Tone.Reverb
  private padGain:    Tone.Gain
  // Stereo widener — the reference study's "pad wide, hook center" rule. The
  // bed spreads across the field so the center stays clear for the chord
  // animator + lead. Mid-side matrix: cheap DSP, safe to add to the pad chain.
  private padWidener: Tone.StereoWidener
  private padEventId: number | null = null
  private textureVolumeMultiplier: number = 1.0
  private padVolumeMultiplier: number = 1.0
  private lastPadGain: number = 0
  private activeVoiceKey: string | null = null
  private currentModeKey: string = 'glow'
  private explicitPerformerId: InstrumentPerformerId | null = null
  private padPerformerId: InstrumentPerformerId = 'strings'
  private previousPadId: InstrumentPerformerId | null = null
  private padRoll: number = 0
  private castSalt: number | null = null
  private chordPerformerId: string | null = null
  private leadPocketed: boolean = false
  private featuredTexture: boolean = false

  // Section-aware bed character (set by onSectionChange). The pad is the BED,
  // not the animator — so section-awareness shapes how it SITS (velocity, hold
  // length), never a rhythmic gesture. intro/breakdown: the pad leads (fuller,
  // longer washes); verse: tucked under the chord animator; build: swelling.
  private sectionPadVelocity: number = 0.52
  private sectionPadHoldBars: number = 1
  private padLoopBar: number = 0

  // Ramp dedup — skip scheduling redundant ramps when values haven't changed
  private lastOutputGain:    number = 0
  private lastFilterFreq:    number = 600
  private lastReverbWet:     number = 0.25

  constructor() {
    super(GeneratorName.Texture)

    this.noiseSource = new Tone.Noise('pink')
    this.highpass    = new Tone.Filter({ type: 'highpass', frequency: 400, rolloff: -24 })  // hard cut below 400Hz — no hum
    this.filter      = new Tone.Filter(600, 'lowpass')    // start moderate, opens as organism warms up
    this.reverb      = new Tone.Reverb({ decay: 0.7, wet: 0.25 })  // short tail, low wet to prevent wash buildup (CPU: 1.0 -> 0.7, see padReverb)
    this.gain        = new Tone.Gain(0)

    this.output = new Tone.Gain(1)

    // Signal chain: noise → highpass → lowpass → gain → output
    //
    // THE BED REVERB IS BYPASSED (2026-08-04). Texture was the only generator
    // carrying TWO ConvolverNodes, and convolution runs on the audio RENDER
    // thread where lookAhead cannot help. Bisected live with the stall monitor:
    //
    //   stopped (idle) ............   0%   of 500ms checks stalled
    //   solo drums ................   3%
    //   solo chords (texture off) .   3%
    //   chords + TEXTURE .......... 100%   (143-202ms behind, every check)
    //
    // Texture alone took the render thread from clean to permanently behind. The
    // pad's reverb is doing real musical work (it IS the warm distant bed), but
    // convolving a band-limited pink-noise wash buys almost nothing — a noise bed
    // is already a wash. So the pad keeps its reverb and the bed loses one
    // ConvolverNode. The node is still constructed (processFrame ramps its wet,
    // dispose() releases it) but is disconnected from the graph, and a Convolver
    // with no input costs nothing.
    this.noiseSource.connect(this.highpass)
    this.highpass.connect(this.filter)
    this.filter.connect(this.gain)
    this.bedGate = new VoiceGate(this.gain, this.output)

    // Riser sub-chain: white noise → resonant bandpass → gain → output.
    // Starts silent; triggerRiser() opens the gain and sweeps the filter freq.
    this.riserNoise  = new Tone.Noise('white')
    this.riserFilter = new Tone.Filter({ type: 'bandpass', frequency: 200, Q: 3.5 })
    this.riserGain   = new Tone.Gain(0)
    this.riserNoise.connect(this.riserFilter)
    this.riserFilter.connect(this.riserGain)
    this.riserGate = new VoiceGate(this.riserGain, this.output)

    // Synth-pad/keys chain: sampler → lush reverb → padGain → output. Unlike the
    // old stretched one-shot, this uses the same sample-backed sources as the
    // other generators: real multisamples when the catalog is ready, otherwise
    // the self-hosted soundfonts.
    // Convolution reverb cost scales with IR length. 2.0s keeps the pad bed
    // lush and distant while cutting ~40% of the audio-thread cost vs the
    // previous 3.2s tail — the heaviest always-on node in the generator stack.
    // CPU (2026-08-04): decay 2.0 -> 1.1. Tone.Reverb is a ConvolverNode and
    // convolution cost scales with impulse-response length, so this is the single
    // most expensive node in the Organism's graph. Measured live on the user's
    // machine: 43 real audio-clock stalls in 248 checks (17% of half-second
    // windows), avg 145ms behind — real-time OUTPUT UNDERRUNS on the render
    // thread, which no amount of Tone lookAhead can absorb. A 1.1s tail still
    // reads as a wash under the pad; 2.0s was paying double for tail nobody
    // hears under a busy mix.
    this.padReverb  = new Tone.Reverb({ decay: 1.1, wet: 0.4 })
    this.padGain    = new Tone.Gain(0)
    this.padWidener = new Tone.StereoWidener(0.65)
    this.padSampler = this.createPadSamplerForMode(this.currentModeKey)
    this.padSampler.connect(this.padReverb)
    this.padReverb.connect(this.padGain)
    this.padGain.connect(this.padWidener)
    this.padWidener.connect(this.output)

    // Do NOT start noise here — defer until organism leaves Dormant
    // this.noiseSource.start()
  }

  // ── Synth-pad chord loop ───────────────────────────────────────────
  // Comps the Conductor's current voicing every bar with a long, soft pad
  // swell. Reads the live voicing at callback time so it always agrees with the
  // band's harmony. Scheduled on the Transport so it stays grid-locked.
  private startPadLoop(): void {
    if (this.padEventId !== null) return
    this.padLoopBar = 0
    this.padEventId = Tone.getTransport().scheduleRepeat((time) => {
      if (this._loopMode || !this.enabled) return
      if (this.padSampler.isLoaded !== true) return
      if (this.isPastEnd(time)) return // the last chord is held, not struck again
      const bar = this.padLoopBar++
      // Multi-bar holds: on a 2-bar wash, re-attack only on even bars and let
      // the sustained voicing ring through the odd bar (no releaseAll then).
      // Only as long as the recording lasts: past its end the bed drops out.
      const barSec = (() => { try { return Tone.Time('1m').toSeconds() } catch { return 2 } })()
      const wanted = Math.max(1, this.sectionPadHoldBars)
      const hold = wanted * barSec > (this.padSampler.ringSec ?? Infinity) ? 1 : wanted
      if (bar % hold !== 0) return
      this.strikePad(time, hold)
    }, '1m', '0:0:0')
  }

  /**
   * Section-aware bed character. The pad is the BED under the chord animator,
   * so this shapes how it SITS — velocity and wash length — not rhythm.
   *   intro / breakdown → the pad leads: fuller, 2-bar washes
   *   verse            → tucked under the animator: softer, 1-bar
   *   build            → swelling forward
   *   drop / hook      → present but not competing with the busy animator
   * Called from the orchestrator's section-change stagger (after chord).
   */
  onSectionChange(sectionName: string): void {
    const n = sectionName.toLowerCase()
    if (n.includes('intro') || n.includes('break')) {
      this.sectionPadVelocity = 0.72
      this.sectionPadHoldBars = 2
    } else if (n.includes('build')) {
      this.sectionPadVelocity = 0.68
      this.sectionPadHoldBars = 1
    } else if (n.includes('drop') || n.includes('hook') || n.includes('chorus')) {
      this.sectionPadVelocity = 0.62
      this.sectionPadHoldBars = 1
    } else {
      // verse / default — present but under the lead
      this.sectionPadVelocity = 0.56
      this.sectionPadHoldBars = 1
    }
  }

  /** The last hit of the beat: the pad holds the home chord with the band. */
  playLastHit(time: number, bars: number): void {
    if (this._loopMode || !this.enabled || this.padEventId === null || this.padSampler.isLoaded !== true) return
    this.strikePad(time, bars)
  }

  private strikePad(time: number, hold: number): void {
    const inner = getConductor().currentVoicing().inner
    if (!inner.length) return
    const voiced = buildTextureBedVoicing(inner, {
      leadPocketed: this.leadPocketed,
      featured: this.featuredTexture,
    })
    const pitches = shiftChord([...new Set(voiced)], this.octaves, null)
    const notes = pitches.map((m) => Tone.Frequency(m, 'midi').toNote())
    const holdSec = hold * (240 / (Tone.getTransport().bpm.value || 90))
    emitNote({ role: 'texture', time: Math.max(0, time), dur: holdSec, midi: null, vel: this.sectionPadVelocity, pitches, voice: this.activeVoiceKey?.split(':')[1] })
    try {
      this.padSampler.releaseAll(time)
      this.padSampler.triggerAttackRelease(notes, `${hold}m`, time, this.sectionPadVelocity)
    } catch { /* sampler not ready / retrigger race — skip this bar */ }
  }

  /** DIAGNOSTIC (read-only) — pad-voice state for __orgDebug's gainReport.
   *  Answers "why is the texture channel silent" without a debugger attached:
   *  loaded=false → the sampler fetch never resolved (auth/404 class);
   *  loopActive=false → startPadLoop was never scheduled;
   *  padGain≈0 → the level math zeroed the bed. */
  getPadDebug(): Record<string, unknown> {
    return {
      voice:      this.activeVoiceKey,
      loaded:     this.padSampler.isLoaded === true,
      loopActive: this.padEventId !== null,
      loopMode:   this._loopMode,
      padGain:    Number(this.padGain.gain.value.toFixed(4)),
      bedGain:    Number(this.gain.gain.value.toFixed(4)),
      velocity:   this.sectionPadVelocity,
      holdBars:   this.sectionPadHoldBars,
      source:     this.activeVoiceKey?.startsWith('real:') ? 'real-instrument' : 'soundfont',
      explicit:   this.explicitPerformerId !== null,
      leadPocketed: this.leadPocketed,
      featured:   this.featuredTexture,
    }
  }

  /** The Texture octave slider: whole octaves from the band's own voicing. */
  setOctaves(octaves: number): void { this.octaves = octaves }
  private octaves = 0

  setLeadPocketed(enabled: boolean): void {
    this.leadPocketed = enabled
  }

  setFeaturedTexture(enabled: boolean): void {
    this.featuredTexture = enabled
  }

  private stopPadLoop(): void {
    if (this.padEventId !== null) {
      try { Tone.getTransport().clear(this.padEventId) } catch { /* */ }
      this.padEventId = null
    }
    try { this.padSampler.releaseAll() } catch { /* */ }
    this.lastPadGain = 0
    this.padGain.gain.rampTo(0, 0.4)
  }

  private voiceSpecForMode(modeKey: string): TextureVoiceSpec {
    if (this.explicitPerformerId) {
      const profile = INSTRUMENT_PERFORMERS_BY_ID.get(this.explicitPerformerId)
      if (profile?.roles.includes('texture')) {
        const realNotes = profile.realInstrument
          ? getRealInstrumentNotes({ realInstrument: profile.realInstrument })
          : null
        return {
          key: profile.id,
          kind: realNotes ? 'real' : 'soundfont',
          instrumentId: realNotes ? profile.realInstrument! : profile.samplerPreset,
          attack: profile.envelope.attack,
          release: Math.max(1.2, profile.envelope.release),
          // Texture is a sustained bed/foreground wash, so give naturally quiet
          // real recordings conservative makeup while retaining profile balance.
          volume: realNotes ? profile.volume + 6 : profile.volume,
        }
      }
    }
    const bed = TEXTURE_VOICE_BY_MODE[modeKey] ?? TEXTURE_VOICE_BY_MODE.glow
    const preferred = { ...bed, ...PAD_CAST.find((c) => c.performer === this.padPerformerId)?.voice }
    if (preferred.kind === 'soundfont') return preferred
    if (preferred.kind === 'real') {
      const realNotes = getRealInstrumentNotes({ realInstrument: preferred.instrumentId })
      if (realNotes) return preferred
    }
    return TEXTURE_VOICE_FALLBACK[preferred.key] ?? TEXTURE_VOICE_FALLBACK.strings
  }

  private createPadSamplerForMode(modeKey: string): LoadableSampler {
    const spec = this.voiceSpecForMode(modeKey)
    this.activeVoiceKey = `${spec.kind}:${spec.instrumentId}`
    const envelope = { attack: spec.attack, release: spec.release }

    if (spec.kind === 'real') {
      const realNotes = getRealInstrumentNotes({ realInstrument: spec.instrumentId })
      if (realNotes) return createMultisampleSampler(realNotes, envelope, spec.volume)
    }

    return createSoundfontSampler(spec.instrumentId, envelope, spec.volume)
  }

  private swapPadVoice(modeKey: string): void {
    const nextSpec = this.voiceSpecForMode(modeKey)
    const nextVoiceKey = `${nextSpec.kind}:${nextSpec.instrumentId}`
    if (nextVoiceKey === this.activeVoiceKey) return

    const oldSampler = this.padSampler
    try { oldSampler.releaseAll() } catch { /* */ }
    try { oldSampler.disconnect() } catch { /* */ }

    this.padSampler = this.createPadSamplerForMode(modeKey)
    this.padSampler.connect(this.padReverb)

    try { oldSampler.dispose() } catch { /* */ }
  }

  /** A new beat: cast its pad. The same session salt replays the same choice. */
  getPadId(): InstrumentPerformerId { return this.padPerformerId }

  /** `pad`: the one this beat was first heard with, when it is played again. */
  castForNewBeat(salt: number, pad?: string): void {
    const known = PAD_CAST.find((c) => c.performer === pad)?.performer
    if (known) {
      this.castSalt = salt
      if (known === this.padPerformerId) return
      this.padPerformerId = known
      this.swapPadVoice(this.currentModeKey)
      return
    }
    if (salt === this.castSalt) return
    this.previousPadId = this.castSalt === null ? null : this.padPerformerId
    this.castSalt = salt
    this.padRoll = mulberry32(hashString(`pad:${salt}`))()
    this.recastPad()
  }

  /** Strings under strings is one blur, so the pad steps aside for the chords. */
  setChordPerformer(id: string | null): void {
    if (id === this.chordPerformerId) return
    this.chordPerformerId = id
    if (id === this.padPerformerId) this.recastPad()
  }

  private recastPad(): void {
    this.padPerformerId = castPad(this.padRoll, this.chordPerformerId, this.previousPadId)
    this.swapPadVoice(this.currentModeKey)
  }

  /** Explicit user voice; null restores the existing mode-aware Auto choice. */
  setInstrumentPerformer(instrumentId: InstrumentPerformerId | null): void {
    if (instrumentId) {
      const profile = INSTRUMENT_PERFORMERS_BY_ID.get(instrumentId)
      if (!profile?.roles.includes('texture')) return
    }
    if (this.explicitPerformerId === instrumentId) return
    this.explicitPerformerId = instrumentId
    this.swapPadVoice(this.currentModeKey)
  }

  /**
   * Schedule a filter-sweep riser that peaks at `peakAt` (AudioContext time).
   * Default behavior: start now, ramp up over `durationSec` so the peak lands
   * `durationSec` from now. Used by GeneratorOrchestrator at the start of a
   * `build` section so the noise sweep climaxes exactly when the `drop` enters.
   *
   * The riser tails off quickly after the peak so it doesn't smear the drop's
   * impact hit. Safe to call repeatedly — the riser sub-chain is independent
   * of the steady-state texture bed.
   */
  triggerRiser(durationSec: number, peakAt?: number): void {
    if (!this.enabled) return
    const startAt = Tone.now() + 0.02
    const peak = peakAt ?? startAt + durationSec
    // Start the noise source lazily — it runs forever after but is gated by
    // riserGain, which sits at 0 except during sweeps.
    if (!this.riserStarted) {
      this.riserNoise.start()
      this.riserStarted = true
    }
    // Filter freq: 200Hz → 8kHz exponential sweep into the drop.
    this.riserFilter.frequency.cancelScheduledValues(startAt)
    this.riserFilter.frequency.setValueAtTime(200, startAt)
    this.riserFilter.frequency.exponentialRampToValueAtTime(8000, peak)
    // Gain: silent → -10dB ramp to peak, then quick tail-off so the drop hits clean.
    const peakGain = Math.pow(10, -10 / 20)  // -10 dB
    this.riserGain.gain.cancelScheduledValues(startAt)
    this.riserGain.gain.setValueAtTime(0, startAt)
    this.riserGain.gain.linearRampToValueAtTime(peakGain, peak)
    this.riserGain.gain.linearRampToValueAtTime(0, peak + 0.15)
    this.riserGate.open(peak + 1)
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) {
      this.activityLevel = 0
      this.silenceBed(0.3)
      this.stopPadLoop()
    }
  }

  processFrame(physics: PhysicsState, organism: OrganismState): void {
    if (this._loopMode) return
    // Hard gate — when disabled, skip all processing.
    // Gain was already ramped to 0 in setEnabled(false) — don't re-ramp
    // here, as it cancels the in-progress ramp and creates a discontinuity.
    if (!this.enabled) return

    const modeName = physics.mode.toString()
    if (modeName !== this.currentModeKey) {
      this.currentModeKey = modeName
      this.swapPadVoice(modeName)
    }
    const layer    = TEXTURE_BY_MODE[modeName]
    if (!layer) return

    // Target level based on state + density thinning.
    // Composer's role caps activity; reactive curve adds feel under the ceiling.
    let targetLevel = this.computeTargetLevel(organism) * this.roleCeiling()
    if (this.thinningActive) targetLevel *= 0.4   // organism breathing out

    this.activityLevel += this.smoothingCoeff(130) * (targetLevel - this.activityLevel)

    // Apply gain (texture is always soft — max -12 dB)
    const shaped = this.activityLevel
      * layer.gainLevel
      * this.arrangementMultiplier
      * this.textureVolumeMultiplier
    const db = shaped <= 0
      ? -Infinity
      : 20 * Math.log10(Math.max(0.0001, shaped))
    const linear = db === -Infinity ? 0 : Math.pow(10, db / 20)
    // Threshold of 0.008 (~0.07dB) prevents physics micro-drift from
    // restarting ramps every frame. Previous threshold of 0.001 was too tight.
    if (Math.abs(linear - this.lastOutputGain) > 0.008) {
      this.lastOutputGain = linear
      if (linear > 0) this.bedGate.open(Infinity)
      else this.bedGate.closeAt(Tone.now() + 1)
      this.gain.gain.rampTo(linear, 0.5)
    }

    // Morph filter cutoff toward mode target — only if changed
    if (Math.abs(layer.filterFreq - this.lastFilterFreq) > 1) {
      this.lastFilterFreq = layer.filterFreq
      this.filter.frequency.rampTo(layer.filterFreq, 1.0)
    }

    // Morph reverb wet toward mode target — only if changed
    if (Math.abs(layer.reverbWet - this.lastReverbWet) > 0.005) {
      this.lastReverbWet = layer.reverbWet
      this.reverb.wet.rampTo(layer.reverbWet, 2.0)
    }

    // Synth-pad/keys gain — the audible voice, and the user's signature colour.
    //
    // The pad is scaled by activityLevel, which has ALREADY been multiplied by
    // the role ceiling (~0.28 for a support role) — so a Flow target of 0.55
    // arrives here as ~0.16, and x3.5 only recovered it to 0.55. Stacked with
    // the arrangement multiplier and a -9 dB channel cut, the measured result
    // was a soloed pad at -59 dB: inaudible (2026-07-12 capture bench).
    //
    // Divide the role ceiling back out: the ceiling should decide how the pad
    // BEHAVES relative to the band, not silence it outright. Floor at 0.35 so a
    // zero/near-zero ceiling can't reintroduce the bug.
    const ceiling = Math.max(0.35, this.roleCeiling())
    // 2.2 (was 1.6): with the bed's activity target ~0.156 in Flow, 1.6 left
    // padGain at ~0.19 (-14.6 dB) — stacked on the quiet VSCO2 source (see
    // TEXTURE_VOICE_BY_MODE note) the soloed bed measured -55 dB. Part of the
    // measured makeup toward a ~-30 dB soloed bed.
    const padTarget = Math.min(1.0, (this.activityLevel / ceiling) * 2.2)
      * this.arrangementMultiplier * this.padVolumeMultiplier
    if (Math.abs(padTarget - this.lastPadGain) > 0.008) {
      this.lastPadGain = padTarget
      this.padGain.gain.rampTo(padTarget, 0.6)
    }
  }

  // Called by GeneratorOrchestrator when DensityComputer requests thinning
  setThinning(active: boolean): void {
    this.thinningActive = active
  }

  onStateTransition(to: OState, _physics: PhysicsState): void {
    if (to === OState.Dormant || !this.enabled) {
      this.activityLevel = 0
      this.silenceBed(1.0)
      this.stopPadLoop()
      // Do NOT stop the noise source — Tone.Noise.stop()+start() creates a new
      // AudioBufferSourceNode each time without freeing the old one, leaking ~4MB
      // per cycle. Silence via gain instead; the noise source runs continuously.
    } else {
      if (!this.noiseStarted) {
        // Start noise once on first non-Dormant transition; reuse forever after.
        this.noiseSource.start()
        this.noiseStarted = true
      }
      // Start (or resume) the synth-pad chord loop while awake.
      this.startPadLoop()
    }
  }

  reset(): void {
    this.activityLevel  = 0
    this.thinningActive = false
    this.silenceBed(0.5)
    this.stopPadLoop()
    // Do NOT stop noiseSource here — same leak as onStateTransition.
    // Gain ramp to 0 provides silence; source is disposed in dispose().
  }

  /** Fade the noise bed out, then unplug it. lastOutputGain resets with it so
   *  the next processFrame sees a change and plugs the bed back in. */
  private silenceBed(fadeSec: number): void {
    this.gain.gain.rampTo(0, fadeSec)
    this.lastOutputGain = 0
    this.bedGate.closeAt(Tone.now() + fadeSec + 0.5)
  }

  /**
   * Full-STOP silence (call only when the whole engine stops, not on section
   * transitions). reset() only ramps the gain to 0 and leaves the pink-noise +
   * riser sources RUNNING — that's fine mid-song (stopping/restarting Tone.Noise
   * reallocates its buffer and clicks), but after Stop the Transport is halted,
   * so an unsynced continuous source can't be silenced by the clock: if the 0.5s
   * gain ramp is ever interrupted or a stray frame re-raises the gain, the noise
   * bed keeps sounding with every generator showing "off" (the ghost texture that
   * only Kill All — i.e. dispose() — could stop). Here we actually STOP the
   * sources and clear the started flags so the next start() re-inits them cleanly.
   */
  hardSilence(): void {
    this.gain.gain.cancelScheduledValues(0)
    this.gain.gain.value = 0
    this.lastOutputGain = 0
    this.bedGate.closeAt(0)
    try { if (this.noiseStarted) this.noiseSource.stop() } catch { /* already stopped */ }
    this.noiseStarted = false
    try { if (this.riserStarted) this.riserNoise.stop() } catch { /* already stopped */ }
    this.riserStarted = false
  }

   /** Public so the orchestrator can hard-cut the keys/pad on a live preset swap
    *  (see GeneratorOrchestrator.cutActivePartsForSwap). Texture has no Tone.Part
    *  — its "part" is the sustained pad voicing. We release the held voicing
    *  immediately but leave the pad loop scheduler running, so it re-comps the
    *  new voicing on the next bar. */
  stopPart(): void {
    try { this.padSampler.releaseAll() } catch { /* sampler not ready */ }
  }

  refreshVoice(): void {
    if (!realInstrumentsReady()) return
    this.swapPadVoice(this.currentModeKey)
  }

  // ── Reactive mutation methods (Section 05) ────────────────────────

  applyVolumeMultiplier(multiplier: number): void {
    const m = Math.max(0, Math.min(1.3, multiplier))  // cap at 1.3 — texture should never dominate
    this.textureVolumeMultiplier = m
    // Drives the synth-pad level too (processFrame multiplies padTarget by it),
    // so the texture volume slider — and the orchestrator's mute via
    // applyVolumeMultiplier(0) — control the pads as well as the noise bed.
    this.padVolumeMultiplier = m
    // ...and the loop too. When texture is sourced to a WAV loop (hybrid), the
    // live pad/noise level didn't touch the loop, so "texture down" left the
    // loop playing. Gate the loop by the same volume (clamped to 0..1).
    this.applyLoopVolumeGate(Math.min(1, m))
  }

  private computeTargetLevel(organism: OrganismState): number {
    switch (organism.current) {
      case OState.Dormant:    return 0
      case OState.Awakening:  return 0.10 * organism.awakeningProgress
      case OState.Breathing:  return 0.35 * organism.breathingWarmth
      case OState.Flow:       return 0.55 + (0.10 * organism.flowDepth)
    }
  }

  // Loop playback (_loopPlayer / _loopMode / loadLoop / setLoopMode / swapLoop)
  // is centralized in GeneratorBase.


  dispose(): void {
    this.disposeLoopPlayback()
    this.stopPadLoop()
    this.padSampler.dispose()
    this.padReverb.dispose()
    this.padGain.dispose()
    this.padWidener.dispose()
    try { if (this.noiseStarted) this.noiseSource.stop() } catch { /* already stopped */ }
    try { if (this.riserStarted) this.riserNoise.stop() } catch { /* already stopped */ }
    this.bedGate.dispose()
    this.riserGate.dispose()
    this.noiseSource.dispose()
    this.highpass.dispose()
    this.filter.dispose()
    this.reverb.dispose()
    this.gain.dispose()
    this.riserNoise.dispose()
    this.riserFilter.dispose()
    this.riserGain.dispose()
    this.output.dispose()
  }
}
