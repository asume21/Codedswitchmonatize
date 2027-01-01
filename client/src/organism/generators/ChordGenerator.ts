// Section 04 — Chord Generator
//
// 5th generator in the Organism — plays chord progressions using pad/keys
// synth voices. Picks from the 176-progression bank based on mood×mode matching.
// Broadcasts the current chord so Bass and Melody can target chord tones.

import * as Tone from 'tone'
import { buildFreeplayCompPlan } from './freeplay/ChordImproviser'
import { keepWholeChord, tonesOf } from './freeplay/rapComp'
import { hashString, mulberry32, getSessionSalt, swungTime, sectionMotifKey, placeOf } from './freeplay/utils'
import { slotsToDur, compVoicingForHit } from './freeplay/score'
import { logPart } from './partLog'
import { shiftChord } from './shiftChord'
import type { LoopClip } from '@shared/loopPack'
import { GeneratorBase }  from './GeneratorBase'
import { HeldVoice } from './HeldVoice'
import { VoiceGate } from './VoiceGate'
import { GeneratorName }  from './types'
import type { PhysicsState }  from '../physics/types'
import { OrganismMode }       from '../physics/types'
import type { OrganismState } from '../state/types'
import { OState }             from '../state/types'
import { type ChordEvent } from './patterns/ChordProgressionBank'
import { getConductor } from '../conductor/Conductor'
import { voiceChordHit } from './melody/chordFiguration'
import { createSoundfontSampler, createMultisampleSampler, createStandIn, type LoadableSampler } from '../instruments/SamplerUtils'
import { getRealInstrumentNotes } from '../instruments/realInstruments'
import { getTechnique, DEFAULT_TECHNIQUE_ID, defaultTechniqueForMode } from '../techniques/library'
import type { TechniqueContext } from '../techniques/types'
import { DEFAULT_HAT_AMOUNT } from './freeplay/hatAmount'
import { setPartAmount, sixteenthsOf } from './freeplay/partAmount'
import { DEFAULT_NOTE_LENGTH, setNoteLength } from './freeplay/noteLength'
import { getLivePartStart, getSongStartBar, livePartStartOffset, quantizeGridTime, ticksFromTransportTime } from './CompositionClock'
import { getBeatSet, getStyleTake } from './rap/rapStyles'
import { getProducerArrangementSlot } from '../state/ProducerArrangement'
import { applyGroovePocket, buildHumanizeTemplate } from './groove'
import { retirePart } from './partLifecycle'
import { emitNote } from '../performance/performanceStream'
import {
  conformChordToInstrument,
  midiToNote,
  noteToMidi,
  selectInstrumentPerformer,
  type InstrumentPerformerId,
  type InstrumentPerformerProfile,
} from '../performers'

/** Keep accompaniment out of a featured lead's register and reduce masking. */
export function pocketChordBelowLead(notes: Array<string | number>): string[] {
  if (notes.length === 0) return []
  const numeric = [...new Set(notes.map(noteToMidi).filter((m): m is number => m !== null && Number.isFinite(m)).map((m) => {
    let midi = Math.round(m)
    while (midi > 67) midi -= 12
    while (midi < 43) midi += 12
    return midi
  }))].sort((a, b) => a - b)
  const selected = numeric.length <= 3
    ? numeric
    : [numeric[0], numeric[Math.floor((numeric.length - 1) / 2)], numeric[numeric.length - 1]]
  return selected.map(midiToNote)
}

export enum ChordBehavior {
  Silent  = 'silent',    // Dormant / Awakening — no chords
  Pad     = 'pad',       // Breathing — long sustained chords (whole notes)
  Rhythm  = 'rhythm',    // Flow — rhythmic chord hits (half/quarter notes)
  Stab    = 'stab',      // High energy — short staccato stabs
}

// Fallback only — the orchestrator pushes the sub-genre swing (the band's
// single groove source) via setSwing() on start and every sub-genre change.
// Scaled to the same musical range as DrumPatternLibrary's SWING table.
const MODE_SWING: Record<string, number> = {
  heat: 0.10, gravel: 0.11, smoke: 0.28, ice: 0.24, glow: 0.19,
}

// Chords live an octave below the lead — octave 3 voicings (C3–G4) are the
// hip-hop/R&B register. That register now lives in the Conductor's voicing
// engine (conductor/voicing.ts), which ChordGenerator reads via currentVoicing().
export class ChordGenerator extends GeneratorBase {
  /** The performer's real multisample when it has one, else its sampler preset. */
  protected currentVoiceId(): string | undefined {
    return this.currentPerformer?.realInstrument ?? this.currentPerformer?.samplerPreset
  }

  readonly output: Tone.Gain

  private synth:   Tone.PolySynth | LoadableSampler
  // Fallback synth — always available for instant playback while CDN samplers load
  private fallbackSynth: Tone.PolySynth
  // Unplugged once the sampler has loaded: its idle FM voices keep running.
  private fallbackGate: VoiceGate
  private chorus:  Tone.Chorus
  private reverb:  Tone.Reverb
  private dryBus:  Tone.Gain
  private reverbSend: Tone.Gain
  private reverbReturnHP: Tone.BiquadFilter
  private part:    Tone.Part | null = null
  private hasStartedPlayback: boolean = false

  // Musical state — Phase 4: Conductor owns the progression and chord index.
  // ChordGenerator is a performer: reads conductor.currentChord() at render
  // time and rebuilds its Part on every chord-change event (dirty-flag pattern,
  // matches Bass/Melody). It no longer picks, rotates, or locks progressions.
  private currentBehavior:    ChordBehavior = ChordBehavior.Silent
  private rootPitchClass:     number = 0     // synced from ScaleSnapEngine
  private currentMode:        string = 'glow'
  private conductorChordDirty: boolean = false
  private unsubscribeConductor: (() => void) | null = null
  // Tracks the last progression-replacement we rendered. Compared against
  // conductor.getProgressionVersion() on each chord-change event to decide
  // whether the Part actually needs a rebuild (vs. a benign advance).
  private lastProgressionVersion: number = -1
  private currentSwing:       number = 0.35
  private currentPerformer:   InstrumentPerformerProfile | null = null
  private explicitPerformerId: InstrumentPerformerId | null = null
  private leadPocketed: boolean = false
  private lastPerformerEnergy: number = 0.5
  // Section technique override — controls playing style per arrangement section.
  // null = fall back to mode default. User's explicit override (techniqueOverridden) wins.
  private sectionTechniqueId: string | null = null

  // Reactive state
  private volumeMultiplier: number = 1.0

  // Active technique — controls how chord notes are distributed over time.
  // Defaults to block-chord (simultaneous notes) for backward compatibility.
  private currentTechniqueId: string = DEFAULT_TECHNIQUE_ID

  // ── Freeplay (spec 2026-07-02) ── comp plans instead of a fixed technique.
  private freeplayEnabled = true

  // Kick onset slots from the current drum pattern (absolute 16ths), pushed by
  // the orchestrator after every drum rebuild — same channel the bass uses.
  // Freeplay comping reads these to sit in the pockets BETWEEN the kicks.
  private kickAnchors: number[] = []
  private groovePocket: number[] = Array(16).fill(0)
  /** This player's own hand — see buildHumanizeTemplate. The groove pocket is
   *  the DRUMMER's feel, shared by the band; this is the keys player's. */
  private human = buildHumanizeTemplate('chord-hand')

  setKickAnchors(slots: number[]): void {
    this.kickAnchors = [...slots]
  }

  setGroovePocket(pocket: number[]): void { this.groovePocket = [...pocket] }

  // Per-bar slots (0..15) the melody occupies, pushed by the orchestrator
  // before every chord rebuild — the comp dodges the lead like it dodges
  // the kick (preference, not rule: see ChordImproviser).
  private leadBusySlots: number[] = []

