// Section 04 — Bass Generator

import type { NoteSlide } from '../performance/noteSound'
import * as Tone from 'tone'
import { HeldVoice } from './HeldVoice'
import { VoiceGate } from './VoiceGate'
import type { LoopClip } from '@shared/loopPack'
import { GeneratorBase }      from './GeneratorBase'
import { GeneratorName, BassBehavior } from './types'
import type { ScheduledNote } from './types'
import {
  getBassBehavior,
  getBassFilterCutoff,
  getBassBehaviorFromSubGenre,
  setBassChordQuality,
  buildBassNotes,
  getPortamentoTime,
  getBassSwing,
}                              from './patterns/BassPatternLibrary'
import { buildFreeplayBassNotes } from './freeplay/BassImproviser'
import { hashString, mulberry32, getSessionSalt, swungTime, sectionMotifKey } from './freeplay/utils'
import type { HipHopSubGenre } from '../state/MusicalState'
import { DEFAULT_HAT_AMOUNT } from './freeplay/hatAmount'
import { setPartAmount, sixteenthsOf } from './freeplay/partAmount'
import { getLivePartStart, livePartStartOffset, quantizeGridTime } from './CompositionClock'
// ChordProgressionBank is no longer a direct dependency — Bass reads its
// root via the Conductor's chord-change events (Phase 4).
import type { PhysicsState }   from '../physics/types'
import { OrganismMode }        from '../physics/types'
import type { OrganismState }  from '../state/types'
import { OState }              from '../state/types'
import { createMultisampleSampler, type LoadableSampler } from '../instruments/SamplerUtils'
import { createNeumannBassSampler } from '../instruments/NeumannBassSampler'
import { Real808BassSampler, findBass808Sample } from '../instruments/Real808BassSampler'
import { getRealInstrumentNotes } from '../instruments/realInstruments'
import {
  applyArticulation,
  DEFAULT_ARTICULATION_ID,
  defaultBassArticulation,
} from '../techniques/articulations'
import type { ArticulationContext } from '../techniques/types'
import {
  conformNoteToInstrument,
  midiToNote,
  selectInstrumentPerformer,
  type InstrumentPerformerId,
  type InstrumentPerformerProfile,
} from '../performers'
import { getConductor } from '../conductor/Conductor'
import { applyGroovePocket } from './groove'
import { retirePart } from './partLifecycle'
import { emitNote } from '../performance/performanceStream'
import { ORGANISM_808_VOICE } from '../session/types'

export class BassGenerator extends GeneratorBase {
  /** The performer's real multisample when it has one, else its sampler preset. */
  protected currentVoiceId(): string | undefined {
    return this.use808Active ? ORGANISM_808_VOICE : this.currentPerformer?.realInstrument ?? this.currentPerformer?.samplerPreset
  }

  readonly output: Tone.Gain

  private synth:      Tone.MonoSynth | LoadableSampler
  private filter:     Tone.Filter
  private monoSub:    Tone.Filter      
  private compressor: Tone.Compressor
  private distortion: Tone.Distortion
  private part:       Tone.Part | null = null
  private hasStartedPlayback: boolean = false

  // Expression & Modulation
  private lfo:        Tone.LFO
  private lfoGain:    Tone.Gain

  // Musical state — rootMidi is now sourced from the Conductor (Phase 2 wiring).
  // The Conductor owns harmonic state; bass reads its root from it instead of
  // picking randomly. setCurrentChord() remains as an external override path
  // until Phase 4 folds ChordProgressionBank routing into Conductor.
  private rootMidi:        number       = 36
  private currentBehavior: BassBehavior = BassBehavior.Breathe

  // ── Freeplay (spec 2026-07-02) — improvise from the live chord instead of
  // reading BassPatternLibrary. Default ON; the styles dropdown is the opt-out.
  private freeplayEnabled = true
  private chordIntervals: number[] = [0, 3, 7]
  private kickAnchors: number[] = []
  private groovePocket: number[] = Array(16).fill(0)
  setGroovePocket(pocket: number[]): void { this.groovePocket = [...pocket] }

  private unsubscribeConductor: (() => void) | null = null
  // Set by the Conductor's onChordChange listener; consumed on the next
  // processFrame so rebuildPart never runs inside a Tone.js audio-thread
  // callback (Phase 4 prep — matches Melody's scaleDirty pattern).
  private conductorChordDirty: boolean = false
  /** A new section is announced: its line waits for the bar line. */
  private sectionPending = false

  private chordRootPitchClass: number | null = null
  private tonicPitchClass: number = 0

  // Physics cache
  private currentPocket: number = 0
  private currentMode: OrganismMode = OrganismMode.Glow
  private currentOrganismState: OState = OState.Breathing
  private currentSubGenre: HipHopSubGenre | null = null
  private lastFilterCutoff: number = 350
  private lastOutputGain: number = 0

  private held = new HeldVoice<(Tone.MonoSynth | LoadableSampler) & { releaseAll?: () => unknown }>()
  // Fallback synth used while a CDN sampler is loading
  private fallbackSynth: Tone.MonoSynth

  // Sub-reinforcement layer — a clean sine an octave-low under the bass so ANY
  // style can have low-end weight (not just trap's 808). Level set per style via
  // setSubLevel(); 808 styles use 0 (the 808 already IS the sub).
  private subSynth!: Tone.MonoSynth
  private subGain!: Tone.Gain
  // Unplugged until used: most styles run on the sampler with no sub layer.
  private subGate!: VoiceGate
  private fallbackGate!: VoiceGate
  private currentSubLevel: number = 0

  private isCurrentVoiceSampler: boolean = false
  private currentPerformer: InstrumentPerformerProfile | null = null
  private explicitPerformerId: InstrumentPerformerId | null = null

  // Real recorded 808 bass sample — loaded from the premium private kit when
  // available. Falls back to the synthesised 808 MonoSynth until loading finishes.
  private real808Sampler: Real808BassSampler | null = null
  // True only while the current voice is an 808 mode. The 808 sampler loads
  // async; this flag (plus voiceGeneration) guards against a late load landing
  // on a voice that has since switched away from 808 (would play an 808 sample
  // over an acoustic/electric style).
  private use808Active: boolean = false
  // Bumped on every voice switch (applyBassPreset). A pending 808 load captures
  // this token and bails if the voice changed while its kit fetch was in flight.
  private voiceGeneration: number = 0
  private currentVoiceKey: string | null = null
  private glideRate: number = 0.15 // default 150ms

  // Loop playback (_loopPlayer / _loopMode / loadLoop / setLoopMode / swapLoop)
  // is centralized in GeneratorBase.