  setLeadBusySlots(slots: number[]): void {
    this.leadBusySlots = [...slots]
  }

  // Tracks whether the technique was explicitly set by a warm-up phrase or
  // external caller. When false, mode changes auto-update the technique to
  // the new mode's default (e.g. heat → guitar-muted-stab). When true, the
  // user/warmup intent is preserved across mode drift.
  private techniqueOverridden: boolean = false
  // Remember the last mode we saw, so we only re-apply defaults on actual change
  private lastModeForTechnique: string | null = null

  /**
   * Change the active playing technique (rebuilds the Part on next tick).
   * Explicit calls mark the technique as "overridden" — mode changes will
   * no longer auto-swap it. Pass markAsOverride=false for mode-driven defaults.
   */
  setTechnique(techniqueId: string, markAsOverride: boolean = true): void {
    if (!getTechnique(techniqueId)) {
      console.warn(`[ChordGenerator] Unknown technique: ${techniqueId}`)
      return
    }
    // Automatic callers (reactive style shifts, section style presets) must
    // not stomp an explicit user pick — the UI dropdown "snapping back".
    if (!markAsOverride && this.techniqueOverridden) return
    if (markAsOverride) this.techniqueOverridden = true
    if (this.currentTechniqueId === techniqueId) return
    this.currentTechniqueId = techniqueId
    // COALESCED (§14, 2026-08-05). This used to rebuild IMMEDIATELY and set
    // lastRebuildTime = -Infinity to bypass the 900ms throttle. At a section
    // change that produced TWO rebuilds targeting the SAME boundary — measured
    // live: `setTechnique` then `conductorChordDirty`, both startAt 11520i. The
    // first built a full comp plan from the OUTGOING progression and was
    // disposed before it ever sounded: a wasted dispose/create burst on the
    // thread that schedules notes, once per section change.
    // Marking dirty lets processFrame do ONE rebuild with the final state.
    this.conductorChordDirty = true
  }

  /** Freeplay on/off. Entering freeplay resets to the default (humanised
   *  block) renderer so a stale technique doesn't restyle the comp plan. */
  setFreeplay(enabled: boolean): void {
    if (this.freeplayEnabled === enabled) return
    this.freeplayEnabled = enabled
    if (enabled) this.currentTechniqueId = DEFAULT_TECHNIQUE_ID
    this.rebuildPart('setFreeplay')
  }

  /**
   * Clear the override flag so mode changes can auto-select a default technique.
   * Called when leaving Dormant / starting fresh.
   */
  resetTechniqueOverride(): void {
    this.techniqueOverridden = false
    this.lastModeForTechnique = null
  }

  getTechnique(): string {
    return this.currentTechniqueId
  }

  setPerformerEnergy(energy: number): void {
    this.lastPerformerEnergy = energy
  }

  // Set by the orchestrator on every sub-genre change so chords swing by the
  // SAME amount as the drum pattern (one band, one pocket).
  private subGenreSwing: number | null = null

  setSwing(amount: number): void {
    this.subGenreSwing = Math.max(0, Math.min(1, amount))
  }

  setInstrumentPerformer(instrumentId: InstrumentPerformerId | null): void {
    this.explicitPerformerId = instrumentId
    // An explicit user pick must beat the keys-style multisample lock —
    // otherwise applyVoice() early-returns and the CHORDS instrument dropdown
    // silently does nothing on most presets (every keys style locks the
    // e-piano via setMultisampleInstrument).
    if (instrumentId) this.multisampleActive = false
    this.applyVoice(this.currentMode)
    this.rebuildPart('setInstrument')
  }

  /** Re-cast the comping instrument (e.g. the style changed); keeps an explicit pick. */
  refreshPerformer(): void {
    this.applyVoice(this.currentMode)
  }

  setLeadPocketed(enabled: boolean): void {
    if (this.leadPocketed === enabled) return
    this.leadPocketed = enabled
    this.conductorChordDirty = true
  }

  /** Who is playing this seat right now (preset pick, user pick or router pick). */
  getPerformerId(): InstrumentPerformerProfile['id'] | null {
    return this.currentPerformer?.id ?? null
  }

  getVoiceDebug(): Record<string, unknown> {
    return {
      performerId: this.currentPerformer?.id ?? null,
      performerName: this.currentPerformer?.name ?? null,
      voiceKey: this.multisampleActive
        ? 'multisample'
        : this.currentPerformer?.realInstrument ?? this.currentPerformer?.samplerPreset ?? 'fallback-synth',
      samplerLoaded: this.isSamplerReady(),
      source: this.multisampleActive
        ? 'multisample'
        : this.currentPerformer?.realInstrument
          ? 'real-instrument'
          : this.currentPerformer?.samplerPreset
            ? 'soundfont'
            : 'synth',
      explicit: this.explicitPerformerId !== null,
      leadPocketed: this.leadPocketed,
    }
  }

  // When true, a real multisample instrument owns the chord voice and applyVoice
  // (performer/soundfont) is suppressed so it isn't overwritten on rebuilds.
  private multisampleActive = false

  /**
   * Swap the chord voice to a real note-mapped multisample instrument (e.g. a
   * Soulful Keys e-piano for keys styles), so the organism comps the harmony with
   * a real recorded instrument. Pass null to revert to the performer/soundfont.
   */
  setMultisampleInstrument(noteUrls: Record<string, string> | null): void {
    if (!noteUrls) {
      if (!this.multisampleActive) return
      this.multisampleActive = false
      this.applyVoice(this.currentMode)   // rebuild the performer voice
      return
    }

    this.takeOver(createMultisampleSampler(noteUrls, { attack: 0.01, release: 0.6 }, -8))
    this.multisampleActive = true
  }

  private lastOutputGain:   number = 0