  // Articulation — per-note transform. Defaults to 'none' (legacy behavior).
  private currentArticulationId: string = DEFAULT_ARTICULATION_ID
  private articulationOverridden: boolean = false
  private lastModeForArticulation: string = ''

  setArticulation(articulationId: string, markAsOverride: boolean = true): void {
    // Automatic callers (reactive style shifts, section style presets) must
    // not stomp an explicit user pick — the UI dropdown "snapping back".
    if (!markAsOverride && this.articulationOverridden) return
    this.currentArticulationId = articulationId
    if (markAsOverride) this.articulationOverridden = true
  }

  resetArticulationOverride(): void {
    this.articulationOverridden = false
  }

  getArticulation(): string {
    return this.currentArticulationId
  }

  setGlideRate(rate: number): void {
    this.glideRate = Math.max(0.01, Math.min(1.0, rate))
  }

  getGlideRate(): number {
    return this.glideRate
  }

  /** Who is playing this seat right now (preset pick, user pick or router pick). */
  getPerformerId(): InstrumentPerformerProfile['id'] | null {
    return this.currentPerformer?.id ?? null
  }

  getVoiceDebug(): Record<string, unknown> {
    const real808Loaded = this.real808Sampler?.isLoaded() === true
    return {
      performerId: this.currentPerformer?.id ?? null,
      performerName: this.currentPerformer?.name ?? null,
      voiceKey: this.currentVoiceKey,
      samplerLoaded: this.isSamplerReady(),
      real808Loaded,
      source: this.use808Active
        ? real808Loaded ? 'real-808-sample' : 'synth-808'
        : this.isCurrentVoiceSampler
          ? this.currentPerformer?.realInstrument ? 'real-instrument' : 'sampled'
          : 'synth',
      explicit: this.explicitPerformerId !== null,
      subLevel: this.currentSubLevel,
    }
  }

  setInstrumentPerformer(instrumentId: InstrumentPerformerId | null): void {
    this.explicitPerformerId = instrumentId
    this.applyBassPreset()
    if (this.lastOutputGain > 0) this.rebuildPart()
  }

  setSubGenre(subGenre: HipHopSubGenre): void {
    this.currentSubGenre = subGenre
    const nextBehavior = this.resolveBassBehavior(this.currentOrganismState)
    if (nextBehavior !== this.currentBehavior) {
      this.currentBehavior = nextBehavior
      if (this.part || this.lastOutputGain > 0) {
        this.lastRebuildTime = -Infinity
        this.rebuildPart()
      }
    }
  }

  // ─── Dynamic Global Voices ──────────────────────────────────
  private static readonly GLOBAL_VOICES = [
    // 808s (Heat / Ice)
    { name: 'Classic 808', type: 'Mono', oscType: 'sine', Q: 1, octaves: 0.5, attack: 0.001, decay: 1.0, sustain: 0.5, release: 1.5, distWet: 0.02, volume: -5, tags: ['electronic', '808'] },
    { name: 'Hard 808', type: 'Mono', oscType: 'sine', Q: 1.5, octaves: 0.8, attack: 0.001, decay: 0.9, sustain: 0.5, release: 1.2, distWet: 0.15, volume: -6, tags: ['electronic', '808', 'aggressive'] },
    
    // Acoustic/Electric (Gravel / Smoke)
    { name: 'Upright Bass', type: 'Sampler', presetId: 'acoustic_bass', attack: 0.05, release: 0.8, volume: 2, distWet: 0, tags: ['acoustic', 'warm'] },
    { name: 'Electric Bass', type: 'Sampler', presetId: 'electric_bass_finger', attack: 0.02, release: 0.5, volume: 1, distWet: 0, tags: ['electric', 'warm'] },
    { name: 'Fretless Bass', type: 'Sampler', presetId: 'fretless_bass', attack: 0.05, release: 0.6, volume: 0, distWet: 0, tags: ['electric', 'warm', 'smooth'] },

    // General Synths
    { name: 'Fat Saw Sub', type: 'Mono', oscType: 'fatsawtooth', Q: 3, octaves: 2.0, attack: 0.005, decay: 0.25, sustain: 0.8, release: 0.3, distWet: 0.20, volume: -7, tags: ['electronic'] },
    { name: 'Smooth Sub', type: 'Mono', oscType: 'fatsawtooth', Q: 1.5, octaves: 1.2, attack: 0.015, decay: 0.35, sustain: 0.7, release: 0.4, distWet: 0.05, volume: -6, tags: ['electronic', 'smooth'] },
  ]

  constructor() {
    super(GeneratorName.Bass)

    this.output     = new Tone.Gain(1)
    this.filter     = new Tone.Filter(350, 'lowpass')
    this.monoSub    = new Tone.Filter({ type: 'lowpass', frequency: 120, rolloff: -24 })
    // Bass still needs compression for sustain consistency, but 6:1 was choking
    // 808 sub fundamentals. -14/3:1 keeps low-end tight without flattening the
    // pluck/attack envelope — the ChannelStrip comp picks up the rest.
    this.compressor = new Tone.Compressor({ threshold: -14, ratio: 3, attack: 0.005, release: 0.12 })
    this.distortion = new Tone.Distortion({ distortion: 0.08, wet: 0.2 })

    // LFO for filter "wobble" / emotional oscillation
    this.lfoGain = new Tone.Gain(0)
    this.lfo = new Tone.LFO({
      type: 'sine',
      min: -1,
      max: 1,
      frequency: 0
    }).start()
    
    this.lfo.connect(this.lfoGain)
    this.lfoGain.connect(this.filter.frequency)

    this.synth = new Tone.MonoSynth({
      oscillator: { type: 'fatsawtooth', spread: 15, count: 2 },
      filter:     { Q: 3, type: 'lowpass', rolloff: -24 },
      envelope:   { attack: 0.005, decay: 0.25, sustain: 0.8, release: 0.3 },
      filterEnvelope: {
        attack:        0.04,
        decay:         0.15,
        sustain:       0.35,
        release:       0.15,
        baseFrequency: 80,
        octaves:       2.0,
      },
    })
    this.synth.volume.value = -7

    this.synth.connect(this.filter)
    this.filter.connect(this.monoSub)
    this.monoSub.connect(this.distortion)
    this.distortion.connect(this.compressor)
    this.compressor.connect(this.output)

    // Fallback synth — always available for instant playback while samplers load
    this.fallbackSynth = this.buildSynthBass()
    this.fallbackGate = new VoiceGate(this.fallbackSynth, this.filter)

    // Sub layer — pure sine, routed CLEAN to output (no bass filter/distortion)
    // so it stays a tight fundamental. Gain starts at 0; setSubLevel() opens it
    // per style. This is what lets us "add sub to anything".
    this.subSynth = new Tone.MonoSynth({
      oscillator:     { type: 'sine' },
      envelope:       { attack: 0.008, decay: 0.22, sustain: 0.9, release: 0.25 },
      filter:         { type: 'lowpass', frequency: 160, rolloff: -24 },
      filterEnvelope: { attack: 0.005, decay: 0.1, sustain: 1, release: 0.2, baseFrequency: 70, octaves: 1 },
    })
    this.subSynth.volume.value = -2
    this.subGain = new Tone.Gain(0)
    this.subSynth.connect(this.subGain)
    this.subGate = new VoiceGate(this.subGain, this.output)

    this.setOutputLevel(0)

    // Phase 2 — lock to the Conductor. Initial root comes from the Conductor's
    // current chord, and we subscribe so any future advanceChord/setProgression
    // call moves the bass with the harmony. Until the Orchestrator advances the
    // Conductor on its bar tick, this just seeds a sensible starting root.
    const conductor = getConductor()
    this.rootMidi = this.currentBassRoot()
    this.unsubscribeConductor = conductor.onChordChange((chord) => {
      // Push the chord QUALITY before the same-root early-return — patterns
      // must play the chord's actual third/seventh (a minor-pent bass over
      // the progression's major chords is the "off notes" clash).
      this.chordIntervals = chord.intervals
      setBassChordQuality(chord.intervals)
      const newRoot = this.currentBassRoot()
      if (newRoot === this.rootMidi) return
      this.rootMidi = newRoot
      this.chordRootPitchClass = chord.rootMidi % 12
      // Defer rebuild to the next processFrame. Calling rebuildPart() here
      // would run new Tone.Part(...).start() inside the audio-thread callback
      // that fired this listener (Phase 4 attempt ea4e43e showed audible drift).
      this.conductorChordDirty = true
    })
  }