  // ─── Dynamic Global Voices ──────────────────────────────────
  private static readonly GLOBAL_VOICES: Array<{
    name: string; type: 'FM' | 'Synth' | 'Sampler'; options: any; presetId?: string
    volume: number; chorusWet: number; reverbDecay: number
    modes: string[] // which modes this instrument heavily favors
  }> = [
    // Trap / Heat
    { name: 'Dark Pad', type: 'Synth', options: {
      oscillator: { type: 'fatsawtooth', spread: 20 },
      envelope: { attack: 0.4, decay: 0.8, sustain: 0.6, release: 1.5 },
    }, volume: -16, chorusWet: 0.3, reverbDecay: 1.5, modes: ['heat', 'gravel'] },
    { name: 'Brass Synth', type: 'Synth', options: {
      oscillator: { type: 'sawtooth' },
      envelope: { attack: 0.08, decay: 0.3, sustain: 0.75, release: 0.25 },
    }, volume: -14, chorusWet: 0.1, reverbDecay: 0.8, modes: ['heat'] },

    // Boom Bap / Gravel
    { name: 'Jazz Horns', type: 'Sampler', presetId: 'trumpet', options: {
      envelope: { attack: 0.05, release: 0.3 }
    }, volume: -12, chorusWet: 0.2, reverbDecay: 1.0, modes: ['gravel'] },

    // Neo-Soul / Smoke
    { name: 'Warm Rhodes', type: 'Sampler', presetId: 'electric_piano_1', options: {
      envelope: { attack: 0.005, release: 0.8 }
    }, volume: -8, chorusWet: 0.45, reverbDecay: 1.5, modes: ['smoke', 'gravel'] },

    // Cloud Rap / Ice
    { name: 'Choir Aahs', type: 'Sampler', presetId: 'choir_aahs', options: {
      envelope: { attack: 0.3, release: 1.5 }
    }, volume: -8, chorusWet: 0.5, reverbDecay: 2.5, modes: ['ice'] },
    { name: 'Harp', type: 'Sampler', presetId: 'orchestral_harp', options: {
      envelope: { attack: 0.01, release: 1.5 }
    }, volume: -5, chorusWet: 0.55, reverbDecay: 3.0, modes: ['ice'] },

    // R&B / Glow
    { name: 'Acoustic Piano', type: 'Sampler', presetId: 'acoustic_grand_piano', options: {
      envelope: { attack: 0.005, release: 1.5 }
    }, volume: -8, chorusWet: 0.3, reverbDecay: 1.5, modes: ['glow', 'smoke'] },
    { name: 'String Ensemble', type: 'Sampler', presetId: 'string_ensemble_1', options: {
      envelope: { attack: 0.4, release: 1.5 }
    }, volume: -6, chorusWet: 0.4, reverbDecay: 2.0, modes: ['glow'] },

    // Guitars — fingerpicked, funk chunks, trap rock
    { name: 'Nylon Guitar', type: 'Sampler', presetId: 'acoustic_guitar_nylon', options: {
      envelope: { attack: 0.005, release: 0.6 }
    }, volume: -8, chorusWet: 0.15, reverbDecay: 1.2, modes: ['ice', 'glow', 'smoke'] },
    { name: 'Clean Guitar', type: 'Sampler', presetId: 'electric_guitar_clean', options: {
      envelope: { attack: 0.005, release: 0.4 }
    }, volume: -10, chorusWet: 0.2, reverbDecay: 0.8, modes: ['smoke', 'glow', 'gravel'] },
    { name: 'Distortion Guitar', type: 'Sampler', presetId: 'distortion_guitar', options: {
      envelope: { attack: 0.005, release: 0.3 }
    }, volume: -14, chorusWet: 0.1, reverbDecay: 0.6, modes: ['heat', 'gravel'] },

    // Bowed low strings — warm chord bed, jazz / cinematic
    { name: 'Cello', type: 'Sampler', presetId: 'cello', options: {
      envelope: { attack: 0.15, release: 1.2 }
    }, volume: -6, chorusWet: 0.2, reverbDecay: 2.0, modes: ['smoke', 'gravel', 'glow'] },

    // Mallet — boom-bap / Madlib aesthetic, lo-fi stabs
    { name: 'Vibraphone', type: 'Sampler', presetId: 'vibraphone', options: {
      envelope: { attack: 0.005, release: 1.5 }
    }, volume: -8, chorusWet: 0.3, reverbDecay: 2.0, modes: ['smoke', 'ice'] },
    { name: 'Marimba', type: 'Sampler', presetId: 'marimba', options: {
      envelope: { attack: 0.005, release: 0.6 }
    }, volume: -7, chorusWet: 0.2, reverbDecay: 1.2, modes: ['ice', 'smoke'] },

    // Tenor brass — section pads, low/warm horns
    { name: 'Trombone Section', type: 'Sampler', presetId: 'trombone', options: {
      envelope: { attack: 0.06, release: 0.4 }
    }, volume: -11, chorusWet: 0.15, reverbDecay: 1.0, modes: ['gravel', 'heat'] },
    { name: 'French Horn', type: 'Sampler', presetId: 'french_horn', options: {
      envelope: { attack: 0.1, release: 0.8 }
    }, volume: -9, chorusWet: 0.2, reverbDecay: 1.5, modes: ['glow', 'smoke'] },

    // Exotic / sample-flip flavor
    { name: 'Sitar', type: 'Sampler', presetId: 'sitar', options: {
      envelope: { attack: 0.005, release: 1.0 }
    }, volume: -8, chorusWet: 0.4, reverbDecay: 1.8, modes: ['ice', 'smoke'] },
  ]

  constructor() {
    super(GeneratorName.Chord)

    this.output = new Tone.Gain(1)

    this.synth = this.buildDefaultSynth()
    this.fallbackSynth = this.buildDefaultSynth()

    // FX chain: synth → chorus → dry bus → output
    //                           → reverb send → reverb → HP → output
    this.chorus = new Tone.Chorus({ frequency: 0.8, delayTime: 4, depth: 0.5, wet: 0.35 })
    // DEPTH (2026-07-12) — reverb is not an effect, it is DISTANCE. Every part
    // sat at the same distance, so they all competed on one plane and the mix
    // read as flat and cluttered. The band is now staged front-to-back:
    //   drums / bass  — dry, in your face (no send at all)
    //   melody        — a touch of air
    //   chords        — set back behind the rhythm section   ← this
    //   pads          — furthest back, holding the room (TextureGenerator)
    // Loud/quiet is volume; near/far is the third dimension, and it is how parts
    // stack without fighting.
    this.dryBus = new Tone.Gain(0.72)
    this.reverbSend = new Tone.Gain(0.24)
    // CPU (2026-08-04): decay 1.5 -> 0.9 — see TextureGenerator.padReverb for the
    // measured stall numbers. Convolution cost tracks IR length.
    this.reverb = new Tone.Reverb({ decay: 0.9, wet: 1.0 })
    this.reverbReturnHP = new Tone.BiquadFilter({ type: 'highpass', frequency: 250 })

    this.synth.connect(this.chorus)
    this.fallbackGate = new VoiceGate(this.fallbackSynth, this.chorus)
    this.chorus.connect(this.dryBus)
    this.chorus.connect(this.reverbSend)
    this.dryBus.connect(this.output)
    this.reverbSend.connect(this.reverb)
    this.reverb.connect(this.reverbReturnHP)
    this.reverbReturnHP.connect(this.output)

    this.chorus.start()
    this.setOutputLevel(0)

    // Phase 4 — listen to Conductor for chord-change events. The Orchestrator
    // calls conductor.advanceChord() on every bar tick and pickNewProgression()
    // on section change. We just set a dirty flag; the actual Part rebuild
    // happens on the next processFrame so we're never building Tone.Parts
    // inside the audio-thread callback that fired the listener (the bug that
    // killed Phase 4 attempt ea4e43e).
    this.unsubscribeConductor = getConductor().onChordChange(() => {
      this.conductorChordDirty = true
    })
  }

  setReverbSendAmount(amount01: number): void {
    const clamped = Math.max(0, Math.min(1, Number.isFinite(amount01) ? amount01 : 0.3))
    // 0.3 is the design default → unity over tuned default 0.24
    const target = Math.min(0.85, 0.24 * (clamped / 0.3))
    this.reverbSend.gain.rampTo(target, 0.05)
  }

  private buildDefaultSynth(): Tone.PolySynth {
    // 10 voices: 4-note chord × 1.5s release × overlap into next chord = up to
    // 12 simultaneous voices in the worst case. 10 is enough for rolled chords
    // without the 32-operator CPU cost of 16-voice polyphony.
    return new Tone.PolySynth(Tone.FMSynth, {
      maxPolyphony: 10,
      harmonicity: 2,
      modulationIndex: 0.8,
      oscillator:    { type: 'sine' },
      modulation:    { type: 'triangle' },
      envelope:      { attack: 0.3, decay: 1.0, sustain: 0.5, release: 2.0 },
      modulationEnvelope: { attack: 0.1, decay: 0.5, sustain: 0.3, release: 1.5 },
    } as any)
  }

  processFrame(physics: PhysicsState, organism: OrganismState): void {
    if (this._loopMode) return
    this.currentMode = physics.mode.toString()
    // Sub-genre swing (pushed by the orchestrator, matches the DRUM grid) wins;
    // the mode table is only the fallback before the first sub-genre sync.
    this.currentSwing = this.subGenreSwing ?? MODE_SWING[this.currentMode] ?? 0.35

    // Technique priority (highest → lowest):
    //   1. User explicit override (techniqueOverridden=true) — never touched here
    //   2. Section technique (sectionTechniqueId) — arrangement automation
    //   3. Mode default — fires only on mode change when no section override
    if (!this.freeplayEnabled && !this.techniqueOverridden) {
      if (this.sectionTechniqueId !== null) {
        if (this.currentTechniqueId !== this.sectionTechniqueId) {
          this.setTechnique(this.sectionTechniqueId, /* markAsOverride */ false)
        }
      } else if (this.currentMode !== this.lastModeForTechnique) {
        const modeDefault = this.currentPerformer?.defaultTechnique ?? defaultTechniqueForMode(this.currentMode)
        if (modeDefault !== this.currentTechniqueId) {
          this.setTechnique(modeDefault, /* markAsOverride */ false)
        }
        this.lastModeForTechnique = this.currentMode
      }
    }

    const newBehavior = this.getChordBehavior(organism)

    if (newBehavior !== this.currentBehavior) {
      this.currentBehavior = newBehavior
      const rebuilt = this.rebuildPart('behaviorChange')
      if (rebuilt) this.conductorChordDirty = false
    } else if (this.conductorChordDirty) {
      // Conductor's chord changed (bar-tick advance OR pickNewProgression).
      // Single-bar Part architecture means we always need to rebuild — the
      // running Part loops the previous chord forever otherwise. Throttle in
      // rebuildPart keeps this from going wild at extreme BPMs.
      const rebuilt = this.rebuildPart('conductorChordDirty')
      if (rebuilt) this.conductorChordDirty = false
    }

    // Composer's role caps activity; reactive curve adds feel under the ceiling.
    const targetLevel = this.computeTargetLevel(organism) * this.roleCeiling()
    this.activityLevel += this.smoothingCoeff(150) * (targetLevel - this.activityLevel)
    this.setOutputLevel(this.activityLevel)
  }