  /**
   * The register the bass plays in. Drops by octaves rather than clamping so the
   * pitch class is preserved.
   *
   * MEASURED 2026-08-09 against audio/reference-beats: the bass STEM had only
   * 6.6% of its energy below 80 Hz and 35.4% in 80-250, where the reference beats
   * sit at 8.7% / 17.0%. The window was a single MIDI 33-48 for every genre —
   * 55 Hz to 130 Hz — so most notes' fundamentals landed ABOVE the sub band
   * entirely. That is not an 808, it is a midrange bass, and no channel EQ
   * downstream can add a fundamental that was never generated. It is also what
   * the user heard as "the bass seems way muddy": weight in the wrong octave.
   *
   * 808 genres now play MIDI 26-38 (D1 37 Hz - D2 73 Hz) so the fundamental lands
   * in or just above the sub band, which is where the references put it. Genres
   * playing a real upright/electric keep the original register — dropping those
   * an octave would sound wrong, not heavy.
   */
  private bassRootFromMidi(midi: number): number {
    const [lo, hi] = this.use808Active ? [26, 38] : [33, 48]
    let root = midi
    while (root > hi) root -= 12
    while (root < lo) root += 12
    return Math.max(lo, Math.min(hi, root))
  }

  // Conductor Part 3 V3 — the bass plays the SAME root the voicing engine
  // assigned (root in the bass register), so the low end agrees with the comp
  // instead of each player dropping the chord symbol into its own octave. The
  // voicing is computed on advanceChord BEFORE chord-change listeners fire, so
  // it's always fresh here; bassRootFromMidi is kept only as a defensive clamp.
  private currentBassRoot(): number {
    return this.bassRootFromMidi(getConductor().currentVoicing().bass)
  }

  // The root this phrase RESOLVES INTO. The orchestrator advances the chord on
  // the last bar of every 4-bar phrase, so this is where the harmony is headed —
  // it tells the improviser whether there is a chord change worth walking into.
  private nextBassRoot(): number {
    return this.bassRootFromMidi(getConductor().nextVoicing().bass)
  }

  processFrame(physics: PhysicsState, organism: OrganismState): void {
    if (this._loopMode) return
    this.currentPocket = physics.pocket
    this.currentMode   = physics.mode
    this.currentOrganismState = organism.current

    // Apply mode-default articulation unless explicitly overridden.
    const modeStr = physics.mode.toString()
    if (!this.articulationOverridden && modeStr !== this.lastModeForArticulation) {
      this.currentArticulationId = this.currentPerformer?.defaultBassArticulation ?? defaultBassArticulation(modeStr)
      this.lastModeForArticulation = modeStr
    }

    const newBehavior = this.resolveBassBehavior(organism.current)

    if (newBehavior !== this.currentBehavior) {
      this.currentBehavior = newBehavior
      const rebuilt = this.rebuildPart(physics)
      // The behavior-change rebuild already used the latest rootMidi, so the
      // pending conductor flag is satisfied — clearing avoids a redundant
      // rebuild on the same frame.
      if (rebuilt) this.conductorChordDirty = false
    } else if (this.conductorChordDirty && (this.lastOutputGain > 0 || (this.sectionPending && this.activityLevel > 0))) {
      // A bass sitting out the intro still prepares, or it would join a bar late.
      const rebuilt = this.rebuildPart(physics)
      if (rebuilt) this.conductorChordDirty = false
    }

    // Only duck filter if we are using a MonoSynth (samplers bypass the filter entirely)
    if (!this.isCurrentVoiceSampler) {
      const cutoff = getBassFilterCutoff(physics.mode, physics.pocket)
      if (Math.abs(cutoff - this.lastFilterCutoff) > 15) {
        this.filter.frequency.rampTo(cutoff, 0.4)
        this.lastFilterCutoff = cutoff
      }
    }

    // Composer's role caps activity; reactive curve adds feel under the ceiling.
    const targetLevel = this.computeTargetLevel(organism) * this.roleCeiling()
    this.activityLevel += this.smoothingCoeff(100) * (targetLevel - this.activityLevel)
    this.setOutputLevel(this.activityLevel)

    // Filter LFO — subtle "breathing" warmth as flow deepens. The original
    // 6Hz × 200Hz depth was textbook dubstep wobble (the bass sounded like
    // it was drowning at high flow). Capped to 1.5Hz × 35Hz — slow enough
    // to feel like a breath, narrow enough to keep pitch perception intact.
    const flowIntensity = organism.flowDepth
    const lfoRate  = flowIntensity * 1.5   // 0 → 1.5 Hz (breath, not wobble)
    const lfoDepth = flowIntensity * 35    // 0 → 35 Hz (warmth, not sweep)

    this.lfo.frequency.rampTo(lfoRate, 0.5)
    this.lfoGain.gain.rampTo(lfoDepth, 0.5)
  }