  private enabled: boolean = true

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.reset()
  }

  onStateTransition(to: OState, physics: PhysicsState): void {
    if (!this.enabled) return
    this.currentMode = physics.mode.toString()

    if (to === OState.Dormant) {
      this.stopPart()
      this.activityLevel = 0
      this.currentBehavior = ChordBehavior.Silent
      return
    }

    if (to === OState.Awakening) {
      this.currentBehavior = ChordBehavior.Silent
      this.applyVoice(this.currentMode)
      return
    }

    if (to === OState.Breathing || to === OState.Flow) {
      this.currentBehavior = to === OState.Breathing ? ChordBehavior.Pad : ChordBehavior.Rhythm
      this.rebuildPart('stateTransition')
    }
  }

  /** The song starts over: rebuild for the next bar line. */
  restartPart(): void {
    this.conductorChordDirty = true
    this.lastRebuildTime = -Infinity
  }

  reset(): void {
    this.stopPart()
    this.activityLevel = 0
    this.currentBehavior = ChordBehavior.Silent
    this.hasStartedPlayback = false
    this.lastRebuildTime = -Infinity
    this.sectionTechniqueId = null
    this.setOutputLevel(0)
  }

  /** Phase 4: lock/unlock live on the Conductor — these forward for backward
   *  compatibility with the OrganismProvider toggle. */
  lockProgression(): void {
    getConductor().lockProgression()
  }

  unlockProgression(): void {
    getConductor().unlockProgression()
  }

  /**
   * Subscribe to chord changes. Phase 4 delegates to the Conductor — the
   * generator no longer owns its own listener list. We translate
   * ParsedChord → ChordEvent so callers using the legacy shape don't break.
   */
  onChordChange(listener: (chord: ChordEvent, rootPitchClass: number) => void): () => void {
    const conductor = getConductor()
    return conductor.onChordChange((parsed) => {
      const keyPC = conductor.getKeyPitchClass()
      const rootOffset = (((parsed.rootMidi - 60) - keyPC) % 12 + 12) % 12
      listener(
        { intervals: parsed.intervals, rootOffset, label: parsed.symbol },
        keyPC,
      )
    })
  }

  /** Translated read of the Conductor's current chord in ChordEvent shape. */
  getCurrentChord(): ChordEvent | null {
    const conductor = getConductor()
    const parsed = conductor.currentChord()
    if (!parsed) return null
    const keyPC = conductor.getKeyPitchClass()
    return {
      intervals:  parsed.intervals,
      rootOffset: (((parsed.rootMidi - 60) - keyPC) % 12 + 12) % 12,
      label:      parsed.symbol,
    }
  }

  getRootPitchClass(): number {
    return this.rootPitchClass
  }

  setRootPitchClass(pitchClass: number): void {
    this.rootPitchClass = ((pitchClass % 12) + 12) % 12
  }

  applyVolumeMultiplier(multiplier: number): void {
    this.volumeMultiplier = Math.max(0, multiplier)
    this.setOutputLevel(this.activityLevel)
  }

  /**
   * Phase 4 — delegates to the Conductor. The Orchestrator already calls
   * `conductor.pickNewProgression()` on section change, so this stays as a
   * compatibility wrapper for OrganismProvider's manual "new progression"
   * button. The dirty flag will cause our own Part to rebuild on the next
   * frame via the chord-change listener we set up in the constructor.
   */
  pickNewProgression(): void {
    getConductor().pickNewProgression()
  }

  private getChordBehavior(organism: OrganismState): ChordBehavior {
    switch (organism.current) {
      case OState.Dormant:
      case OState.Awakening:
        return ChordBehavior.Silent
      case OState.Breathing:
        return ChordBehavior.Pad
      case OState.Flow:
        return organism.flowDepth > 0.7 ? ChordBehavior.Stab : ChordBehavior.Rhythm
    }
  }

  private computeTargetLevel(organism: OrganismState): number {
    switch (organism.current) {
      case OState.Dormant:   return 0
      case OState.Awakening: return 0.05 * organism.awakeningProgress
      case OState.Breathing: return 0.45 * organism.breathingWarmth
      case OState.Flow:      return 0.65 + (0.25 * organism.flowDepth)
    }
  }

  private lastRebuildTime: number = -Infinity
  private lastRebuildReason = 'unknown'
  /** Where the comping left hand last sat, so the root voice-leads instead of
   *  leaping by pitch class (C -> B jumped 11 semitones up). */
  private lastLeftHandRoot = 48
  private static readonly MIN_REBUILD_INTERVAL_MS = 900

  /** The Density slider (0..1, as written at the default). See partAmount.ts. */
  setPartAmount(amount: number): void {
    if (amount === this.partAmount) return
    this.partAmount = amount
    this.conductorChordDirty = true
  }
  private partAmount = DEFAULT_HAT_AMOUNT

  /** The Note length slider (0..1, as written in the middle). See noteLength.ts. */
  setNoteLength(amount: number, barsPerChord: number): void {
    if (amount === this.noteLength && barsPerChord === this.barsPerChord) return
    const heard = amount !== this.noteLength || amount > DEFAULT_NOTE_LENGTH
    this.noteLength = amount
    this.barsPerChord = barsPerChord
    if (heard) this.conductorChordDirty = true
  }
  private noteLength = DEFAULT_NOTE_LENGTH
  private barsPerChord = 2

  private rebuildPart(reason = 'unknown'): boolean {
    this.lastRebuildReason = reason
    if (this._loopMode) return false
    const now = performance.now()
    if (now - this.lastRebuildTime < ChordGenerator.MIN_REBUILD_INTERVAL_MS) return false
    this.lastRebuildTime = now

    if (this.currentBehavior === ChordBehavior.Silent) {
      this.stopPart()
      return true
    }

    // Phase 4: render a single-bar loop for the Conductor's CURRENT chord.
    // The Orchestrator advances the Conductor on every bar tick — generators
    // play the chord they're told, no internal multi-bar scheduling. This
    // keeps Pad locked to Bass and Melody (which are also chord-by-chord
    // performers) regardless of progression length. The previous multi-bar
    // render with `barsPerChord = floor(4/chordCount)` only happened to align
    // for 4-chord progressions; 2/8-chord progressions drifted by one chord
    // per bar relative to Bass.
    const conductor = getConductor()
    const parsedCurrent = conductor.currentChord()
    if (!parsedCurrent) {
      // HOLD, DON'T CUT (2026-08-05). This used to call stopPart() — part.stop()
      // with no time argument (= NOW), dispose(), and synth.releaseAll() — which
      // kills every sounding voice instantly, mid-bar, mid-phrase.
      //
      // The Conductor transiently reports no current chord while loadSection()
      // swaps sections, so a Song Mode section change hard-cut the comp in the
      // middle of a phrase. Measured live: `13:2:1.57 chord stopPart
      // {"behavior":"stab"}` between two normal boundary rebuilds — the user's
      // "it sounds like its being torn down in the middle of a phrase".
      //
      // A momentary gap in the DATA must not become a gap in the SOUND. Skip the
      // rebuild and let the running Part keep looping the last good voicing until
      // a real chord arrives — a bar of the previous harmony is far less audible
      // than silence plus a cut tail. Dormant/reset/loop-mode still stop the Part
      // through their own explicit paths.
      return false
    }
    // Part 3 V2: the Conductor owns the voicing now — voice-led, common tones
    // held — instead of ChordGenerator restacking the chord root-position. One
    // coordinated voicing for the whole band.
    this.lastProgressionVersion = conductor.getProgressionVersion()

    /** Length of the freeplay comp figure (see the plan call below for why). */
    const compBars = this.role === 'lead' ? 2 : 4
    const startAt = getLivePartStart(this.hasStartedPlayback)
    const sectionBars = this.changes && getBeatSet() >= 7 && getStyleTake() !== null ? this.sectionBarsFrom(startAt, compBars) : undefined

    interface ChordPartEvent {
      time: string
      notes: string[]
      dur: string
      vel: number
      chordIdx: number
      microShift?: number
      hitIndex?: number
      /** Only some of the chord's notes. */
      partial?: boolean
    }

    // VOICING ANATOMY (§14 part 2, 2026-08-05). The keys used to play ONLY
    // `inner` — the voice-led cluster — and `voicing().bass` had ZERO call sites
    // anywhere in the codebase. So whatever note voice-leading happened to put
    // lowest (a 3rd, a 7th) became the bottom of the chord, and no note was the
    // top. A handful of correct pitches with no hand shape: the user's "it
    // doesn't sound like a chord, it sounds like a note with no place", and then
    // "it sounds like a kid is playing them".
    //
    // A chord sounds like a chord because its notes have JOBS: the bottom says
    // WHICH chord this is, the top SINGS (it's the line the ear follows), the
    // inner voices fill and stay out of the way.
    //
    // The engine's `bass` sits at 36..47 (C2) — the 808's register, so doubling
    // it there would mud the low end. Voiced up an octave it lands at C3..B3,
    // inside the comping register, exactly where a player's left hand goes.
    const voicing = conductor.currentVoicing()
    // VOICE-LEAD THE LEFT HAND. `bass` is 36 + rootPitchClass, so it is placed by
    // pitch class, NOT by nearness: C -> B jumped the root ELEVEN semitones UP
    // when a player would step one semitone DOWN. Heard immediately as "the next
    // note is just not right — wrong octave" at the chord rollover.
    // `inner` already solves this with nearestWithPC; the left hand now does the
    // same — pick the octave of the root nearest where the hand already was,
    // kept inside C3..B3 so it anchors without entering the 808's register.
    // Anchor to a fixed centre rather than to the previous root. "Nearest to
    // last" voice-leads each move correctly but DRIFTS: C->B->A->F->G->C walked
    // 48 up to 60, and after a few more chords the left hand climbs into the
    // lead's register — the toy-keyboard sound again, just slower. A player's
    // left hand stays in one octave. Anchoring to F3 keeps every root inside
    // C3..B3 and caps any single move at a tritone, which is what a hand does.
    // Nearest octave to where the hand already was (so each move is at most a
    // tritone, never an 11-semitone leap), THEN clamped into C3..B3 so it cannot
    // drift upward over a progression. Anchoring purely to the previous root
    // walked C->B->A->F->G->C from 48 to 60 and kept climbing into the lead's
    // register; anchoring purely to a fixed centre killed the drift but put the
    // 11-semitone leap back. Nearest-then-clamp gets both.
    // The left hand must be the BOTTOM of the chord, with air under the voicing.
    // Voicing it into the comping octave (bass + 12) was wrong and made the
    // chords harsh: measured against real voicings it landed INSIDE the cluster —
    // F doubled an inner F3 in unison, G sat a whole tone ABOVE the inner F3,
    // B a tritone above it. Four of five chords had inner voices below the
    // "root". A major 2nd low in the register is one of the harshest intervals
    // there is: the user's "fingernails on a chalkboard".
    //
    // `voicing.bass` (36..47, C2) is already placed below `inner` by design.
    // Use it, and guarantee at least a minor 3rd of space under the lowest inner
    // voice so the two never collide even when voice-leading drags inner down.
    const midiNotes = this.inTwoHands(voicing)
    const noteStrings = midiNotes.map((m) => Tone.Frequency(m, 'midi').toNote())
    const topNote = midiNotes[midiNotes.length - 1]

    const events: ChordPartEvent[] = []

    // CLAUDE-COMPOSED SCORE: when the plan section carries note-level chord
    // hits, PERFORM them verbatim — a real composer wrote this rhythm. The
    // improviser below is the fallback, not the author.
    const sectionScore = conductor.getSectionScore()
    if (this.freeplayEnabled && sectionScore?.chordHits?.length) {
      for (const hit of sectionScore.chordHits) {
        const bar = Math.floor(hit.slot / 16)
        events.push({
          time: swungTime(bar, hit.slot % 16, this.currentSwing),
          notes: noteStrings,
          dur: slotsToDur(hit.durSlots),
          vel: hit.vel,
          chordIdx: 0,
        })
      }
    } else if (this.freeplayEnabled) {
      // Energy from the current behavior — the behavior resolver already maps
      // organism state to intensity, so reuse it instead of a second signal.
      const behaviorEnergy = this.currentBehavior === ChordBehavior.Pad ? 0.3
        : this.currentBehavior === ChordBehavior.Stab ? 0.85 : 0.6
      // A HOOK IS A STATEMENT, NOT A WASH. `density` drives how many hits the
      // comp plays, and a Pad behaviour asks for 0.3 — correct for a background
      // bed, far too thin for the part carrying the beat. The chord seat leads
      // by default in jam mode, so it was leading at background density: the
      // user's report was "chords is still too sparse".
      //
      // Floored only when this seat LEADS. A supporting comp keeps its 0.3 and
      // stays out of the way, which is its job.
      const energy = this.role === 'lead' ? Math.max(0.62, behaviorEnergy) : behaviorEnergy
      const score = conductor.getScoreFrame()
      // Lock/pass keyed — see BassGenerator. The comp stays byte-identical for
      // the whole section and changes only at the boundary.
      // Same evolver as the melody: the comp figure holds for several loops,
      // then varies, then returns. The user asked for it after hearing the
      // melody evolve ("maybe the chords need 4 too"). Variation rides in the
      // seed so the FIGURE changes, not just its accents.
      const seed = hashString(sectionMotifKey(
        'chord',
        this.currentSectionName,
        `${this.currentSectionVariant}:v${this.phraseVariation}`,
        score.subGenre,
      ))
      const plan = buildFreeplayCompPlan({
        rootMidi: parsedCurrent.rootMidi,
        chordIntervals: parsedCurrent.intervals ?? [0, 4, 7],
        // 4 bars gives statement -> echo -> development -> answer: four DIFFERENT
        // bars, a developing phrase. 2 bars gives statement -> development, so
        // the figure comes back around inside the chord.
        //
        // REVERSED 2026-08-17, by ear. The 4-bar plan was chosen because a 2-bar
        // loop "was still small enough to read as a style cell repeating" — but
        // when the chord seat is the HOOK, repeating is the entire job. A hook
        // is a figure you learn because you hear it twice per chord, not a
        // four-bar essay restated on schedule. The user, on the 4-bar version:
        // "it feel like sometimes the loop change is to close together", "it
        // almost sounds like a mess up", "its almost like its forced" — which is
        // what a develop-every-phrase scheme sounds like when nothing asked it
        // to develop.
        //
        // Supporting comps keep the 4-bar plan: answering in the gaps is a
        // different job, and there the development is the point.
        bars: compBars,
        swing: this.currentSwing,
        subGenre: score.subGenre,
        energy,
        density: energy,
        sectionName: this.currentSectionName,
        motifSeed: seed,
        kickTimes16ths: this.kickAnchors,
        leadBusy16ths: this.leadBusySlots,
        sectionBars,
        // Chords-as-the-hook flip: when the composer/orchestrator puts the
        // chord seat in the lead role, the comp becomes the foreground hook
        // (foreground gestures, velocity presence, owns the space).
        hookMode: this.role === 'lead',
        // LOCKED LOOP (2026-07-11) — see BassGenerator. Seed is a pure function
        // of the section, so the comp is identical every cycle. Section changes
        // the seed; nothing else does.
        rng: mulberry32(seed + getSessionSalt()),
      })
      // Comp each hit as a DIFFERENT treatment of the Conductor's voicing so a
      // held chord moves instead of stamping the identical block 8-15 times (the
      // "robotic" sound). Voice-leading between chords is untouched — this only
      // varies WITHIN the current chord's voiced tones.
      let compHit = 0
      for (const ev of plan) {
        const notes = ev.tones !== undefined
          ? tonesOf(midiNotes, ev.tones).map((m) => Tone.Frequency(m, 'midi').toNote())
          : ev.useNextVoicing
          ? conductor.nextVoicing().inner.map((m) => Tone.Frequency(m, 'midi').toNote())
          : compVoicingForHit(midiNotes, this.hitVoicing(compHit++, sectionBars?.[placeOf(ev.time).bar])).map((m) => Tone.Frequency(m, 'midi').toNote())
        events.push({ time: ev.time, notes, dur: ev.dur, vel: ev.vel, chordIdx: 0, microShift: ev.microShift, partial: ev.tones !== undefined && ev.tones !== 'all' })
      }
    } else {
      switch (this.currentBehavior) {
        case ChordBehavior.Pad: {
          events.push({ time: '0:0:0', notes: noteStrings, dur: '1m', vel: 0.55, chordIdx: 0 })
          break
        }
        case ChordBehavior.Rhythm: {
          events.push({ time: '0:0:0', notes: noteStrings, dur: '2n', vel: 0.58, chordIdx: 0 })
          events.push({ time: '0:2:0', notes: noteStrings, dur: '2n', vel: 0.48, chordIdx: 0 })
          break
        }
        case ChordBehavior.Stab: {
          // Sub 2 is the STRAIGHT eighth — 16th-note swing (the band's
          // convention, subs 1/3 delayed) never moves it. The old
          // `2 + swing` pushed every chord off-beat ~35ms late against drums
          // that play the same eighth straight: 8th-swing against a 16th-swing
          // band, a constant subtle drag on the "and" of beats 2 and 4.
          events.push({ time: '0:0:0', notes: noteStrings, dur: '8n', vel: 0.65, chordIdx: 0 })
          events.push({ time: '0:1:2', notes: noteStrings, dur: '8n', vel: 0.50, chordIdx: 0 })
          events.push({ time: '0:2:0', notes: noteStrings, dur: '8n', vel: 0.58, chordIdx: 0 })
          // Pickup to the next chord — Conductor.nextChord() makes this work
          // even though we only render one bar at a time. The pickup sits on
          // the swung last 16th (sub 3 + band swing) leading into the downbeat.
          const nextMidi = conductor.nextVoicing().inner
          const nextNotes = nextMidi.map((m) => Tone.Frequency(m, 'midi').toNote())
          events.push({ time: `0:3:${(3 + this.currentSwing).toFixed(2)}`, notes: nextNotes, dur: '16n', vel: 0.42, chordIdx: 0 })
          break
        }
      }
    }

    // Freeplay comps a 4-bar phrase cycle; authored behaviors
    // keep their original 1-bar loop.
    // The loop is exactly as long as the plan. A lead comp writes 2 bars; looping
    // it over 4 left bars 3-4 silent, so every second chord was never heard.
    const loopBars = this.freeplayEnabled ? compBars : 1

    // TANK BUILD: cap what the scheduler gets, 20 full chords' worth. Counted in notes:
    // four bars of a broken chord are 32 events but only 32 notes.
    let room = 100
    const cappedEvents = events.filter((event) => (room -= event.notes.length) >= 0)
    const written = cappedEvents.map((event) => ({ ...event, time: quantizeGridTime(event.time, loopBars) }))
    const quantizedEvents = keepWholeChord(written, setNoteLength(
      setPartAmount(written, this.partAmount, sixteenthsOf, true),
      this.noteLength, sixteenthsOf, this.barsPerChord, true,
    ), noteStrings).map((event, hitIndex) => ({ ...event, hitIndex }))


    // Seamless handoff: keep old Part playing until the new one starts.
    const transport = Tone.getTransport()
    const oldPart = this.part
    if (oldPart) {
      if (transport.state === 'started' && this.hasStartedPlayback && startAt !== 0) {
        logPart('chord', 'rebuild:seamless', { why: this.lastRebuildReason, startAt: String(startAt) })
        this.handOverPart(oldPart, startAt)
      } else {
        logPart('chord', 'rebuild:hard-cut', {
          why: this.lastRebuildReason, transport: transport.state, started: this.hasStartedPlayback, startAt: String(startAt),
        })
        // Transport "now" can float-round to ~-2e-10 right after Transport.stop();
        // Tone rejects negative times with an uncaught RangeError that aborts the
        // whole preset-swap chain. dispose() below still unschedules everything.
        try { oldPart.stop() } catch { /* negative-time rounding — dispose handles it */ }
        oldPart.dispose()
      }
    }
    this.part = null

    this.part = this.createLivePart((time, event: ChordPartEvent) => {
      // Phase 4: chord-change events come from the Conductor (driven by the
      // Orchestrator's bar tick). The audio callback no longer writes to any
      // shared state — it only renders sound.

      const timeStr = String(event.time ?? '0:0:0')
      const timeParts = timeStr.split(':')
      const timeBeat = parseFloat(timeParts[1] ?? '0')
      const timeSub  = parseFloat(timeParts[2] ?? '0')
      const sixteenthPos = Math.floor(timeBeat * 4 + timeSub) % 16
      const pocketOffset = event.microShift !== undefined
        ? event.microShift
        : applyGroovePocket(0, sixteenthPos, this.groovePocket) + (this.human.timeMs[sixteenthPos] ?? 0) / 1000

      // Touch: the seeded per-slot scale gives the hand its own dynamics, on top
      // of the small live jitter so repeated passes are not photocopies.
      // Seeded by the hit's place in the loop: a player's feel, the same each time round.
      const touch = mulberry32(hashString(`touch:${timeStr}`) + getSessionSalt())
      const vel = Math.min(1, Math.max(0.1,
        event.vel * (this.human.velScale[sixteenthPos] ?? 1) + (touch() - 0.5) * 0.05))

      // Use sampler only if fully loaded; otherwise use fallback PolySynth
      const voice = this.getActiveVoice()
      const instrumentNotes = this.currentPerformer
        ? conformChordToInstrument(event.notes, this.currentPerformer)
        : event.notes
      const playableNotes = this.inOctave(this.leadPocketed
        ? pocketChordBelowLead(instrumentNotes)
        : instrumentNotes)

      // ── Technique dispatch ─────────────────────────────────────────
      // Authored mode may redistribute a chord hit into a named technique
      // (rolled chord, Alberti, muted stab, etc.). Freeplay already owns WHEN
      // and HOW the comp hits; running another scheduler underneath it gives
      // the chord layer two competing rhythmic brains.
      const technique = getTechnique(this.currentTechniqueId)
      if (!this.freeplayEnabled && technique && this.currentTechniqueId !== DEFAULT_TECHNIQUE_ID) {
        const tempo = Tone.getTransport().bpm.value || 90
        const chordDurationSec = Tone.Time(event.dur).toSeconds()
        const ctx: TechniqueContext = {
          barIndex:         event.chordIdx,
          beatPosition:     0,
          swing:            this.currentSwing,
          energy:           Math.max(0, Math.min(1, vel)),
          mode:             this.currentMode as any,
          tempo,
          chordDurationSec,
        }
        const scheduled = technique.schedule(playableNotes, ctx)
        for (const n of scheduled) {
          const noteVel = Math.min(1, Math.max(0.05, n.velocity * vel / 0.6))
          // Clamp to ≥0: the first event of a freshly-started Part can compute
          // a float-negative absolute time (e.g. -1.6e-11), which Tone rejects
          // with "value must be within [0, Infinity]" and silences the voice.
          voice.triggerAttackRelease(n.note, n.duration, Math.max(0, time + n.timeOffset + pocketOffset), noteVel)
        }
      } else {
        // FIGURATION — voice this hit the way the INSTRUMENT would play it.
        //
        // This path used to run one identical gesture for everything: fan the
        // notes bottom-to-top over 12-24ms, always upward, always every note. A
        // guitar, a grand piano, a string section and a brass section all got
        // that same move, which is why they sounded like samples of instruments
        // rather than players. The 20-technique idiom library existed but was
        // unreachable (gated on !freeplayEnabled) because running its scheduler
        // under freeplay gave the chord layer two competing rhythmic brains.
        //
        // chordFiguration resolves that: it only decides HOW the notes of ONE
        // hit are spread — never WHEN a hit happens. Freeplay keeps owning the
        // rhythm, so there is no second rhythm engine and the anti-loop phrasing
        // is untouched. Guitar rakes (alternating down/up), piano lands two hands
        // and occasionally rolls, strings bloom together, brass stabs.
        const figured = voiceChordHit(playableNotes, {
          family: this.currentPerformer?.family,
          hitIndex: event.hitIndex ?? 0,
          rng: touch,
          midiOf: (n) => { try { return Tone.Frequency(n).toMidi() } catch { return 0 } },
        })

        for (const f of figured) {
          // VOICE BALANCE (§14 part 2): a real player leans on the top voice and
          // keeps the inner ones under it. Equal velocity across the stack is a
          // large part of why this read as "a kid playing them" — every finger
          // pressing exactly as hard as every other. Top sings, bottom anchors,
          // middle supports.
          let midi = 0
          try { midi = Tone.Frequency(f.note).toMidi() } catch { /* leave 0 */ }
          const role =
            event.notes.length === 1 ? 1.0 :                // a broken chord is one even line
            midi === topNote + this.octaves * 12 ? 1.18 :   // the line the ear follows
            midi === midiNotes[0] + this.octaves * 12 ? 1.0  :   // anchor — present, not loud
                                    0.82     // inner voices get out of the way
          const noteVel = Math.min(1.0, Math.max(0.1, vel * f.velocityScale * role))
          const schedT = Math.max(0, time + f.timeOffset + pocketOffset)
          const durSec = (() => { try { return Tone.Time(event.dur).toSeconds() } catch { return 0.5 } })()
          if (midi > 0) emitNote({ role: 'chord', time: schedT, dur: durSec, midi: Math.round(midi), vel: noteVel, voice: this.currentVoiceId() })
          voice.triggerAttackRelease(
            f.note,
            event.dur,
            schedT,
            noteVel,
          )
        }
      }
    }, quantizedEvents)

    this.part.loop = true
    this.part.loopEnd = `${loopBars}m`
    // Phase-aligned like drums/bass: the 4-bar comp phrase stays locked to the
    // band's bar count, so echo/development/answer bars keep landing where
    // they belong instead of collapsing back to the same tiny rhythm cell.
    this.part.start(startAt, livePartStartOffset(startAt, loopBars))
    this.hasStartedPlayback = true
    return true
  }

  /**
   * Called by the orchestrator on each arrangement section change.
   * Changes the chord playing TECHNIQUE to match the section's energy —
   * the chord instrument stays constant (it IS the beat's harmonic signature).
   *
   *   intro/breakdown → sustained pad (spacious, emotional, held notes)
   *   verse           → rolled chord  (gentle arpeggio, rhythmic but airy)
   *   build/drop/drop2 → mode default (punchy stab or block chord)
   */
  /** Which variation of the comp figure is playing — A (0) or A' (1). Set by
   *  the orchestrator from the loop count, so it can only change on a loop
   *  boundary. Repetition that DEVELOPS: the same figure for several loops,
   *  then a related one, then back. */
  private phraseVariation = 0

  setPhraseVariation(variation: number): void {
    const v = Number.isFinite(variation) ? Math.max(0, Math.trunc(variation)) : 0
    if (v === this.phraseVariation) return
    this.phraseVariation = v
    this.conductorChordDirty = true   // rebuild at the next safe point
  }

  getPhraseVariation(): number { return this.phraseVariation }

  /** The Chords octave slider: whole octaves from the band's own voicing. */
  setOctaves(octaves: number): void { this.octaves = octaves }
  private octaves = 0

  private inOctave(notes: string[]): string[] {
    if (this.octaves === 0) return notes
    const midis = notes.map(noteToMidi).filter((m): m is number => m !== null)
    return shiftChord(midis, this.octaves, this.currentPerformer?.range ?? null).map(midiToNote)
  }

  onSectionChange(sectionName: string, aiTechnique?: string): void {
    // Phase 4: progression rotation moved to the Orchestrator (which calls
    // conductor.pickNewProgression() on section boundaries — see
    // GeneratorOrchestrator.applyArrangement). This method now only handles
    // the playing TECHNIQUE per section — the chord instrument stays constant
    // (it IS the beat's harmonic signature):
    //   intro/breakdown → sustained pad
    //   verse           → rolled chord
    //   build/drop/drop2 → mode default (punchy stab)
    if (aiTechnique) {
      const techniqueMap: Record<string, string | null> = {
        pad:    'piano-sustained-pad',
        rolled: 'piano-rolled-chord',
        stab:   null,
      }
      this.sectionTechniqueId = (aiTechnique in techniqueMap) ? techniqueMap[aiTechnique] : null
    } else if (sectionName === 'intro' || sectionName === 'breakdown') {
      this.sectionTechniqueId = 'piano-sustained-pad'
    } else if (sectionName === 'verse') {
      this.sectionTechniqueId = 'piano-rolled-chord'
    } else {
      this.sectionTechniqueId = null
    }
  }

  /** Rebuild the performer voice (e.g. after real samples finish loading). */
  refreshVoice(): void {
    this.applyVoice(this.currentMode)
  }

  /**
   * Conductor Duet — punctuate a gap with a short stab of the CURRENT voicing.
   * A one-shot (outside the looping comp Part) the Conductor cues when the MC
   * breathes, so the band answers harmonically without stepping on the flow.
   * Uses the active comp voice + the same voicing the band is on, so the stab
   * sits right inside the harmony.
   */
  triggerAnswerStab(time: number, velocity: number): void {
    const inner = getConductor().currentVoicing().inner
    if (inner.length === 0) return
    const notes = inner.map((m) => Tone.Frequency(m, 'midi').toNote())
    const playable = this.inOctave(this.currentPerformer
      ? conformChordToInstrument(notes, this.currentPerformer)
      : notes)
    const voice = this.getActiveVoice()
    const vel = Math.max(0.05, Math.min(1, velocity))
    try { voice.triggerAttackRelease(playable, '8n', Math.max(0, time), vel) }
    catch { /* voice not ready / negative time — drop the answer, never throw */ }
  }

  private applyVoice(mode: string): void {
    // When a real multisample instrument is locked in (e.g. a keys style using a
    // Soulful Keys e-piano), don't let the performer/soundfont path overwrite it.
    if (this.multisampleActive) return
    {
    const performer = selectInstrumentPerformer({
      role: 'chord',
      mode,
      energy: this.activityLevel,
      explicitId: this.explicitPerformerId ?? undefined,
    })
    this.currentPerformer = performer
    if (!this.techniqueOverridden) {
      this.currentTechniqueId = performer.defaultTechnique
      this.lastModeForTechnique = mode
    }

    // Prefer the real recorded multisample (e.g. Sonatina strings) over the thin
    // GM soundfont when it's available on disk; GM is the graceful fallback.
    const realNotes = getRealInstrumentNotes(performer)
    this.takeOver(realNotes
      ? createMultisampleSampler(realNotes, performer.envelope, performer.volume + (performer.realTrimDb ?? 0))
      : createSoundfontSampler(performer.samplerPreset, performer.envelope, performer.volume))
    if (realNotes) {
      this.standIn = createStandIn(performer, performer.volume)
      this.standIn?.connect(this.chorus)
    }
    this.chorus.wet.rampTo(performer.family === 'bowed' ? 0.42 : 0.25, 0.5)
    this.reverb.decay = performer.family === 'bowed' ? 2.2 : 1.2

    if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
      console.debug(`Chord performer: ${performer.name} (${mode})`)
    }
    }
  }

  /** For each bar of a plan, the bar of the section it is first heard in. */
  private sectionBarsFrom(startAt: Tone.Unit.Time, bars: number): number[] {
    const lands = Math.round((ticksFromTransportTime(startAt) ?? 0) / (Tone.getTransport().PPQ * 4))
    return Array.from({ length: bars }, (_, i) => {
      const heardAt = lands + (((i - lands) % bars) + bars) % bars
      return getProducerArrangementSlot(heardAt - getSongStartBar()).sectionBar
    })
  }

  /** In the second eight of each sixteen the chord opens with its top note moved up. */
  private hitVoicing(hit: number, sectionBar: number | undefined): number {
    return hit === 0 && sectionBar !== undefined && sectionBar % 16 >= 8 ? 2 : hit
  }

  /** Whether the chords change a little every four bars. Off with Mutation at 0. */
  setChanges(on: boolean): void {
    if (on === this.changes) return
    this.changes = on
    this.conductorChordDirty = true
  }
  private changes = true

  private inTwoHands(voicing: { bass: number; inner: number[] }): number[] {
    const lowestInner = voicing.inner.length ? Math.min(...voicing.inner) : 60
    let leftHandRoot = voicing.bass
    while (lowestInner - leftHandRoot < 3) leftHandRoot -= 12
    while (leftHandRoot < 28) leftHandRoot += 12                 // never below E1
    return [...new Set([leftHandRoot, ...voicing.inner])].sort((a, b) => a - b)
  }

  /** The last hit of the beat: the whole home chord, held. */
  playLastHit(time: number, dur: string): void {
    if (this._loopMode || !this.playEvent) return
    this.applyArrangementMultiplier(Math.max(1, this.arrangementMultiplier))
    this.setOutputLevel(this.activityLevel)
    const notes = this.inTwoHands(getConductor().currentVoicing()).map((m) => Tone.Frequency(m, 'midi').toNote())
    this.playEvent(time, { time: '0:0:0', notes, dur, vel: 0.7, chordIdx: 0, microShift: 0 })
  }

  /** Public so the orchestrator can hard-cut the part on a live preset swap
   *  (see GeneratorOrchestrator.cutActivePartsForSwap). Otherwise internal. */
  stopPart(): void {
    this.silenceRetiringParts()
    if (this.part) {
      logPart('chord', 'stopPart', { behavior: String(this.currentBehavior) })
      this.part = retirePart(this.part)
    }
    try {
      this.synth.volume.cancelScheduledValues(Tone.now())
      this.synth.releaseAll()
      this.standIn?.releaseAll()
      this.held.releaseAll()
    } catch { /* */ }
  }

  /** `openingLift`: the chords play the opening alone, so louder and without the band's
   *  slow fade-in. Part of the section level, so whatever sets the next one ends it. */
  applyArrangementMultiplier(multiplier: number, openingLift = 1): void {
    super.applyArrangementMultiplier(multiplier)
    this.openingLift = openingLift
  }
  private openingLift = 1

  private setOutputLevel(bandLevel: number): void {
    const level = this.openingLift > 1 && bandLevel > 0 ? Math.max(0.9, bandLevel) * this.openingLift : bandLevel
    const shaped = level * this.arrangementMultiplier * Math.min(2.0, this.volumeMultiplier)
    const db = shaped <= 0 ? -Infinity : 20 * Math.log10(Math.max(0.0001, shaped))
    const linear = db === -Infinity ? 0 : Math.pow(10, db / 20)
    if (Math.abs(linear - this.lastOutputGain) < 0.008) return
    this.lastOutputGain = linear
    // rampTo carries on from a ramp in progress; cancelling first would discard it.
    this.output.gain.rampTo(linear, 0.35)
  }

  /** Check if the current synth is a sampler AND has finished loading */
  private isSamplerReady(): boolean {
    if (this.synth instanceof Tone.PolySynth) return false
    return (this.synth as LoadableSampler).isLoaded === true
  }

  /** The bundled version of the same instrument, while the real one loads. */
  private standIn: LoadableSampler | null = null
  private held = new HeldVoice<LoadableSampler>()

  /** What is sounding now goes on until the new instrument has loaded. */
  private takeOver(next: LoadableSampler): void {
    const oldSynth = this.synth
    const oldStandIn = this.standIn
    const sounding = this.isSamplerReady() ? oldSynth as LoadableSampler : oldStandIn?.isLoaded ? oldStandIn : null
    for (const voice of [oldSynth, oldStandIn]) {
      if (!voice || voice === sounding) continue
      try { voice.releaseAll(); voice.disconnect() } catch { /* */ }
      setTimeout(() => { try { voice.dispose() } catch { /* */ } }, 100)
    }
    this.standIn = null
    this.synth = next
    next.connect(this.chorus)
    this.held.keep(sounding, () => { try { sounding?.dispose() } catch { /* */ } }, next)
  }

  /** The loaded sampler, its stand-in, or the backup synth plugged in for this note. */
  private getActiveVoice(): Tone.PolySynth | LoadableSampler {
    if (this.isSamplerReady()) return this.synth
    if (this.standIn?.isLoaded) return this.standIn
    if (this.held.voice) return this.held.voice
    // Still on its way: a missing chord is better than the wrong instrument.
    if (!(this.synth as LoadableSampler).gaveUp) return this.fallbackSynth
    // Longer than any chord plus its 2 s release (four bars at 60 BPM is 16 s).
    this.fallbackGate.open(Tone.now() + 20)
    return this.fallbackSynth
  }

  // Loop playback (_loopPlayer / _loopMode / loadLoop / setLoopMode / swapLoop)
  // is centralized in GeneratorBase.


  dispose(): void {
    this.disposeLoopPlayback()
    this.stopPart()
    this.unsubscribeConductor?.()
    this.unsubscribeConductor = null
    this.synth.dispose()
    try { this.standIn?.dispose() } catch { /* */ }
    this.held.letGo(true)
    this.fallbackGate.dispose()
    this.fallbackSynth.dispose()
    this.chorus.dispose()
    this.dryBus.dispose()
    this.reverbSend.dispose()
    this.reverbReturnHP.dispose()
    this.reverb.dispose()
    this.output.dispose()
  }
}