  private enabled: boolean = true

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.reset()
  }

  onStateTransition(to: OState, physics: PhysicsState): void {
    if (!this.enabled) return
    if (to === OState.Dormant) {
      this.stopPart()
      this.activityLevel = 0
      return
    }

    if (to === OState.Awakening) {
      this.stopPart()
      // Phase 4: Conductor is the only chord source. The legacy setCurrentChord
      // override path was removed when the Orchestrator's chord-bridge was
      // replaced with a Conductor subscription.
      this.rootMidi = this.currentBassRoot()
      this.currentMode     = physics.mode
      this.currentOrganismState = to
      // Swing comes from the orchestrator's sub-genre sync (setBassSwingFromSubGenre)
      // so bass locks to the DRUM grid. The old per-transition setBassSwing(mode)
      // call stomped it with the mode table — bass then swung by a different
      // amount than drums (e.g. trap drums 0.20 vs glow mode 0.38).
      this.currentBehavior = this.resolveBassBehavior(to)
      this.applyBassPreset()
      this.rebuildPart(physics)
      return
    }

    this.rootMidi = this.currentBassRoot()
    this.currentMode = physics.mode
    this.currentOrganismState = to
    this.currentBehavior = this.resolveBassBehavior(to)
    this.applyBassPreset()
    this.rebuildPart(physics)
  }

  /** The song starts over: hand the line over at the next bar line, notes changed or not. */
  restartPart(): void {
    this.conductorChordDirty = true
    this.sectionPending = true
    this.lastRebuildTime = -Infinity
  }

  reset(): void {
    this.stopPart()
    this.activityLevel   = 0
    this.currentBehavior = BassBehavior.Breathe
    this.currentOrganismState = OState.Breathing
    this.currentSubGenre = null
    this.currentPocket   = 0
    this.hasStartedPlayback = false
    this.lastRebuildTime = -Infinity
    this.setOutputLevel(0)
  }

  /** Rebuild the performer voice (e.g. after real samples finish loading). */
  refreshVoice(): void {
    this.applyBassPreset()
  }

  /** The synth bass, which also covers for a recording that is still loading. */
  private buildSynthBass(): Tone.MonoSynth {
    const synth = new Tone.MonoSynth({
      oscillator: { type: 'fatsawtooth', spread: 15, count: 2 },
      filter:     { Q: 3, type: 'lowpass', rolloff: -24 },
      envelope:   { attack: 0.005, decay: 0.25, sustain: 0.8, release: 0.3 },
      filterEnvelope: {
        attack: 0.04, decay: 0.15, sustain: 0.35, release: 0.15,
        baseFrequency: 80, octaves: 2.0,
      },
    })
    synth.volume.value = -7
    return synth
  }

  private applyBassPreset(): void {
    const performer = selectInstrumentPerformer({
      role: 'bass',
      mode: this.currentMode.toString(),
      energy: this.activityLevel,
      explicitId: this.explicitPerformerId ?? undefined,
    })
    this.currentPerformer = performer
    if (!this.articulationOverridden) {
      this.currentArticulationId = performer.defaultBassArticulation
      this.lastModeForArticulation = this.currentMode.toString()
    }

    // Use the 808 sub for trap/drill — by SUB-GENRE, not just mode. Violin/
    // orchestral trap runs in "Glow" mode but is still trap and MUST have an 808
    // (otherwise it falls back to the acoustic Neumann bass = the mid-range
    // "grunt" with no sub). A tuned sine-sub IS how a real 808 is made.
    const modeStr = this.currentMode.toString()
    const sg = (this.currentSubGenre ?? '').toLowerCase()
    const use808 = !this.explicitPerformerId &&
      (modeStr === 'heat' || modeStr === 'gravel' || sg === 'trap' || sg === 'drill' || sg === 'detroit' || sg === 'dirty-south' || sg === 'bounce')
    const realNotes = use808 ? null : getRealInstrumentNotes(performer)
    const nextVoiceKey = use808
      ? '808:synth'
      : realNotes
        ? `real:${performer.realInstrument}`
        : performer.id === 'bass-synth' ? 'synth:bass' : `neumann:${performer.id}`

    // Add sub to ANY style: 808 styles already ARE the sub (level 0 to avoid
    // doubling/mud); every other style gets a sine sub under its bass voice.
    this.setSubLevel(use808 ? 0 : 0.5)

    // Same voice: keep it. This check used to come after the old voice was thrown
    // away, so an upright bass or a cello died on the band's next state change.
    if (nextVoiceKey === this.currentVoiceKey) {
      this.distortion.wet.rampTo(performer.id === 'bass-synth' ? 0.12 : 0, 0.1)
      if (this.isCurrentVoiceSampler) try { this.synth.volume.rampTo(performer.volume ?? 0, 0.1) } catch { /* */ }
      return
    }

    const oldSynth = this.synth
    // What is sounding now goes on until the new bass has loaded.
    const sounding = this.currentVoiceKey && this.isSamplerReady() ? oldSynth : null
    const drop = () => {
      try { if (oldSynth instanceof Tone.MonoSynth) oldSynth.triggerRelease(); else oldSynth.releaseAll() } catch { /* */ }
      try { oldSynth.disconnect() } catch { /* */ }
      setTimeout(() => { try { oldSynth.dispose() } catch { /* */ } }, 100)
    }
    const hand = () => {
      const next = this.synth as LoadableSampler
      if (this.isCurrentVoiceSampler && !next.isLoaded) {
        if (!sounding) drop()
        this.held.keep(sounding, drop, next)
      } else {
        this.held.letGo(true)
        drop()
      }
    }

    // Each actual voice switch invalidates any in-flight async 808 load.
    this.voiceGeneration++

    if (use808) {
      // Modern 808: prefer a real recorded 808 bass sample when the premium kit
      // provides one. The synth 808 stays as the live fallback while the sample
      // streams in, so the beat never goes silent during cold-start.
      const isSlide = this.currentBehavior === BassBehavior.Slide808 || this.currentBehavior === BassBehavior.Trap
      
      // Saturated synth-808 path: warm triangle wave run through custom distortion
      // for mid-range harmonic presence on small speakers, filtered to stay smooth.
      const s808Dist = new Tone.Distortion({ distortion: 0.38, wet: 0.45 })
      const s808 = new Tone.MonoSynth({
        oscillator: { type: 'triangle' },
        filter:     { Q: 1.0, type: 'lowpass', rolloff: -12 },
        envelope:   {
          attack:  0.002,
          decay:   1.0,
          sustain: 0.05,
          // 1.8s release rang "flubby" once the 808 dropped into the true sub
          // octave (36-65Hz fundamentals decay slower perceptually) and its
          // tail smeared into the next kick. Tightened after the sub-octave fix.
          release: 1.1,
        },
        filterEnvelope: {
          attack: 0.002,
          decay:  0.35,
          sustain: 0.0,
          release: 0.45,
          baseFrequency: 60,
          octaves: 3.0,
        },
        portamento: isSlide ? 0.10 : 0.04,
      })
      s808.volume.value = -5.5
      s808.connect(s808Dist)
      s808Dist.connect(this.compressor)
      
      const originalDispose = s808.dispose.bind(s808)
      s808.dispose = () => {
        s808Dist.dispose()
        return originalDispose()
      }

      this.synth = s808
      this.isCurrentVoiceSampler = false
      this.use808Active = true
      this.currentVoiceKey = nextVoiceKey

      hand()
      // Kick off the real 808 sampler load. If the kit has no bass808 sample or
      // the fetch fails, the synth 808 above remains the active voice.
      this.loadReal808Sampler(this.voiceGeneration)
      return
    }

    // Leaving an 808 mode: dispose any real sampler so the next bass voice isn't
    // polluted by a lingering 808 tail.
    this.use808Active = false
    this.disposeReal808Sampler()

    this.isCurrentVoiceSampler = true
    if (realNotes) {
      const multisampleSynth = createMultisampleSampler(realNotes, performer.envelope, performer.volume ?? 0)
      multisampleSynth.connect(this.compressor)
      this.synth = multisampleSynth
    } else if (performer.id === 'bass-synth') {
      this.synth = this.buildSynthBass()
      this.synth.connect(this.filter)
      this.isCurrentVoiceSampler = false
    } else {
      // Use Neumann bass samples for bass performers without a mapped real
      // multisample catalog entry — still a better fallback than thin GM bass.
      const neumannSynth = createNeumannBassSampler()
      neumannSynth.volume.value = performer.volume ?? 0
      neumannSynth.connect(this.compressor)
      this.synth = neumannSynth
    }
    this.currentVoiceKey = nextVoiceKey
    hand()
    this.distortion.wet.rampTo(performer.id === 'bass-synth' ? 0.12 : 0, 0.1)

    if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
      console.debug(`Bass performer: ${performer.name} (${this.currentMode})${realNotes ? ' — real multisample' : ' — Neumann sampler'}`)
    }
  }

  private volumeMultiplier: number = 1.0

  // setCurrentChord(chord, rootPC) was removed in Phase 4 — Conductor is the
  // sole chord source. The orchestrator no longer bridges chord events from
  // ChordGenerator; Bass reads its root via the conductor.onChordChange
  // subscription in the constructor.

  applyVolumeMultiplier(multiplier: number): void {
    this.volumeMultiplier = Math.max(0, multiplier)
    this.setOutputLevel(this.activityLevel)
  }

  /**
   * Load the real recorded 808 bass sample from the premium kit.
   * @param generation the voiceGeneration captured at call time; if the voice
   *   switches (use808 → !use808, or another 808 reload) while the kit fetch is
   *   in flight, this load is stale and must not assign/keep the sampler.
   */
  private async loadReal808Sampler(generation: number): Promise<void> {
    if (this.real808Sampler) return
    const sample = await findBass808Sample()
    // Bail if the voice changed while the kit fetch was in flight.
    if (!sample || generation !== this.voiceGeneration || !this.use808Active) return
    // Route through the bass compressor (like the synth 808 on line ~446), NOT
    // straight to output — otherwise the real 808's hot recorded transients hit
    // the mix bus undynamically and stack with the kick into master clipping.
    const sampler = new Real808BassSampler(this.compressor)
    await sampler.load(sample)
    // Re-check after the (async) sample decode: the voice may have switched
    // during load. If so, drop this sampler instead of leaving it active.
    if (generation !== this.voiceGeneration || !this.use808Active) {
      sampler.dispose()
      return
    }
    this.real808Sampler = sampler
  }

  private disposeReal808Sampler(): void {
    if (this.real808Sampler) {
      this.real808Sampler.dispose()
      this.real808Sampler = null
    }
  }

  /**
   * Set the sub-reinforcement layer level (0–1). Lets ANY style add low-end
   * weight independent of its bass voice. Trap/drill (808) styles use 0 — the
   * 808 already provides the sub. Exposed so a profile/preset/user can dial it.
   */
  setSubLevel(level: number): void {
    this.currentSubLevel = Math.max(0, Math.min(1, level))
    if (this.subGain) this.subGain.gain.rampTo(this.currentSubLevel, 0.1)
  }

  getSubLevel(): number {
    return this.currentSubLevel
  }

  /** Drop a note to its octave-1 pitch class for true sub-bass reinforcement. */
  private toSubNote(note: string | number): string | null {
    const name = typeof note === 'number' ? Tone.Frequency(note).toNote() : note
    const pc = String(name).replace(/-?\d+$/, '')
    if (!/^[A-G][#b]?$/.test(pc)) return null
    return `${pc}1`
  }

  private computeTargetLevel(organism: OrganismState): number {
    switch (organism.current) {
      case OState.Dormant:   return 0
      case OState.Awakening: return 0.12 * organism.awakeningProgress
      case OState.Breathing: return 0.60 * organism.breathingWarmth
      case OState.Flow:      return 0.80 + (0.18 * organism.flowDepth)
    }
  }

  private lastRebuildTime: number = -Infinity
  /** The root the sounding Part was written for. */
  private partRootMidi: number | null = null
  private static readonly MIN_REBUILD_INTERVAL_MS = 900

  /** The Density slider (0..1, as written at the default). See partAmount.ts. */
  setPartAmount(amount: number): void {
    if (amount === this.partAmount) return
    this.partAmount = amount
    this.conductorChordDirty = true
  }
  private partAmount = DEFAULT_HAT_AMOUNT

  /** The Bass octave slider: whole octaves up from the register the style uses. */
  setOctaves(octaves: number): void { this.octaves = octaves }
  private octaves = 0

  private resolveBassBehavior(organismState: OState): BassBehavior {
    if (this.currentSubGenre) {
      return getBassBehaviorFromSubGenre(this.currentSubGenre, organismState.toString())
    }
    return getBassBehavior(this.currentMode, organismState)
  }

  private rebuildPart(physics?: PhysicsState): boolean {
    if (this._loopMode) return false
    const now = performance.now()
    if (now - this.lastRebuildTime < BassGenerator.MIN_REBUILD_INTERVAL_MS) return false
    this.lastRebuildTime = now

    const notes = this.generateNotes(physics ?? ({ density: 0.5 } as any))
    // TANK BUILD: cap at 24 notes — bass lines don't need more
    const cappedNotes = notes.length > 24 ? notes.slice(0, 24) : notes
    if (cappedNotes.length === 0) {
      this.stopPart()
      return true
    }

    // Pass the loop length EXPLICITLY. quantizeGridTime wraps times modulo this
    // value and defaults to 4, which happens to match the '4m' loopEnd below — so
    // bass is correct today by coincidence, not by construction. DrumGenerator had
    // the same call without an argument and an 8-bar loopEnd, and played four bars
    // of silence every pass as a result. Stating it keeps the two in step if the
    // bass loop length ever changes.
    const BASS_LOOP_BARS = 4
    const events = setPartAmount(cappedNotes.map(n => ({
      time:           quantizeGridTime(n.time, BASS_LOOP_BARS),
      note:           n.pitch,
      dur:            n.duration,
      vel:            n.velocity,
      microShift:     n.microShift,
      glideMs:        n.glideMs,
      slideSemitones: n.slideSemitones,
      slideAt16ths:   n.slideAt16ths,
      legato:         n.legato,
    })), this.partAmount, sixteenthsOf, true)

    // HOLD-AND-MUTATE (spec §13): if the Part already exists and is running, swap
    // its events in place — no dispose, no re-start, no grid re-alignment. The
    // dispose+create burst on every rebuild was the crackle source
    // (GeneratorOrchestrator.ts:400 "floods the audio scheduler and causes crackling").
    // The callback reads all live state off `this.*` at fire time, so only the
    // events need updating.
    //
    // EXCEPT when the harmony moved. The orchestrator announces the next chord one
    // bar EARLY so every part can land it on the bar line; an in-place swap plays
    // it on the spot, a bar ahead of the chords. Hand over at the bar line instead,
    // the way chords and melody do.
    if (this.part && this.hasStartedPlayback) {
      const landAt = this.rootMidi === this.partRootMidi && !this.sectionPending ? 0 : getLivePartStart(true)
      this.sectionPending = false
      this.partRootMidi = this.rootMidi
      if (landAt === 0) {
        this.updatePartEvents(this.part, events)
        return true
      }
      this.handOverPart(this.part, landAt)
      this.part = null
    }
    this.partRootMidi = this.rootMidi

    // FIRST BUILD (no Part yet, or it was dropped on stop). This is the ONLY place
    // the bass Part is (re)started. Defensive: if a Part somehow survived without
    // hasStartedPlayback (invariant break), drop it so we never leak one — normally
    // a no-op because this.part is null here.
    if (this.part) this.stopPart()

    const startAt = getLivePartStart(this.hasStartedPlayback)

    // Bass used to sit 20ms behind the grid for hip-hop pocket feel, but
    // when stacked against sampler/synth load-latency micro-jitter the
    // cumulative offset read as "loose, not pocketed." Locked to zero so
    // every generator fires on the same Transport tick. Per-genre lay-back
    // can come back later as a deliberate per-subgenre setting.
    const LAY_BACK_SEC = 0

    let lastNoteEndTime = 0
    let lastNoteFreq = 0

    this.part = this.createLivePart((time, event) => {
      const pocketVelocity = event.vel * Math.max(0.35, 1 - this.currentPocket * 0.45)
      const voice = this.getActiveVoice()
      const timeStr = String(event.time ?? '0:0:0')
      const parts = timeStr.split(':')
      const beat = parseFloat(parts[1] ?? '0')
      const sub  = parseFloat(parts[2] ?? '0')
      const sixteenthPos = Math.floor(beat * 4 + sub) % 16
      const pocketOffset = event.microShift !== undefined
        ? event.microShift
        : applyGroovePocket(0, sixteenthPos, this.groovePocket)
      const scheduledTime = time + LAY_BACK_SEC + pocketOffset
      let playableNote = this.currentPerformer
        ? conformNoteToInstrument(event.note, this.currentPerformer)
        : event.note

      // 808 register correction: the shared bass register (MIDI 33-48,
      // 55-130Hz) sits an octave above where real 808s live, so 808 styles
      // produced almost no energy in the 20-80Hz sub band (measured 1.8% vs
      // ~32% in reference beats) — and the sine sub layer is off for 808s by
      // design. Drop 808 notes one octave, floored at D1 (36.7Hz), so the
      // fundamental lands in the true sub range.
      if (this.use808Active) {
        const midi = Tone.Frequency(playableNote).toMidi()
        if (midi >= 38) playableNote = Tone.Frequency(midi - 12, 'midi').toNote()
      }
      // After both corrections above, which would fold it straight back down.
      if (this.octaves !== 0) playableNote = Tone.Frequency(playableNote).transpose(this.octaves * 12).toNote()

      const durSec = (() => { try { return Tone.Time(event.dur).toSeconds() } catch { return 0.25 } })()
      const emitMidi = (() => { try { return Math.round(Tone.Frequency(playableNote).toMidi()) } catch { return 36 } })()
      const slides808 = voice instanceof Real808BassSampler
        && (this.currentArticulationId === DEFAULT_ARTICULATION_ID || !this.articulationOverridden)
      const strikeSlide = event.glideMs === undefined && slides808 ? voice.getPortamento() : 0
      const slide: NoteSlide | undefined = !slides808 ? undefined
        : event.legato ? { sec: event.glideMs ? event.glideMs / 1000 : this.glideRate }
        : strikeSlide > 0 ? { sec: strikeSlide, strike: true } : undefined
      emitNote({ role: 'bass', time: Math.max(0, scheduledTime), dur: durSec, midi: emitMidi, vel: pocketVelocity, voice: this.currentVoiceId(), ...(slide ? { slide } : {}) })

      const noteFreq = Tone.Frequency(playableNote).toFrequency()

      // Sub layer — reinforce the fundamental in octave 1 so the style has weight.
      // Once per note (independent of articulation); skipped when level is 0.
      if (this.currentSubLevel > 0) {
        const subNote = this.toSubNote(playableNote)
        if (subNote) {
          this.subGate.open(Math.max(0, scheduledTime) + durSec + 1)
          try { this.subSynth.triggerAttackRelease(subNote, event.dur, Math.max(0, scheduledTime), pocketVelocity) }
          catch { /* monophonic retrigger race — safe to drop */ }
        }
      }

      // Fast-path: default articulation skips the transform. An 808 always takes
      // it unless the user chose an articulation: its slides are written into the
      // phrase, and the synth bass's default ornament (a note two semitones below,
      // before every hit) both skipped them and stepped out of key.
      if (this.currentArticulationId === DEFAULT_ARTICULATION_ID
        || (this.use808Active && !this.articulationOverridden)) {
        const glideSec = event.glideMs ? event.glideMs / 1000 : this.glideRate
        const slideAtSec = event.slideAt16ths === undefined
          ? durSec * 0.5
          : event.slideAt16ths * 15 / (Tone.getTransport().bpm.value || 90)
        if (event.slideSemitones) {
          emitNote({ role: 'bass', time: Math.max(0, scheduledTime) + slideAtSec, dur: Math.max(0.05, durSec - slideAtSec), midi: emitMidi + event.slideSemitones, vel: pocketVelocity, voice: this.currentVoiceId(), ...(slides808 ? { slide: { sec: glideSec } } : {}) })
        }
        if (voice instanceof Real808BassSampler) {
          voice.triggerAttackRelease(playableNote, event.dur, Math.max(0, scheduledTime), pocketVelocity, {
            legato: event.legato,
            glideSec,
            ...(event.slideSemitones ? { bend: { atSec: slideAtSec, semitones: event.slideSemitones } } : {}),
            // A written phrase says where it slides; everything else uses the style's portamento.
            ...(event.glideMs !== undefined ? { portamentoSec: 0 } : {}),
          })
          return
        }
        if (voice instanceof Tone.MonoSynth && event.glideMs !== undefined) {
          voice.portamento = glideSec
        }
        const isOverlap = lastNoteEndTime > 0 && scheduledTime < lastNoteEndTime
        const written = event.glideMs !== undefined && this.use808Active
        if ((written ? event.legato : isOverlap) && lastNoteFreq > 0 && voice instanceof Tone.MonoSynth && glideSec > 0) {
          // Slide the frequency using Tone's audio-rate scheduling (smooth glide, no envelope retrigger)
          voice.frequency.cancelScheduledValues(scheduledTime)
          voice.frequency.setValueAtTime(lastNoteFreq, scheduledTime)
          voice.frequency.rampTo(noteFreq, glideSec, scheduledTime)
        } else {
          // Normal attack
          voice.triggerAttackRelease(playableNote, event.dur, Math.max(0, scheduledTime), pocketVelocity)
        }

        // Bend the held note to its second pitch over glideMs
        if (event.slideSemitones && voice instanceof Tone.MonoSynth) {
          const bendStart = Math.max(0, scheduledTime + slideAtSec)
          const targetFreq = noteFreq * Math.pow(2, event.slideSemitones / 12)
          const bendDur = Math.max(0.04, glideSec)
          voice.frequency.setValueAtTime(noteFreq, bendStart)
          voice.frequency.exponentialRampTo(targetFreq, bendDur, bendStart)
        }

        lastNoteEndTime = scheduledTime + durSec
        lastNoteFreq = noteFreq
        return
      }

      const isDownbeat = sixteenthPos % 4 === 0

      const artCtx: ArticulationContext = {
        tempo: Tone.getTransport().bpm.value || 90,
        energy: Math.max(0, Math.min(1, pocketVelocity)),
        isDownbeat,
        sixteenthPos,
      }

      const scheduled = applyArticulation(
        this.currentArticulationId,
        playableNote,
        event.dur,
        pocketVelocity,
        artCtx
      )
      for (const n of scheduled) {
        // Clamp to ≥0 — a float-negative time throws Tone's "[0, Infinity]".
        const t = Math.max(0, scheduledTime + n.timeOffset)
        // Articulations can emit notes with equal/decreasing times; on the
        // monophonic synth Tone throws "Start time must be strictly greater
        // than previous start time". Dropping the collision is correct — a
        // mono voice can't sound both — same precedent as the subSynth above.
        try { voice.triggerAttackRelease(n.note, n.duration, t, n.velocity) }
        catch { /* monophonic retrigger collision — safe to drop */ }
      }
    }, events)

    this.part.loop      = true
    this.part.loopEnd   = `${BASS_LOOP_BARS}m`
    this.markPartEvents(this.part, events)
    // Phase-aligned: continue the 4-bar pattern from the current musical bar
    // instead of restarting at bar 0 on every chord-change rebuild.
    this.part.start(startAt, livePartStartOffset(startAt, 4))
    this.hasStartedPlayback = true
    return true
  }

  /**
   * CSBL rhythm override. A CSBL bass pattern ("b--b-b--") says WHEN, never what
   * pitch — the Conductor stays the only source of harmony, so the pitch is filled
   * from rootMidi here at build time. That is what keeps the language a front end
   * instead of a second harmonic authority (CSBL spec 13.6).
   */
  private csblRhythm: Array<{ time: string; velocity: number; sustain?: boolean; glide?: boolean }> | null = null

  setCsblRhythm(hits: Array<{ time: string; velocity: number; sustain?: boolean; glide?: boolean }> | null): void {
    this.csblRhythm = hits && hits.length ? hits : null
    if (this.lastOutputGain > 0) this.rebuildPart()
  }

  hasCsblRhythm(): boolean { return this.csblRhythm !== null }

  private generateNotes(physics: PhysicsState): ScheduledNote[] {
    // CSBL owns the rhythm when a pattern is auditioning; the Conductor still owns
    // the note. A sustained step ('~') doubles the note length rather than adding a
    // hit, which is the sustain semantics the compiler records.
    if (this.csblRhythm) {
      const root = midiToNote(this.rootMidi)
      return this.csblRhythm.map((h) => ({
        pitch: root,
        duration: h.sustain ? '4n' : '8n',
        velocity: h.velocity,
        time: h.time,
      }))
    }

    // getPortamentoTime IS the authority on who glides — it returns hand-tuned
    // times for Slide808 (0.12), WestCoast (0.04) and Phonk (0.08), and 0 for
    // everything else via its default branch. shouldEnableSlide only ever returned
    // true for Slide808, so gating on it forced WestCoast's and Phonk's tuned
    // values to zero: two behaviours had a slide time that was computed and thrown
    // away, and a g-funk bass could never do the thing that defines g-funk bass.
    // Trust the table; the zeros are already in it.
    const portTime = getPortamentoTime(this.currentBehavior)
    if (this.use808Active && this.real808Sampler?.isLoaded()) {
      this.real808Sampler.setPortamento(portTime)
    } else if (!this.isCurrentVoiceSampler) {
      try {
        (this.synth as Tone.MonoSynth).portamento = portTime
      } catch { /* */ }
    }

    // The bass stays improviser-driven by design: it HITS when harmony holds
    // and WALKS when it moves (chord-movement driven), so it is not one of the
    // Claude-composed score seats — no bassNotes path here on purpose.
    if (this.freeplayEnabled) {
      // Keyed on the section's lock/pass as well as its name: the same drop
      // coming round again must answer the first one, not replay it.
      const seed = hashString(sectionMotifKey(
        'bass', this.currentSectionName, this.currentSectionVariant, this.currentSubGenre ?? 'none',
      ))
      return buildFreeplayBassNotes({
        rootMidi: this.rootMidi,
        nextRootMidi: this.nextBassRoot(),
        chordIntervals: this.chordIntervals,
        bars: 4,
        swing: getBassSwing(),
        subGenre: (this.currentSubGenre ?? 'boom-bap') as string,
        energy: physics.density,
        density: physics.density,
        sectionName: this.currentSectionName,
        motifSeed: seed,
        kickTimes16ths: this.kickAnchors,
        // LOCKED LOOP (2026-07-11): the seed is a pure function of the SECTION —
        // no per-rebuild counter. Rebuilds fire constantly (every chord change,
        // every state transition), and an incrementing counter meant each one
        // re-rolled the bassline into different notes. That was the drift: a beat
        // that sounds right, then quietly rewrites itself out from under you.
        // Same section => byte-identical line, every cycle. The SECTION is the
        // unit of change, not the bar.
        rng: mulberry32(seed + getSessionSalt()),
      })
    }

    return buildBassNotes(this.currentBehavior, this.rootMidi, physics.density)
  }

  /** Freeplay on/off. Rebuild immediately so the switch is audible. */
  setFreeplay(enabled: boolean): void {
    if (this.freeplayEnabled === enabled) return
    this.freeplayEnabled = enabled
    if (this.lastOutputGain > 0) this.rebuildPart()
  }

  /** Kick onset slots (absolute 16ths, 0..63) from the current drum pattern. */
  setKickAnchors(slots: number[]): void {
    this.kickAnchors = slots
  }

  private startSubBassRise(): void {
    this.stopPart()
    const subMidi = Math.max(28, this.rootMidi - 12)
    const subRoot = Tone.Frequency(subMidi, 'midi').toNote()

    if (this.use808Active && this.real808Sampler?.isLoaded()) {
      this.real808Sampler.triggerAttackRelease(subRoot, '2m', Tone.now(), 0.01)
    } else if (!this.isCurrentVoiceSampler) {
      (this.synth as Tone.MonoSynth).triggerAttack(subRoot, Tone.now(), 0.01)
      this.synth.volume.rampTo(-14, 2)
    } else {
       // Samplers do not support sustained infinite attacks well, use a long dummy note
       this.synth.triggerAttackRelease(subRoot, '2m', Tone.now(), 0.01)
       this.synth.volume.rampTo(-8, 2)
    }
  }

  /** Public so the orchestrator can hard-cut the part on a live preset swap
   *  (see GeneratorOrchestrator.cutActivePartsForSwap). Otherwise internal. */
  stopPart(): void {
    this.silenceRetiringParts()
    this.part = retirePart(this.part)

    try {
      this.synth.volume.cancelScheduledValues(Tone.now())
      if (this.synth instanceof Tone.MonoSynth) {
        this.synth.triggerRelease()
      } else {
        this.synth.releaseAll()
      }
    } catch { /* */ }
  }

  /** Jump to a section level exactly at `time`. The usual 0.35 s ramp starts
   *  whenever the next frame comes, which left the 1 of a drop without its 808. */
  applyArrangementMultiplierAt(multiplier: number, time: number): void {
    this.applyArrangementMultiplier(multiplier)
    this.setOutputLevel(this.activityLevel, 0.02, time)
  }

  /** The last hit of the beat: the home root, held. */
  playLastHit(time: number, dur: string): void {
    if (this._loopMode || !this.playEvent) return
    this.applyArrangementMultiplierAt(1, time)
    this.playEvent(time, { time: '0:0:0', note: Tone.Frequency(this.currentBassRoot(), 'midi').toNote(), dur, vel: 0.9, microShift: 0 })
  }

  /** The new section's line starts at the next bar line, with the drums; waiting
   *  for the next chord to rebuild kept the old line playing for two more bars. */
  override setSectionName(name: string, variant = ''): void {
    const changed = name !== this.currentSectionName || variant !== this.currentSectionVariant
    super.setSectionName(name, variant)
    if (changed) { this.conductorChordDirty = true; this.sectionPending = true }
  }

  private setOutputLevel(level: number, rampSec = 0.35, time?: number): void {
    const shaped = level * this.arrangementMultiplier * this.volumeMultiplier
    const db = shaped <= 0 ? -Infinity : 20 * Math.log10(Math.max(0.0001, shaped))
    const linear = db === -Infinity ? 0 : Math.pow(10, db / 20)
    if (Math.abs(linear - this.lastOutputGain) < 0.008) return
    this.lastOutputGain = linear
    // rampTo carries on from a ramp in progress; cancelling first would discard it.
    this.output.gain.rampTo(linear, rampSec, time)
  }

  /** Check if the current voice is ready for note scheduling.
   *  MonoSynth (isCurrentVoiceSampler=false) is always ready.
   *  CDN Sampler returns true only after its samples finish loading. */
  private isSamplerReady(): boolean {
    if (!this.isCurrentVoiceSampler) return true  // MonoSynth is always ready
    return (this.synth as LoadableSampler).isLoaded === true
  }

  /** Return the best available bass voice: real 808 sampler > loaded sampler > synth > fallback. */
  private getActiveVoice(): Tone.MonoSynth | LoadableSampler | Real808BassSampler {
    if (this.use808Active && this.real808Sampler?.isLoaded()) return this.real808Sampler
    if (this.isSamplerReady()) return this.synth
    if (this.held.voice) return this.held.voice
    // Still on its way: a missing note is better than the wrong instrument.
    if (!(this.synth as LoadableSampler).gaveUp) return this.fallbackSynth
    // Longer than any bass note (two bars at 60 BPM is 8 s).
    this.fallbackGate.open(Tone.now() + 12)
    return this.fallbackSynth
  }

  dispose(): void {
    this.disposeLoopPlayback()
    this.stopPart()
    if (this.unsubscribeConductor) {
      this.unsubscribeConductor()
      this.unsubscribeConductor = null
    }
    this.held.letGo(true)
    this.lfo.dispose()
    this.lfoGain.dispose()
    this.synth.dispose()
    this.fallbackGate.dispose()
    this.subGate.dispose()
    this.fallbackSynth.dispose()
    this.disposeReal808Sampler()
    this.subSynth.dispose()
    this.subGain.dispose()
    this.filter.dispose()
    this.monoSub.dispose()
    this.compressor.dispose()
    this.distortion.dispose()
    this.output.dispose()
  }
}
