// Section 04 — Generator Orchestrator

import { readOctave, type OctavePart } from '@shared/partOctaves'
import * as Tone from 'tone'
import { DrumGenerator }    from './DrumGenerator'
import { BassGenerator }    from './BassGenerator'
import { MelodyGenerator }  from './MelodyGenerator'
import { TextureGenerator } from './TextureGenerator'
import { ChordGenerator }   from './ChordGenerator'
import type { PhysicsEngine }  from '../physics/PhysicsEngine'
import type { StateMachine }   from '../state/StateMachine'
import type { PhysicsState }   from '../physics/types'
import type { OrganismState }  from '../state/types'
import { OState }              from '../state/types'
import type { GeneratorOutput, MelodyBehavior, DrumHit } from './types'
import { DrumInstrument } from './types'
import { MusicalDirector }     from '../state/MusicalDirector'
import type { MusicalState, HipHopSubGenre } from '../state/MusicalState'
import { SUBGENRE_BPM } from '../state/MusicalState'
import { getProducerArrangementTotalBars, getProducerArrangementSlot, setArrangementFromPlan, clearArrangementFromPlan } from '../state/ProducerArrangement'
import { getSongBar, getSongStartBar, resetSongForm, restartSongForm } from './CompositionClock'
import { buildSubGenrePattern, mutatePattern, swingForSubGenre, setGlobalSwingOverride } from './patterns/DrumPatternLibrary'
import { setBassSwingFromSubGenre } from './patterns/BassPatternLibrary'
import { orgLog } from '../../lib/perf/organismLog'
import { pickIntroLead, introMultipliers, openingLevels, type IntroRole } from './introBuild'
import type { InstrumentPerformerId } from '../performers'
import { holdCast, reseedPerformerSelection, setPerformerStyle } from '../performers'
import { getConductor } from '../conductor/Conductor'
import { AS_WRITTEN, type LengthPart, type PartLengths } from './freeplay/noteLength'
import { planPreDropMoment, planDropEntryBoost } from './freeplay/ArrangementMoments'
import { planAnswer, planInstrumentalAnswer, melodyIsQuiet, type DuetCue } from '../conductor/duet'
import type { PerformerState } from '../audio/types'
import { loadRealInstruments } from '../instruments/realInstruments'
import type { ArrangementPlan } from '@shared/arrangement'
import type { LoopPack, LoopClip } from '@shared/loopPack'
import { GeneratorBase } from './GeneratorBase'
import { VoiceGate } from './VoiceGate'
import type { MelodicLoopPlayer } from '../loops/MelodicLoopPlayer'
import type { AceStemLayer } from '../loops/AceStemLayer'
import { getRapStyle, setActiveRapStyle, type RapStyle } from './rap/rapStyles'
import { clearMelodyMotifs } from './freeplay/MelodyImproviser'
import { extractKickSlots, hashString, mulberry32, getSessionSalt, rerollSessionSalt, sectionVariantKey, setSessionSalt } from './freeplay/utils'
import { activeTypeBeat, getBeatSet, setStyleTake } from './rap/rapStyles'
import { toTypeBeatId } from './rap/typeBeats'
import { LOOP_ROWS, peekQueuedBeat, setPlayingBeat, takeQueuedBeat, type BeatRecipe } from './playingBeat'
import { pickBestLoop, rememberBeat } from './freeplay/loopPicker'
import { clearMotifs } from './freeplay/motif'
import { setSampleCell, cellFromOnsetGrid, setSongCellStyle } from './freeplay/songCell'
import { buildFreeplaySectionDrumHits, drumSectionSeedKey, DRUM_CORE_BARS } from './freeplay/DrumImproviser'
import { logPart } from './partLog'
import { clearCompCounters } from './freeplay/ChordImproviser'
import {
  featuredArrangementMultiplier,
  isFeaturedRole,
  resolveFeaturedRole,
  type FeaturedPerformance,
} from './featuredPerformance'
import { beatModeDrumDensity, beatModeMultiplier } from './beatMode'

/** How many distinct melody phrases a take rotates through: A and A'. Two, for
 *  the same reason the drums use two — more makes every loop unique, which
 *  stops it being one tune. */
const MELODY_VARIATIONS = 2
/** How long a stopped band stays plugged in so its reverbs can ring out. */
const SLEEP_TAIL_SEC = 3

/** About how long the last hit of an ending rings before the band sleeps. */
const LAST_HIT_SEC = 3.5
interface Ending {
  /** In its last bar: too late to change its mind. */
  closed: boolean
  whenOver: (rangOut: boolean) => void
  events: number[]
  timer: ReturnType<typeof setTimeout> | null
}

/** A seat that can be reimagined on its own. */
export type ReimagineSeat = 'drums' | 'bass' | 'melody' | 'chord' | 'texture'

/** Which seat carries the repeating hook — the figure the ear learns.
 *
 *  Was chord|melody. The user: "sometimes it should lead, same with melody and
 *  even bass — they all need to be able to do that." Bass-led beats are a whole
 *  genre; there was no reason the seat list excluded it beyond the order the
 *  code happened to be written in. */
export type HookSeat = 'chord' | 'melody' | 'bass'
import { compileCsbl } from '../csbl/csblToOrganism'

/** CSBL role name -> the kit voice it controls. */
const CSBL_ROLE_TO_DRUM: Record<string, DrumInstrument | undefined> = {
  kick:  DrumInstrument.Kick,
  snare: DrumInstrument.Snare,
  hats:  DrumInstrument.Hat,
  perc:  DrumInstrument.Perc,
}
import { LINDSEY_TRAP_RECIPE } from '../csbl/csbl-vibes'

/** The five loop "rows" the arranger controls — matches LoopPack.loops keys
 *  and the orchestrator's five generators. */
export type LoopInstrument = 'drums' | 'bass' | 'melody' | 'chords' | 'texture'

/** One clip id per row, or null = that row is muted (silent) this section.
 *  Produced by the AI arranger (server/services/loopMind.ts) per section. */
export type LoopScene = Record<LoopInstrument, string | null>
import { getStylePreset } from '@shared/stylePresets'
import { restoreOutputLevel } from '../../lib/outputLevel'
import { requestTransportStart, requestTransportStop } from '../../lib/transportController'
import { useStudioStore } from '../../stores/useStudioStore'

// Read once at boot rather than querying synchronous localStorage from every
// audio frame. Developers can enable this before a refresh when diagnosing.
const ORGANISM_DEBUG_ENABLED =
  import.meta.env.DEV &&
  typeof window !== 'undefined' &&
  window.localStorage.getItem('organism-debug') === '1'

export class GeneratorOrchestrator {
  private drum:    DrumGenerator
  private bass:    BassGenerator
  private melody:  MelodyGenerator
  private texture: TextureGenerator
  private chord:   ChordGenerator

  // User-owned musical foreground. Separate from mixer isolation and from the
  // composer's per-section lead/support/out plan.
  private featuredPerformance: FeaturedPerformance = 'none'
  /** Beat Mode — the arrangement runs, but drums and bass never duck, thin, or
   *  drop out. Off by default so the existing producer arc is unchanged. */
  private beatModeEnabled: boolean = false

  private lastPhysics:  PhysicsState  | null = null
  private lastOrganism: OrganismState | null = null

  private physicsEngineRef: PhysicsEngine | null = null
  private running: boolean = false
  private melodicLoopPlayer: MelodicLoopPlayer | null = null
  private aceStemLayer: AceStemLayer | null = null

  // Unsub functions saved from wire() — called in dispose() to break the
  // circular reference cycle: physics.callbacks → orchestrator → generators
  private unsubPhysics:     (() => void) | null = null
  private unsubOrganism:    (() => void) | null = null
  private unsubTransition:  (() => void) | null = null

  // Frame throttle — physics fires at ~30fps (every ~33ms) but generators
  // only need updates every ~70ms. Processing every frame floods the audio
  // scheduler with overlapping gain ramps that cause crackling.
  private lastFrameTime: number = 0
  private static readonly MIN_FRAME_INTERVAL_MS = 70  // ~14fps — musical changes don't need video-frame rates

  // Mix multiplier state (Section 05)
  // Public setters own the user's base slider values. Reactive automation,
  // performer state, and self-listen are layered separately so frame-by-frame
  // behavior cannot overwrite what the user set in the UI.
  private isForcingSubGenre:      boolean = false
  private hatDensityMultiplier:   number = 1.0
  // Tracks the section-arc hat multiplier separately so applyPerformerState
  // can layer syllabic reactivity ON TOP of the ramp rather than clobbering it.
  private hatArcMultiplier:       number = 1.0
  private kickVelocityMultiplier: number = 1.0
  private bassVolumeMultiplier:   number = 1.0
  private melodyPitchOffset:      number = 0
  private melodyVolumeMultiplier: number = 1.0
  private textureVolumeMultiplier: number = 1.0
  // Chord was the only role WITHOUT a stored multiplier, so nothing could restore
  // the user's chord level — setMelodyOnly(false) hardcoded 1.0 while its melody and
  // texture neighbours read their stored values. Store it like the others.
  private chordVolumeMultiplier:  number = 1.0
  // Part 2: the reactive*Multiplier and selfListenGainCorrection fields are gone.
  // The MixEngine owns the mix; generator volume = the user/base multiplier only.

  // ── The Duet (Part 3) — call-and-response state ───────────────────
  // The band answers the MC in the gaps of the flow. The Conductor's planAnswer()
  // is pure; the orchestrator owns the edge-detect + throttle timing here.
  private duetEnabled: boolean = true
  /**
   * The INSTRUMENTAL duet — chords/melody answering the MELODY'S OWN rests — is
   * a different thing from the vocal duet above, which answers the MC. Both used
   * to share `duetEnabled`: default true, and `setDuetEnabled` has NO caller
   * anywhere in the app, so it could never be turned off.
   *
   * The vocal duet is dormant unless someone is on the mic. The instrumental one
   * is gated off only WHILE an MC is active, so with nobody rapping it fires
   * constantly — `triggerAnswerLick` puts 3 ascending chord tones an octave up on
   * the melody's own voice, OUTSIDE the phrase Part. The user heard it exactly:
   * "underneath it I hear the old way it used to play, dum dum dum each a higher
   * octave, sparse, plays once or twice then doesn't then does again."
   *
   * It ignores whatever the melody was asked to play (fixed shape from chord
   * tones), so it reads as a second, uncontrolled melody. Now OFF unless asked
   * for — the Melody + Chords feature is the explicit request for it.
   */
  private instrumentalDuetEnabled: boolean = false
  private duetWasBreathing: boolean = false
  private duetLastAnswerMs: number = 0

  // Instrumental Duet — the band answers ITSELF in listening mode: the chords
  // stab into the melody's rests (see conductor/duet.ts planInstrumentalAnswer).
  // Same executeDuetCue path as the vocal Duet; this is only the cue state.
  private instDuetWasQuiet: boolean = false
  private instDuetLastAnswerMs: number = 0

  // ── Freeplay (spec 2026-07-02) ──
  private drumFreeplay = true
  private currentSectionName = 'intro'
  // Live length of the section being played. Song Mode scales template sections
  // x4 (ProducerArrangement.SECTION_LENGTH_SCALE), so a 4-bar template verse is
  // 16 live bars — the drums build the whole section, not one 4-bar phrase.
  private currentSectionBars = 4
  // How many times the song has ENTERED each named section. Counted here, on
  // section change only — see drumSectionSeedKey for why it must never be
  // incremented inside buildDrumHits.
  private sectionEntryCounts = new Map<string, number>()
  private currentSectionOccurrence = 0
  // Which pass through the whole form is playing. The arrangement is a modulo
  // cycle with no end, so without this the wrap replays the previous pass note
  // for note — "it gets to a part, plays it three times, then starts over".
  // Occurrence counts reset on a new pass so `lock` stays A/A' WITHIN a pass.
  private currentSectionPass = 0
  /** How many times each seat has been REIMAGINED. Folded into that seat's
   *  motif key, so rerolling the melody leaves the drums and bass byte-identical.
   *  The whole point of a per-seat reroll: keep what is working. */
  private seatRolls: Record<ReimagineSeat, number> = {
    drums: 0, bass: 0, melody: 0, chord: 0, texture: 0,
  }
  /** Bars each chord holds in jam mode. See the harmonic-rhythm note in
   *  applyArrangement; tune by ear with window.__barsPerChord(n). */
  private barsPerChord = 2
  // `<lock>:<pass>` handed to every generator on section change, so the whole
  // band agrees on which version of this section it is playing.
  private currentSectionVariantKey = sectionVariantKey(0, 0)
  private sectionDensityLevel = 0.7

  // Groove lock (2026-07-11 fire-beats) — when true (default), the core groove
  // COMMITS and LOOPS within a section instead of re-rolling a fresh variation
  // every mutation tick. Re-rolling was the "never a groove / mess": the ear
  // never locked before the pattern swapped. This is the minimum-freedom end of
  // the "improvisation-freedom" control in the playable-instrument spec.
  // Section changes still bring new material. Unlock for constant variation.
  private grooveLock = true
  setGrooveLock(on: boolean): void { this.grooveLock = on }
  getGrooveLock(): boolean { return this.grooveLock }

  // Texture toggle — when false, texture generator is fully silenced
  private textureEnabled: boolean = true
  /** The section's own texture level, remembered so re-enabling texture can put
   *  it back immediately instead of waiting for the next section change. */
  private lastTextureArrangementMultiplier: number = 1

  // ── Arrangement state ─────────────────────────────────────────────
  //
  // Cycles through a 32-bar song-form sketch. Each section is a hard mask
  // plus a level shape, so the Organism can create an intro/verse/build/drop
  // arc instead of layering every generator from bar 1.
  //
  //   intro (4 bars)     → chords only
  //   verse (8 bars)     → sparse drums + bass
  //   build (4 bars)     → hats/melody rise toward the drop
  //   drop  (8 bars)     → full mix
  //   breakdown (4 bars) → half-energy drums, sustained harmony
  //   drop2  (4 bars)    → return hook/drop energy
  //
  // Total cycle: 32 bars, then repeats.

  private get arrangementTotalBars(): number { return getProducerArrangementTotalBars() }
  // Song Mode — turned ON in start() (2026-07-11, "lock the loop").
  //
  // It used to be off: the Organism was "a steady beat machine; sections are
  // opt-in." That pairing is no longer coherent. The rhythm section is now a
  // LOCKED loop seeded per section, so with the arrangement off you get the same
  // 4 bars forever — and nobody wants to rap over one loop for three minutes.
  // The arrangement is what makes it a song rather than a metronome: it is the
  // ONLY thing that changes the beat now, and it is where change belongs.
  //
  // This field MUST initialise to false and be switched on via
  // setArrangementEnabled(true) in start(). The MusicalDirector keeps its OWN
  // arrangement flag, and only the setter forwards to it — and the setter
  // early-returns when the value already matches. So defaulting this to `true`
  // silently leaves the director in jam mode forever (section stays 'none' and
  // no arrangement ever runs). Verified live via window.__orgDebug().
  // Every deferred rebuild goes through this.later() so stop()/dispose() can cancel
  // it. 24 bare setTimeout calls used to queue generator rebuilds 40-280ms out with
  // nobody holding the ids: stopping (or unmounting) right after a state transition
  // let an already-queued callback rebuild Tone parts and restart texture sources
  // AFTER the user stopped — ghost playback, or work left behind for the next play.
  private pendingTimers = new Set<ReturnType<typeof setTimeout>>()
  private disposed = false

  private arrangementEnabled: boolean = false
  /** STEADY (false) = the band plays through regardless of the mic, like a produced
   *  beat. REACTIVE (true) = the band responds to the MC's voice. See onFrame. */
  private voiceReactive: boolean = false
  private lastArrangementBar: number = -1
  private lastArrangementSection: string = ''
  private lastPlanSectionLoadBar: number = -1
  /** The bar whose section already has its harmony, picked on the bar before. */
  private harmonyReadyForBar: number = -1
  private scheduledBreakEventIds: number[] = []
  private lastScheduledBreakBar: number = -1

  // ── Loop Pack ─────────────────────────────────────────────────────
  // BPM saved before the pack locks the Transport tempo so clearLoopPack can
  // restore exactly the session BPM the user had before engaging Loops Mode.
  private _preLockBpm: number | null = null

  // ── Progressive Intro ─────────────────────────────────────────────
  // Musician-style instrument stacking: instead of every generator entering
  // at bar 1, they layer in over the first 6 bars so the listener hears the
  // "idea" first (melody + keys/pads), then harmony, then bass, then drums.
  // Only applies when arrangementEnabled === false (jam mode).
  private progressiveIntroEnabled: boolean = true
  private introStartBar: number = -1

  /**
   * Which single generator opens the build. Chosen from the session salt at the
   * first bar of the intro, so it varies between takes and is stable within one.
   * The schedule itself lives in introBuild.ts — see there for why entries are
   * quantised to bar lines rather than to seconds.
   */
  private introLead: IntroRole = 'drums'

  // AI Director overrides — keyed by section name, applied next time that section starts
  private sectionDirectives: Map<string, {
    drumsArrangement: number; bassVolume: number; melodyVolume: number; melodyBehavior?: MelodyBehavior; chordTechnique: string
    hatDensity: number; kickPunch: number; energy: number; subGenre: HipHopSubGenre; groove: string
  }> = new Map()

  // Chord-awareness bridge: unsub stored for dispose()
  private unsubChordBridge: (() => void) | null = null
  // Style-change bridge (composer → conductor → generators)
  private unsubStyle: (() => void) | null = null

  // ── Musical Director — unified brain ──────────────────────────────
  private director: MusicalDirector
  private unsubDirectorSubGenre: (() => void) | null = null
  private unsubDirectorSection:  (() => void) | null = null
  private unsubDirectorMutation: (() => void) | null = null

  constructor() {
    this.drum    = new DrumGenerator()
    this.bass    = new BassGenerator()
    this.melody  = new MelodyGenerator()
    this.texture = new TextureGenerator()
    this.chord   = new ChordGenerator()
    this.director = new MusicalDirector()

    // Seed the song-cell style immediately so any cell built during boot (before
    // start()) already shares one key — otherwise the opening section fragments
    // (a bass cell on its 'boom-bap' fallback races the conductor's real style).
    setSongCellStyle(this.director.getState().subGenre)

    // Load real recorded multisamples (Sonatina / VCSL / SK pianos) and upgrade
    // the chord + melody voices from thin GM soundfonts to real samples the
    // moment the catalog resolves. Falls back to GM if the fetch fails.
    void loadRealInstruments().then(() => this.refreshInstrumentVoices())

    // Phase 4: Conductor is the chord source of truth. Bass + Melody self-
    // subscribe to conductor.onChordChange in their constructors; the only
    // consumer wired here is the Director, which still accepts the
    // ChordEvent shape — we translate ParsedChord → ChordEvent at the
    // boundary. The Conductor's chord-change events fire from the orchestrator's
    // JS-thread bar tick (applyArrangement) and from setKey/setSubGenre paths,
    // never from inside an audio-thread Tone.Part callback, so no setTimeout
    // defer is needed.
    const conductor = getConductor()

    // Subscribe to style changes from the Conductor. When the composer's
    // plan section carries a `style` field, the Conductor broadcasts the
    // StylePreset id; we apply each slot to the relevant generator. This
    // is what makes the composer's per-section style choice actually reach
    // the band — without this listener, generators stay on their
    // mode-defaults regardless of what the composer wrote.
    this.unsubStyle = conductor.onStyleChange((styleId) => {
      if (!styleId) return
      const preset = getStylePreset(styleId)
      if (!preset) {
        orgLog('style:unknown', { styleId }, 'warn')
        return
      }
      orgLog('style:apply', {
        styleId:     preset.id,
        drumPattern: preset.drumPattern,
        chord:       preset.chordTechnique,
        bass:        preset.bassArticulation,
        melody:      preset.melodyArticulation,
      })
      // Section style presets are AUTOMATIC — they yield to explicit user
      // picks (markAsOverride=false respects the generators' override flags).
      this.setChordTechnique(preset.chordTechnique, false)
      this.setBassArticulation(preset.bassArticulation, false)
      this.setMelodyArticulation(preset.melodyArticulation, false)
      // Drum pattern is keyed by HipHopSubGenre — swap it through the
      // director so drum + groove + arrangement stay in lock-step. But ONLY
      // fire the swap when the drum pattern actually changes; calling
      // forceSubGenre with the current value still triggers a Tone.Part
      // rebuild which collides with the section's own rebuild and creates
      // a brief audio gap right at the section boundary ("sound dies on
      // the pocket"). Idempotency check fixes it cleanly.
      const currentSubGenre = this.director.getState().subGenre
      if (!this.stylePinned && preset.drumPattern !== currentSubGenre) {
        this.director.forceSubGenre(preset.drumPattern as HipHopSubGenre)
      }
    })

    this.unsubChordBridge = conductor.onChordChange((parsed) => {
      const keyPC = conductor.getKeyPitchClass()
      const rootOffset = (((parsed.rootMidi - 60) - keyPC) % 12 + 12) % 12
      const event: import('./patterns/ChordProgressionBank').ChordEvent = {
        intervals:  parsed.intervals,
        rootOffset,
        label:      parsed.symbol,
      }
      this.director.setCurrentChord(event, keyPC)
    })

    // When director changes sub-genre, rebuild drum + bass patterns
    this.unsubDirectorSubGenre = this.director.onSubGenreChange((subGenre) => {
      orgLog('subgenre:change', { subGenre })
      this.onSubGenreChange(subGenre)
    })

    // When director triggers mutation, mutate current patterns
    this.unsubDirectorMutation = this.director.onMutation(() => {
      const state = this.director.getState()
      orgLog('pattern:mutation', {
        subGenre: state.subGenre,
        section: state.section,
        variant: state.drums.variantIndex,
      })
      this.onPatternMutation()
    })

    // When director changes section, dispatch event for AI pattern generation
    this.unsubDirectorSection = this.director.onSectionChange((section, slot, ctx) => {
      const transport = Tone.getTransport()
      const barNumber = getSongBar()
      // Freeplay improvisers key their committed motifs on the section name.
      this.currentSectionName = section
      // A new pass through the form starts the section counts over, so the
      // lock means "second verse of THIS pass" rather than drifting upward
      // forever. The pass itself is what makes the restart new music.
      const pass = Math.max(0, ctx?.cycle ?? 0)
      if (pass !== this.currentSectionPass) {
        this.currentSectionPass = pass
        this.sectionEntryCounts.clear()
      }
      // Build the drums for the section's REAL length, and give a returning
      // section its own lock (A / A'). Both are read by buildDrumHits, which is
      // called from several places during the section — so they are set once,
      // here, and stay put until the next section change.
      this.currentSectionBars = Math.max(1, slot.bars)
      // The section listener rebuilds the drum Part before applyArrangement()
      // runs on this frame. Prime the incoming slot's density now so the first
      // bar of a drop is actually built as a drop, rather than borrowing the
      // outgoing section's sparse pattern for one full loop.
      const enteringDirective = this.sectionDirectives.get(section)
      const enteringDrumDensity = enteringDirective?.drumsArrangement ?? slot.drums
      this.sectionDensityLevel = Math.max(0, Math.min(1, enteringDrumDensity))
      this.drum.setSectionDensity(enteringDrumDensity, false)
      const entries = (this.sectionEntryCounts.get(section) ?? 0)
      this.sectionEntryCounts.set(section, entries + 1)
      this.currentSectionOccurrence = entries
      this.currentSectionVariantKey = sectionVariantKey(entries, pass)
      this.pushSeatVariants()
      // The whole rhythm section gets the SAME variant, so bass and chords
      // stop replaying a section the drums have already moved on from.

      orgLog('arrangement:section', {
        section,
        bars: slot.bars,
        drums: slot.drums,
        bass: slot.bass,
        melody: slot.melody,
        chord: slot.chord,
        drumDropout: slot.drumDropout,
        bassDropout: slot.bassDropout,
        melodyDropout: slot.melodyDropout,
        bpm: transport.bpm.value,
      })

      const conductor = getConductor()
      const subGenreBeforePlanLoad = this.director.getState().subGenre
      let planStyleRebuiltDrums = false

      // In plan mode, the Conductor owns section intent. Load the next plan
      // section before the section-listener drum rebuild so the rebuild uses
      // the new style's drumPattern. If that style change already forced a
      // sub-genre swap, the sub-genre listener rebuilt drums and this listener
      // skips its redundant rebuild.
      const plan = conductor.getActivePlan()
      if (plan) {
        const nextIdx = (conductor.getActiveSectionIndex() + 1) % plan.sections.length
        conductor.loadSection(nextIdx)
        this.lastPlanSectionLoadBar = barNumber
        planStyleRebuiltDrums = this.director.getState().subGenre !== subGenreBeforePlanLoad
      }

      window.dispatchEvent(new CustomEvent('organism:section-change', {
        detail: {
          section,
          subGenre: this.director.getState().subGenre,
          physics: this.lastPhysics,
          bpm: transport.bpm.value,
        },
      }))

      if (!planStyleRebuiltDrums && !this.melodyOnlyMode && this.arrangementEnabled && this.drumEnabled) {
        const state = this.director.getState()
        this.drum.loadGeneratedPattern(this.buildDrumHits(state.subGenre as HipHopSubGenre, state.drums.variantIndex), true)
      }
    })
  }

  // Wire to physics and state machine outputs
  // Call this once after both engines are constructed
  wire(physicsEngine: PhysicsEngine, stateMachine: StateMachine): void {
    // Store reference for density feedback loop (avoids circular import)
    this.physicsEngineRef = physicsEngine

    // Subscribe to physics updates — store unsub so dispose() can break the
    // circular reference: physics.callbacks → orchestrator → generators
    this.unsubPhysics = physicsEngine.subscribe((physics) => {
      this.lastPhysics = physics
      // STOP MEANS STOP. The PhysicsEngine belongs to OrganismProvider and keeps
      // emitting after the user hits Stop. Driving generators from a late frame
      // re-raises the very gains stop() just zeroed — texture.processFrame ramps
      // padGain back toward its target. Same guard applyArrangement() already uses.
      // The snapshot above is still recorded so a later start() sees fresh physics.
      if (!this.running) return
      this.onFrame(physics, this.lastOrganism)
    })

    // Subscribe to organism state updates
    this.unsubOrganism = stateMachine.subscribe((organism) => {
      this.lastOrganism = organism
    })

    // Subscribe to transition events — stagger rebuilds across ~200ms so
    // all 5 generators don't dispose + create Tone.Parts in one synchronous
    // burst, which floods the audio scheduler and causes crackling.
    this.unsubTransition = stateMachine.onTransition((event) => {
      // Use event.physicsSnapshot which is ALWAYS valid — it was captured at
      // the moment the transition fired, even if lastPhysics hasn't been set
      // yet by the physics subscriber (race on first quickStart frame).
      const snap = event.physicsSnapshot
      if (this.lastPhysics === null) {
        // First transition: seed lastPhysics from the snapshot so subsequent
        // onFrame calls don't skip the first seeding.
        this.lastPhysics = snap
      }

      // STOP MEANS STOP — see the physics subscriber above. The StateMachine also
      // keeps transitioning after Stop, and texture.onStateTransition() calls
      // startPadLoop(), which re-schedules the pad chords as a Transport
      // scheduleRepeat. That is the "I stopped it but the keys/pad kept playing"
      // bug: the pad chain is padGain -> padWidener, NOT the `gain` node that
      // hardSilence() zeroes, so only the texture volume slider could silence it.
      if (!this.running) return

      // Notify director FIRST — it picks sub-genre, fires onSubGenreChange which
      // rebuilds drums via buildDrumHits (freeplay) and auto-shares kick anchors
      // + pocket with bass/chords/melody.  drum.onStateTransition only handles
      // Dormant teardown now; pattern building is fully owned by the orchestrator.
      this.director.onStateTransition(event.to, snap)
      this.drum.onStateTransition(event.to, snap)
      this.texture.onStateTransition(event.to, snap)
      // Stagger bass/melody/chord so Part rebuilds don't collide on the audio thread
      this.later(() => this.bass.onStateTransition(event.to, snap), 50)
      this.later(() => this.melody.onStateTransition(event.to, snap), 120)
      this.later(() => {
        // Chords rebuild LAST in the stagger, so the melody's fresh loop is
        // already committed — sync its busy slots before the comp plan builds.
        this.syncLeadBusyToChords()
        this.chord.onStateTransition(event.to, snap)
      }, 180)
    })
  }

  async start(bpm?: number, startTransport: boolean = true): Promise<void> {
    const dest = Tone.getDestination()
    const transport = Tone.getTransport()
    // Always ensure destination is audible — a previous start() that mutes then
    // loses its ramp (StrictMode remount, start/stop thrash) must not leave the
    // global destination at -Infinity and silence the whole app.
    if (this.running) {
      if (dest.volume.value < -60) restoreOutputLevel()
      if (startTransport && transport.state !== 'started') {
        await requestTransportStart()
        this.startedTransport = true
      }
      return
    }
    this.plugIn()
    await Tone.start()

    // Look-ahead controls scheduling headroom. 0.1s caused crackling when 5+
    // generators run simultaneously on a busy dev-mode main thread; 0.25s still
    // underran under load. 0.4s gives the scheduler ample slack so a momentarily
    // busy main thread can't starve the audio render quantum (the main remaining
    // crackle source once clipping is ruled out). For generative/auto playback the
    // extra ~150ms of latency is inaudible; mic-reactive features have their own
    // faster path, so this does not affect responsiveness to the performer.
    // Do NOT shrink the shared context's lookAhead here. audioContext.ts owns it
    // (0.8) and this line used to quietly overwrite it with 0.4 on every start —
    // two settings disagreeing, with the smaller one winning. Raise-only.
    Tone.getContext().lookAhead = Math.max(Tone.getContext().lookAhead, 0.8)

    // Start at the player's own volume. A pre-mute here once hid an initial
    // transient, but when the ramp was skipped it silently bricked audio.
    restoreOutputLevel()

    // BPM is synced from TransportContext via the store (single source of truth).
    // Route through the store so the UI and Transport stay in lock-step.
    if (bpm != null && transport.bpm.value !== bpm) {
      useStudioStore.getState().setBpm(bpm)
    }

    if (!startTransport) {
      // Early, so the instruments load before the first bar needs them.
      const next = peekQueuedBeat()
      if (next) this.castInstruments(next)
      return
    }

    // Request a Transport start through the controller — TransportContext, if
    // mounted, owns Tone.Transport and keeps the studio store in sync. When
    // no owner is registered, the controller falls back to Tone directly.
    if (transport.state !== 'started') {
      await requestTransportStart()
      this.startedTransport = true
    }
    this.running = true

    // Push the band-wide swing on start too — onSubGenreChange only fires on
    // a CHANGE, so a preset whose sub-genre matches the director's current
    // state would leave chord/melody swinging by their mode-table fallback
    // while drums swing by sub-genre (the "not playing together" mismatch).
    const startSubGenre = this.director.getState().subGenre

    // Publish the band's style to the song cell BEFORE the first section's cells
    // are built, or the opening section fragments (each generator falls back to
    // its own subGenre guess while authoritative is still null).
    setSongCellStyle(startSubGenre)

    // Set BPM to match the starting sub-genre only when no caller supplied a
    // concrete tempo. Quick-start/live presets must not be overwritten by the
    // sub-genre randomizer after they explicitly set their BPM.
    if (bpm == null) {
      const [startBpmMin, startBpmMax] = SUBGENRE_BPM[startSubGenre] ?? [85, 100]
      this.setBpm(Math.round(startBpmMin + Math.random() * (startBpmMax - startBpmMin)))
    }

    const startSwing = swingForSubGenre(startSubGenre)
    setBassSwingFromSubGenre(startSubGenre)
    this.chord.setSwing(startSwing)
    this.melody.setSwing(startSwing)

    // Per-start variety: fresh freeplay salt (a NEW beat every start — unless
    // the user pinned a seed via setFreeplaySeed), fresh motifs, and counters
    // back to zero so a pinned seed reproduces the beat EXACTLY. Must run
    // BEFORE the initial drum pattern below, or bar 1 plays the old session's
    // motif and self-heals a rebuild later.
    // Several loops are written and scored first; the band starts on a good one.
    const again = takeQueuedBeat()
    if (again) {
      this.useRecipe(again)
    } else if (this.readyBeat !== `${startSubGenre}:${getSessionSalt()}`) {
      this.pickNewBeat(startSubGenre)
    }
    this.readyBeat = null
    const freeplaySeed = getSessionSalt()
    rememberBeat(startSubGenre)
    // Sections count from this beat's own start, or the same recipe would not
    // play the same verse twice.
    this.sectionEntryCounts.clear()
    this.currentSectionOccurrence = 0
    this.currentSectionPass = 0
    this.currentSectionVariantKey = sectionVariantKey(0, 0)
    this.pushSeatVariants()
    clearMotifs()
    clearCompCounters()
    // Only the melody still counts phrases — it's the soloist, and it develops
    // (statement / answer / variation / climb). Drums, bass and chords no longer
    // hold a rebuild counter at all: their seed is a pure function of the section
    // so the rhythm section is a LOCKED, byte-identical loop. See BassGenerator.
    this.melody.resetFreeplayCounter()

    // Song Mode on. This MUST go through the setter — it is what forwards the
    // flag to the MusicalDirector, which owns the section clock. Without it the
    // director stays in jam mode, `section` reads 'none' forever, and no
    // arrangement runs at all (the locked loop would then repeat for the whole
    // take). See the field declaration for why the initialiser can't just be true.
    this.setArrangementEnabled(true)

    console.info(
      `[Organism] freeplay seed ${freeplaySeed} — run setFreeplaySeed(${freeplaySeed}) in the console then restart to replay this beat; setFreeplaySeed(null) returns to random`,
    )
    // Let the Command Center's Beat Seed display track the active seed.
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('organism:freeplay-seed', { detail: { seed: freeplaySeed } }))
    }

    // Load the initial drum pattern explicitly. With Song Mode (arrangement)
    // off there are no section entries to load it, and onSubGenreChange only
    // fires on a CHANGE — a cold start whose sub-genre matched the director's
    // default produced a fully "active" but silent drum generator.
    if (this.drumEnabled) {
      this.drum.loadGeneratedPattern(this.buildDrumHits(startSubGenre, this.director.getState().drums.variantIndex), true)
    }

    // Reset the progressive intro counter so every fresh start replays the
    // instrument-stacking sequence from bar 0.
    this.introStartBar = -1

    // Roll the dice once per start — without this, every cold start played
    // the SAME instrument (deterministic performer scoring), the SAME phrases
    // (deterministic motif seeding), over the SAME default progression.
    if (!again) reseedPerformerSelection()
    this.castBand(again?.band.texture)
    getConductor().pickNewProgression()
    this.publishBeat()

    if (this._loopPack) {
      // Only the parts that play loops: a texture-only choice stays one after a restart.
      for (const row of LOOP_ROWS) if (this._rowSources[row] === 'loop') this.generatorFor(row).setLoopMode(true, this._loopPack.bpm)
    }
  }

  /**
   * True if THIS orchestrator was the one to start Transport. Stop only
   * requests a Transport stop when this is true, so stopping the Organism
   * doesn't kill a studio playback session that started Transport first.
   */
  private startedTransport: boolean = false

  /** setTimeout that is cancelled by stop()/dispose() and no-ops once disposed. */
  private later(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.pendingTimers.delete(id)
      // Guard on DISPOSED only, not on !running. stop() already cancels everything
      // queued before it, and some deferred work is legitimately scheduled while
      // stopped — setEnabled() replays state to a generator the user just switched
      // back on. Adding !running here would silently break that.
      if (this.disposed) return
      fn()
    }, ms)
    this.pendingTimers.add(id)
  }

  private clearPendingTimers(): void {
    for (const id of this.pendingTimers) clearTimeout(id)
    this.pendingTimers.clear()
  }

  stop(): void {
    if (this.running) setPlayingBeat(null)
    this.running = false
    // Cancel queued rebuilds BEFORE silencing, or one can fire straight after and
    // undo the silence it was racing.
    this.clearPendingTimers()
    // Reset Duet edge/throttle so a new session doesn't fire a stale answer.
    this.duetWasBreathing = false
    this.duetLastAnswerMs = 0
    this.instDuetWasQuiet = false
    this.instDuetLastAnswerMs = 0
    // Silence all generators immediately — continuous sources like the pink
    // noise in TextureGenerator keep producing audio after Transport stops.
    // Silence all generators immediately — continuous sources like the pink
    // noise in TextureGenerator keep producing audio after Transport stops.
    this.texture.reset()
    this.drum.reset()
    this.bass.reset()
    this.melody.reset()
    this.chord.reset()
    // reset() only gain-ramps the texture's continuous pink-noise/riser bed to 0;
    // on a full stop the source must actually be STOPPED or it can keep sounding
    // after Transport halts (the ghost texture that previously needed Kill All).
    this.texture.hardSilence()
    ;[this.drum, this.bass, this.melody, this.chord, this.texture]
      .forEach(g => g.stopLoopPlayback())

    this.clearScheduledBreaks()
    this.forgetEnding()
    this.restartPending = false
    resetSongForm()

    // Single-owner contract: if Organism started Transport, Organism stops it.
    // Without this, generators go silent but Tone.Transport keeps ticking and
    // any leftover scheduled events (Tone.Parts, scheduleRepeat) keep firing
    // in the background — which is exactly what the user described as "I hit
    // stop but the transport kept on going."
    if (this.startedTransport) {
      requestTransportStop()
      this.startedTransport = false
    }
    this.unplugAfterTails()
  }

  /** Clear any pending scheduled break events. */
  private clearScheduledBreaks(): void {
    const transport = Tone.getTransport()
    this.scheduledBreakEventIds.forEach(id => {
      try { transport.clear(id) } catch { /* */ }
    })
    this.scheduledBreakEventIds = []
    this.lastScheduledBreakBar = -1
  }

  setMelodicLoopPlayer(player: MelodicLoopPlayer | null): void {
    this.melodicLoopPlayer = player
    if (player && this.running) {
      player.syncBpm(this.getBpm())
    }
  }

  setAceStemLayer(layer: AceStemLayer | null): void {
    this.aceStemLayer = layer
    if (layer && this.running) {
      layer.syncBpm(this.getBpm())
    }
  }

  /**
   * Smoothly ramp BPM to a new value over 0.5 seconds.
   * NOTE: This updates Tone.Transport.bpm directly because the orchestrator
   * may run outside TransportProvider (GlobalOrganismWrapper). Callers should
   * also sync the Zustand store so TransportContext stays consistent.
   */
  setBpm(bpm: number): void {
    // Clamp to the organism's musical range, then route through the store — the
    // single source of truth that also writes Tone.Transport. Previously this set
    // transport.bpm.rampTo() directly, which (a) bypassed the store so UI/organism
    // reads went stale and (b) reintroduced the bpm.rampTo seconds→ticks skew that
    // has silenced audio before (project_organism_silence_audio_routing memory).
    const clamped = Math.max(40, Math.min(200, bpm))
    useStudioStore.getState().setBpm(clamped)

    // Broadcast the BPM update immediately to all generators (for their loop playbackRates)
    this.drum.syncBpm(clamped)
    this.bass.syncBpm(clamped)
    this.melody.syncBpm(clamped)
    this.chord.syncBpm(clamped)
    this.texture.syncBpm(clamped)

    // Also sync the loop player and ACE stems if present
    if (this.melodicLoopPlayer) {
      this.melodicLoopPlayer.syncBpm(clamped)
    }
    if (this.aceStemLayer) {
      this.aceStemLayer.syncBpm(clamped)
    }

    // Update Conductor context immediately so harmony and other engines are in sync
    getConductor().updateScoreContext({ bpm: clamped })
  }

  /** Get current BPM from Tone Transport. */
  getBpm(): number {
    return Tone.getTransport().bpm.value
  }

  /**
   * True while this orchestrator considers itself started. Set imperatively in
   * start()/stop(), so unlike the provider's React-derived isRunningRef it is
   * never transiently clobbered by an unrelated re-render. Used as the reliable
   * re-entry guard for quickStart/swapPreset to prevent a destructive double-start.
   */
  isRunning(): boolean {
    return this.running
  }

  /**
   * REIMAGINE — throw this take away and roll another one.
   *
   * The user's framing, and it reframes the whole problem: "its never going to
   * produce a fire beat to my or anyone's ear all the time, so if we don't like
   * it we just hit reimagine." A generator does not have to hit every time; it
   * has to be CHEAP TO REROLL until it does. One good take out of five is a
   * good instrument if the reroll costs one click.
   *
   * Three things change, which is everything that makes a take a take:
   *   - the session salt      → every improviser draws a different stream
   *   - the progression       → new harmony from the Conductor's bank
   *   - all generator patterns → drums, bass, chords, melody, texture rebuild
   *
   * What does NOT change: tempo, key centre, preset, sub-genre, instruments,
   * and every switch the user has set. A reroll is a new take of the same
   * SONG, not a new song — otherwise the button would undo his choices, and
   * user choices are obeyed exactly.
   *
   * Returns the new seed so a take worth keeping can be pinned with
   * setFreeplaySeed(seed).
   */
  private castSeed = 0

  private publishBeat(): void {
    if (!this.running) return
    setPlayingBeat(() => ({
      seed: getSessionSalt(),
      ...(getBeatSet() === 1 ? {} : { set: getBeatSet() }),
      cast: this.castSeed,
      rolls: { ...this.seatRolls },
      band: {
        lead: this.melody.getPerformerId() ?? undefined,
        bass: this.bass.getPerformerId() ?? undefined,
        chord: this.chord.getPerformerId() ?? undefined,
        texture: this.texture.getPadId(),
      },
      ...(this._loopPack && this.playsLoops()
        ? { loops: { pack: this._loopPack.id, rows: LOOP_ROWS.filter((r) => this._rowSources[r] === 'loop') } } : {}),
    }))
  }

  /** Give each part the instrument it was first heard on. */
  private castInstruments({ band }: BeatRecipe): void {
    holdCast(band)
    if (band.lead && this.melody.getPerformerId() !== band.lead) this.melody.refreshPerformer()
    if (band.chord && this.chord.getPerformerId() !== band.chord) this.chord.refreshPerformer()
    // The bass casts itself on every rebuild.
  }

  /** The drum sounds and the phrasing. */
  private castBand(pad?: string): void {
    const phrases = mulberry32(hashString(`phrases:${this.castSeed}`))()
    this.melody.reseed(phrases)
    this.texture.castForNewBeat(this.castSeed, pad)
    this.castDrums()
  }

  /** This beat's drum sounds: from the artist's own shelf, by the beat's own
   *  number, so a new take or style brings new drums. They come in with the new
   *  pattern. A beat from set 1 gets back the drums it was heard on. */
  private castDrums(subGenre: string = this.director.getState().subGenre): void {
    if (getBeatSet() === 1) this.drum.castForNewBeat(this.castSeed, null)
    else this.drum.castForNewBeat(getSessionSalt(), activeTypeBeat(subGenre) ?? toTypeBeatId(subGenre))
  }

  private pickNewBeat(subGenre: string): void {
    rerollSessionSalt()
    this.castSeed = pickBestLoop(subGenre, getConductor().getUserScale())
  }

  /** The beat the waiting parts were built for, as style:seed. Setting the style
   *  just before a start builds them; if start() then picked another beat, its
   *  first bar was still this one (2026-12-30: one kick for a bar, then another). */
  private readyBeat: string | null = null

  private readyNextBeat(subGenre: string): void {
    const again = peekQueuedBeat()
    if (again) this.useRecipe(again)
    else this.pickNewBeat(subGenre)
    this.readyBeat = `${subGenre}:${getSessionSalt()}`
  }

  private useRecipe(beat: BeatRecipe): void {
    setSessionSalt(beat.seed)
    setStyleTake(beat.seed, beat.set ?? 1)
    this.castSeed = beat.cast
    this.castInstruments(beat)
    for (const seat of Object.keys(this.seatRolls) as ReimagineSeat[]) this.seatRolls[seat] = beat.rolls[seat] ?? 0
  }

  /** Swap the playing beat for one played earlier, from its first section.
   *  Set its style, key and tempo first. */
  playBeat(beat: BeatRecipe): void {
    if (!this.running) return
    this.useRecipe(beat)
    clearMotifs()
    clearCompCounters()
    this.castBand(beat.band.texture)
    if (!this.playsLoops()) getConductor().pickNewProgression()
    this.sectionEntryCounts.clear()
    this.currentSectionOccurrence = 0
    this.currentSectionVariantKey = sectionVariantKey(0, this.currentSectionPass)
    this.pushSeatVariants()
    this.regenerateAll()
    this.fromTheTop()
    this.publishBeat()
    orgLog('playBeat', { seed: beat.seed })
  }

  /** Hand each pitched seat its variant WITH that seat's reroll count, so the
   *  seats can be rerolled independently. */
  private pushSeatVariants(): void {
    const v = this.currentSectionVariantKey
    const name = this.currentSectionName
    this.bass.setSectionName(name, `${v}:r${this.seatRolls.bass}`)
    this.melody.setSectionName(name, `${v}:r${this.seatRolls.melody}`)
    this.chord.setSectionName(name, `${v}:r${this.seatRolls.chord}`)
  }

  /**
   * Reimagine ONE seat. The rest of the band is untouched — byte-identical,
   * because their motif keys did not move.
   *
   * This is the version that matters in practice. A take is rarely all bad:
   * the user's report tonight was "bass is awesomely expressive, drums killing
   * it, chords still too sparse". A global reroll would have thrown away the
   * two parts that were working to fix the two that were not.
   */
  reimagineSeat(seat: ReimagineSeat): number {
    this.seatRolls[seat] += 1
    this.pushSeatVariants()
    const roll = this.seatRolls[seat]
    orgLog('reimagine:seat', { seat, roll })
    this.publishBeat()

    // Hybrid: if this seat's row is playing a pack loop, "reimagine" means pick
    // a different clip — rebuilding the muted generator would do nothing.
    const row: LoopInstrument = seat === 'chord' ? 'chords' : seat
    if (this._rowSources[row] === 'loop') {
      this.reimagineLoopRow(row)
      return roll
    }

    const dirState = this.director.getState()
    switch (seat) {
      case 'drums':
        this.drum.loadGeneratedPattern(
          this.buildDrumHits(dirState.subGenre as HipHopSubGenre, dirState.drums.variantIndex),
          true,
        )
        break
      case 'bass':    this.replayStateToGenerator(this.bass); break
      case 'melody':  this.replayStateToGenerator(this.melody); break
      case 'chord':   this.replayStateToGenerator(this.chord); break
      case 'texture': this.replayStateToGenerator(this.texture); break
    }
    return roll
  }

  /** True while any row plays a recorded loop, which fixes the key. */
  playsLoops(): boolean {
    return Object.values(this._rowSources).includes('loop')
  }

  reimagine(): number {
    rerollSessionSalt()
    const { subGenre } = this.director.getState()
    const seed = pickBestLoop(subGenre, getConductor().getUserScale())
    rememberBeat(subGenre)
    this.castDrums(subGenre)
    const loopRows = (Object.keys(this._rowSources) as LoopInstrument[])
      .filter((r) => this._rowSources[r] === 'loop')
    // With loops in play the harmonic bed is set by the clips (or locked by
    // Sample Leads). Rolling a whole new progression would pull the band off
    // the key the loops are in — keep the harmony, reroll the parts + clips.
    if (loopRows.length === 0) getConductor().pickNewProgression()
    // Section counts start over: the new take's first verse is ITS first
    // verse, not the fourth of a take that no longer exists.
    this.sectionEntryCounts.clear()
    this.currentSectionOccurrence = 0
    this.currentSectionVariantKey = sectionVariantKey(0, this.currentSectionPass)
    for (const seat of Object.keys(this.seatRolls) as ReimagineSeat[]) this.seatRolls[seat] += 1
    this.pushSeatVariants()
    this.regenerateAll()          // rerolls the 'band' rows (loop rows skipped)
    for (const r of loopRows) this.reimagineLoopRow(r) // fresh clip per looped row
    orgLog('reimagine', { seed, loopRows })
    this.publishBeat()
    return seed
  }

  /** Play the same beat again from its first section, starting on the next downbeat. */
  fromTheTop(): void {
    if (!this.running || this.ending?.closed) return
    this.forgetEnding()
    restartSongForm()
    this.restartPending = true
  }
  private restartPending = false

  // ── Ending the beat ───────────────────────────────────────────────

  /**
   * End the beat like a song: play to the end of the riff, land on the home chord
   * together, let it ring.
   *
   * Everything is scheduled on the Transport, not counted in frames, so a tab in
   * the background ends on time too.
   * @param whenOver Called once: true when it has rung out and the band can stop,
   *   false when something else ended it first (Sleep, a new take, from the top).
   */
  endBeat(whenOver: (rangOut: boolean) => void): boolean {
    if (!this.running || this.ending) return false
    const transport = Tone.getTransport()
    const bar = transport.PPQ * 4
    // At least one whole bar to land the last line, then the end of a two-bar riff.
    let landing = Math.ceil(transport.ticks / bar) + 1
    if ((landing - getSongStartBar()) % 2 !== 0) landing += 1
    const barSec = 240 / (transport.bpm.value || 90)
    const ring = Math.max(1, Math.round(LAST_HIT_SEC / barSec))
    const ending: Ending = { closed: false, whenOver, events: [], timer: null }
    this.ending = ending
    const at = (ticks: number, run: (time: number) => void) => {
      ending.events.push(transport.scheduleOnce((time) => { if (this.ending === ending) run(time) }, `${ticks}i`))
    }
    at((landing - 1) * bar, () => {
      ending.closed = true // from here the last bar plays out as it is
      this.clearScheduledBreaks()
      for (const part of this.allParts()) part.endPartAt(landing * bar)
    })
    // Just before the hit: the texture's pad reads the chord on the bar line itself.
    at(landing * bar - 1, () => getConductor().goHome())
    at(landing * bar, (time) => {
      for (const part of this.allParts()) part.endLoopAt(time)
      if (this.drumEnabled) this.drum.playLastHit(time)
      if (this.bassEnabled) this.bass.playLastHit(time, `${ring}m`)
      if (this.chordEnabled) this.chord.playLastHit(time, `${ring}m`)
      if (this.melodyEnabled) this.melody.playLastHit(time, `${ring}m`)
      if (this.textureEnabled) this.texture.playLastHit(time, ring)
      orgLog('endBeat:lastHit', { ring })
    })
    at((landing + ring) * bar, (time) => {
      // Scheduled ahead of what is heard: wait for the ear to catch up.
      ending.timer = setTimeout(() => {
        if (this.ending !== ending) return
        this.ending = null
        whenOver(true)
      }, Math.max(0, (time - Tone.immediate()) * 1000))
    })
    orgLog('endBeat', { landing, ring })
    return true
  }
  private ending: Ending | null = null

  /** In the last bar or the last hit: too late for another beat to start over this one. */
  isClosing(): boolean { return this.ending?.closed ?? false }

  private allParts() { return [this.drum, this.bass, this.chord, this.melody, this.texture] }

  /** The ending is off, or the band has stopped. */
  private forgetEnding(): void {
    for (const part of this.allParts()) part.clearEnding()
    const ending = this.ending
    if (!ending) return
    this.ending = null
    for (const id of ending.events) Tone.getTransport().clear(id)
    if (ending.timer !== null) clearTimeout(ending.timer)
    ending.whenOver(false)
  }

  /** The bar before the top: announce the first section, like any section change. */
  private beginRestart(): void {
    this.restartPending = false
    this.clearScheduledBreaks()
    this.clearSectionDirectives() // written for the song before
    this.drum.setKickVelocityMultiplier(this.kickVelocityMultiplier) // a cleared break may have owned the settle
    this.sectionEntryCounts.clear()
    this.currentSectionOccurrence = 0
    this.currentSectionPass = 0
    this.currentSectionVariantKey = sectionVariantKey(0, 0)
    this.introStartBar = -1
    this.lastArrangementBar = -1
    this.lastPlanSectionLoadBar = -1
    this.lastArrangementSection = ''
    this.harmonyReadyForBar = 0
    this.director.restartForm()
    getConductor().rewind()
    this.melody.resetFreeplayCounter()
    this.bass.restartPart()
    this.melody.restartPart()
    this.chord.restartPart()
    // With Song Mode on, the section change below builds the drums.
    if (!this.arrangementEnabled && this.drumEnabled) {
      const { subGenre, drums } = this.director.getState()
      this.drum.loadGeneratedPattern(this.buildDrumHits(subGenre as HipHopSubGenre, drums.variantIndex), true)
    }
    orgLog('fromTheTop', {})
  }

  /** Force all generators to rebuild their patterns with current physics. */
  regenerateAll(): void {
    if (!this.lastPhysics) return
    const physics = this.lastPhysics
    const orgState = this.lastOrganism?.current ?? OState.Breathing
    const live = Tone.getTransport().state === 'started'

    // Drums use buildDrumHits (freeplay) so the pattern source is consistent
    // with start() and onSubGenreChange.  buildDrumHits auto-shares kick
    // anchors + pocket with bass/chords/melody.
    // Hybrid: a row sourced to 'loop' plays its pack clip — rebuilding its
    // generator part would either do nothing or double the loop. Only the
    // 'band' rows re-derive here. (Loop rows are re-rolled by swapping clips —
    // see reimagineLoopRow.)
    const isBand = (r: LoopInstrument) => this._rowSources[r] === 'band'

    const dirState = this.director.getState()
    if (isBand('drums')) {
      this.drum.loadGeneratedPattern(
        this.buildDrumHits(dirState.subGenre as HipHopSubGenre, dirState.drums.variantIndex),
        true,
      )
    }

    if (live) {
      if (isBand('bass'))    this.later(() => this.bass.onStateTransition(orgState, physics), 80)
      if (isBand('melody'))  this.later(() => this.melody.onStateTransition(orgState, physics), 160)
      if (isBand('texture')) this.later(() => this.texture.onStateTransition(orgState, physics), 220)
      if (isBand('chords'))  this.later(() => {
        this.syncLeadBusyToChords()
        this.chord.onStateTransition(orgState, physics)
      }, 280)
      return
    }

    if (isBand('bass'))    this.bass.onStateTransition(orgState, physics)
    if (isBand('melody'))  this.melody.onStateTransition(orgState, physics)
    if (isBand('texture')) this.texture.onStateTransition(orgState, physics)
    if (isBand('chords')) {
      this.syncLeadBusyToChords()
      this.chord.onStateTransition(orgState, physics)
    }
  }

  /**
   * Reimagine a row that's playing a pack loop: swap it to a DIFFERENT clip
   * from the same pack (that row's pool). This is what "reimagine" means for a
   * looped part — a band reroll would change nothing you can hear. Returns
   * false when there's no pack, the row isn't looped, or the pool has only one
   * clip (nothing else to pick).
   */
  private reimagineLoopRow(row: LoopInstrument): boolean {
    const pack = this._loopPack
    if (!pack || this._rowSources[row] !== 'loop') return false
    const pool = pack.loops[row] ?? []
    if (pool.length < 2) return false

    const gen = this.generatorFor(row)
    const currentId = gen.getCurrentLoopClip()?.id
    const curIdx = Math.max(0, pool.findIndex((c) => c.id === currentId))
    const seatKey: ReimagineSeat = row === 'chords' ? 'chord' : row
    // Rotate by this seat's roll count so repeated presses walk the pool
    // instead of flipping between the same two clips.
    const roll = Math.max(1, this.seatRolls[seatKey] ?? 1)
    let next = pool[(curIdx + roll) % pool.length]
    if (!next || next.id === currentId) next = pool.find((c) => c.id !== currentId) ?? next
    if (!next || next.id === currentId) return false

    void gen.swapLoop(next)

    // If this looped row is the Sample Lead, its analyzed DNA just changed —
    // relock the Conductor + song cell to the new clip so the band follows it.
    if (this._sampleLeadRow === row) {
      this._currentScene = { ...(this._currentScene ?? {}), [row]: next.id } as LoopScene
      this.setSampleLead(row)
    }
    return true
  }

  /** Band-awareness relay: the melody's occupied slots → the chords, so the
   *  comp dodges the LEAD the same way it dodges the kick. Same push channel
   *  as setKickAnchors; melody off means nothing to dodge. */
  private syncLeadBusyToChords(): void {
    this.chord.setLeadBusySlots(this.melodyEnabled ? this.melody.getBusySlots16ths() : [])
  }

  /** Prime one audible frame after a forced startup transition. */
  primeFrame(physics: PhysicsState, organism: OrganismState): void {
    this.lastPhysics = physics
    this.lastOrganism = organism
    this.lastFrameTime = 0
    this.onFrame(physics, organism)
  }

  /** Rebuild only the melody against the current rhythm/harmony. */
  regenerateMelody(): void {
    if (!this.lastPhysics) return
    const state = this.lastOrganism?.current ?? OState.Flow
    this.melody.onStateTransition(state, this.lastPhysics)
  }

  lockChordProgression(): void  { this.chord.lockProgression() }
  unlockChordProgression(): void { this.chord.unlockProgression() }

  setInstrumentPerformer(
    role: 'lead' | 'bass' | 'chord' | 'texture',
    instrumentId: InstrumentPerformerId | null,
  ): void {
    if (role === 'lead') {
      this.melody.setInstrumentPerformer(instrumentId)
      return
    }
    if (role === 'bass') {
      this.bass.setInstrumentPerformer(instrumentId)
      return
    }
    if (role === 'texture') {
      this.texture.setInstrumentPerformer(instrumentId)
      return
    }
    this.chord.setInstrumentPerformer(instrumentId)
  }

  setFeaturedPerformance(feature: FeaturedPerformance): void {
    if (this.featuredPerformance === feature) return
    this.featuredPerformance = feature
    const leadIsForeground = feature === 'melody' || feature === 'melody-chords'
    this.chord.setLeadPocketed(leadIsForeground)
    this.texture.setLeadPocketed(leadIsForeground || feature === 'chord')
    this.texture.setFeaturedTexture(feature === 'texture')
    // Featuring a part is what lets it solo out of the locked loop.
    this.applyPhraseLocks()
    this.updateSoloStates()
    if (feature !== 'none') {
      // A Full Song feature uses the existing producer section arc.
      this.setArrangementEnabled(true)
    }
    // Melody + Chords is the explicit ASK for the two players to trade phrases,
    // so it is the one place the instrumental duet turns on — and it turns back
    // off with the feature instead of leaking into every later take.
    this.instrumentalDuetEnabled = feature === 'melody-chords'
    this.lastArrangementBar = -1

    // Apply intent now as well as at the next bar. These existing section hooks
    // rebuild the current phrase/comp once; no parallel sequencer is introduced.
    const section = this.director.getState().section || 'verse'
    this.later(() => {
      if (feature === 'melody' || feature === 'melody-chords') {
        this.melody.onSectionChange(section, 'lead' as MelodyBehavior)
      } else if (feature === 'chord' || feature === 'texture') {
        this.melody.onSectionChange(section, 'hint' as MelodyBehavior)
      } else {
        this.melody.onSectionChange(section)
      }
    }, 0)
    this.later(() => this.chord.onSectionChange(section), 80)
  }

  getFeaturedPerformance(): FeaturedPerformance {
    return this.featuredPerformance
  }

  /**
   * Fully dispose all four generators and free their Tone.js audio nodes.
   * Call this in the useEffect cleanup instead of reset() to prevent node leaks
   * when OrganismProvider re-mounts (userId / inputSource / autoEnergy change).
   */
  dispose(): void {
    this.disposed = true
    this.clearPendingTimers()
    // Unsubscribe from physics/state before disposing generators so the
    // circular reference (physics → orchestrator → generators) is broken.
    this.unsubPhysics?.()
    this.unsubOrganism?.()
    this.unsubTransition?.()
    this.unsubChordBridge?.()
    this.unsubStyle?.()
    this.unsubDirectorSubGenre?.()
    this.unsubDirectorSection?.()
    this.unsubDirectorMutation?.()
    this.unsubPhysics    = null
    this.unsubOrganism   = null
    this.unsubTransition = null
    this.unsubChordBridge = null
    this.unsubStyle = null
    this.unsubDirectorSubGenre = null
    this.unsubDirectorSection  = null
    this.unsubDirectorMutation = null
    this.director.dispose()

    const transport = Tone.getTransport()
    this.scheduledBreakEventIds.forEach(id => {
      try { transport.clear(id) } catch { /* */ }
    })
    this.scheduledBreakEventIds = []
    this.lastScheduledBreakBar = -1

    this.stop()
    for (const { gate } of this.outputPlugs) gate.dispose()
    this.outputPlugs.length = 0
    this.drum.dispose()
    this.bass.dispose()
    this.melody.dispose()
    this.texture.dispose()
    this.chord.dispose()
    this.lastPhysics     = null
    this.lastOrganism    = null
    this.physicsEngineRef = null
  }

  reset(): void {
    this.stop()   // stop() now resets all generators
    this.lastPhysics  = null
    this.lastOrganism = null
  }

  getOutput(): GeneratorOutput | null {
    if (!this.lastPhysics) return null
    const now = performance.now()
    return {
      drum:    this.drum.getActivityReport(now),
      bass:    this.bass.getActivityReport(now),
      melody:  this.melody.getActivityReport(now),
      texture: this.texture.getActivityReport(now),
      chord:   this.chord.getActivityReport(now),
    }
  }

  // ── Performer-driven reactions ────────────────────────────────────
  //
  // Called by OrganismProvider whenever a new PerformerState is available.
  // Maps performer characteristics onto generator parameters so Astutely
  // musically responds to the human in real time.

  applyPerformerState(performer: import('../audio/types').PerformerState): void {
    // Feed performer features to melody/chord generators for intelligent dynamics
    if (this.melodyEnabled) this.melody.setPerformerFeatures(
      performer.energy,
      performer.spectralBrightness,
      performer.syllabicRate,
    )
    if (this.chordEnabled) this.chord.setPerformerEnergy(performer.energy)

    // Performer adjustments are computed as FRESH multipliers each frame —
    // they do NOT compound on top of stored multipliers.

    // 1. Energy → kick punch + melody presence
    const energyBias = 0.7 + performer.energy * 0.5   // 0.7–1.2
    const kickMult = Math.min(
      1.25,
      this.kickVelocityMultiplier * energyBias,
    )
    this.drum.setKickVelocityMultiplier(kickMult)

    // 2. Syllabic rate → hi-hat density, layered on top of the section arc.
    // hatArcMultiplier is updated once per bar by onArrangementBar; combining
    // here ensures performer reactivity rides the arc rather than clobbering it.
    const normalSyllabic = Math.min(1, performer.syllabicRate / 8)
    const hatPerformance = Math.max(0.4, Math.min(1.15, 0.5 + normalSyllabic * 0.6))
    this.drum.setHatDensityMultiplier(
      this.hatDensityMultiplier * this.hatArcMultiplier * hatPerformance,
    )

    // 3. Breathing / rest — REMOVED (Part 2). Per-frame melody/texture volume
    // writes (and the breathing drum-duck) were mix-fader meddlers that made the
    // band swell and duck on its own. The MixEngine owns the mix now; melody and
    // texture levels are set once via their setters, not per performer frame.

    // 4. Phrase downbeat → accent kick (one-shot, not cumulative)
    if (performer.phraseBar === 0 && performer.phrasePosition < 0.1) {
      this.drum.setKickVelocityMultiplier(Math.min(1.5, kickMult * 1.15))
    }

    // 5. The Duet — answer the MC in the gaps (call-and-response). Distinct from
    // the WOW layer (which mimics beatbox onsets in the drum layer); this is the
    // band's HARMONIC/MELODIC reply, cued by the Conductor.
    this.maybeAnswerInGap(performer)
  }

  /**
   * The Duet decision + execution. The Conductor's planAnswer() decides WHAT to
   * play (and whether now is the moment); the orchestrator owns the rising-edge
   * detection + throttle, and schedules the answer on the next 8th so it lands on
   * the beat, inside the gap.
   */
  private maybeAnswerInGap(performer: PerformerState): void {
    if (!this.duetEnabled) return
    const now = performance.now()
    const cue = planAnswer(performer, {
      wasBreathing:      this.duetWasBreathing,
      msSinceLastAnswer: now - this.duetLastAnswerMs,
    })
    this.duetWasBreathing = performer.breathingNow
    if (!cue) return
    this.duetLastAnswerMs = now
    this.executeDuetCue(cue)
  }

  /**
   * Instrumental Duet decision. Runs every frame from processFrame: watches
   * how long the melody has been resting (its own phrase-end signal) and, on
   * the rising edge of a real rest, cues a chord stab through the SAME
   * executeDuetCue path as the vocal Duet. Gated off while an MC is active —
   * the vocal Duet owns the conversation then.
   */
  private maybeAnswerMelodyRest(voiceActive: boolean): void {
    if (!this.instrumentalDuetEnabled || !this.melodyEnabled || !this.chordEnabled) {
      this.instDuetWasQuiet = false
      return
    }
    const transport = Tone.getTransport()
    if (transport.state !== 'started') {
      this.instDuetWasQuiet = false
      return
    }
    const lastNoteEnd = this.melody.getLastNoteEndSec()
    if (lastNoteEnd <= 0) {
      // Melody hasn't played yet this run — nothing to answer.
      this.instDuetWasQuiet = false
      return
    }

    const beatSec = 60 / (transport.bpm.value || 90)
    const restSec = Tone.now() - lastNoteEnd
    const cue = planInstrumentalAnswer({
      melodyRestSec: restSec,
      beatSec,
      wasQuiet: this.instDuetWasQuiet,
      msSinceLastAnswer: performance.now() - this.instDuetLastAnswerMs,
      voiceActive,
      section: this.director.getState().section,
    })
    this.instDuetWasQuiet = melodyIsQuiet(restSec, beatSec)
    if (!cue) return
    this.instDuetLastAnswerMs = performance.now()
    this.executeDuetCue(cue)
  }

  /** Fire a Duet cue, quantized to the next 8th so the reply lands on the beat. */
  private executeDuetCue(cue: DuetCue): void {
    const fire = (time: number) => {
      if (cue.answer === 'phrase' && this.melodyEnabled) {
        this.melody.triggerAnswerLick(time, cue.velocity)
      } else if (cue.answer === 'stab' && this.chordEnabled) {
        this.chord.triggerAnswerStab(time, cue.velocity)
      }
    }

    const transport = Tone.getTransport()
    if (transport.state === 'started') {
      // Quantize to the next 8th-note boundary (ticks) so the answer is on-grid.
      const ticksPerEighth = transport.PPQ / 2
      const nextEighth = Math.ceil((transport.ticks + 1) / ticksPerEighth) * ticksPerEighth
      try {
        transport.scheduleOnce((time) => fire(time), `${nextEighth}i`)
        return
      } catch { /* scheduling raced a stop — fall through to immediate */ }
    }
    // Transport idle: just answer now (still musical against a held gap).
    fire(Tone.now() + 0.02)
  }

  /**
   * Apply a SelfListenReport — Astutely corrects itself based on what
   * it hears from its own output (powered by WebEar-grade pcmAnalyzer).
   */
  applySelfListenReport(report: import('../audio/types').SelfListenReport): void {
    if (report.isSilent) return  // nothing playing yet

    // Part 2: self-listen is now READ-ONLY ears. The volume-correction and
    // band-balancing WRITE paths were an unstable auto-mix loop (no setpoint →
    // oscillation) that fought the MixEngine. Removed. The report still flows
    // to the HUD / Astutely via the provider's onReport broadcast; only
    // non-audio diagnostics remain here.
    if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
      const lowWeight = report.bandEnergy.sub + report.bandEnergy.bass
      if (lowWeight > 0.7) {
        console.debug('[SelfListen] Muddy mix detected')
      }
      if (report.hasDcOffset) {
        console.debug(`[SelfListen] DC offset: ${report.dcOffset.toFixed(4)}`)
      }
    }
  }

  // ── Reactive mutation methods (Section 05) ────────────────────────

  /** The Density slider: how much the band plays. The kick and snare always hold the beat. */
  setDensityAmount(amount: number): void {
    this.drum.setHatAmount(amount)
    this.bass.setPartAmount(amount)
    this.chord.setPartAmount(amount)
    this.melody.setPartAmount(amount)
  }

  /** A part's octave slider: whole octaves, 0 is where the band puts it. */
  setPartOctaves(part: OctavePart, octaves: number): void {
    this[part].setOctaves(readOctave(part, octaves))
  }

  /** A part's Note length slider: how long its notes ring. */
  setNoteLength(part: LengthPart, amount: number): void {
    this.noteLengths[part] = amount
    this.applyNoteLength()
  }
  private noteLengths: PartLengths = { ...AS_WRITTEN }

  /** Notes may ring as long as their chord does, so this follows the style's harmony. */
  private applyNoteLength(): void {
    this.chord.setNoteLength(this.noteLengths.chord, this.barsPerChord)
    this.melody.setNoteLength(this.noteLengths.melody, this.barsPerChord)
  }

  setHatDensityMultiplier(multiplier: number): void {
    this.hatDensityMultiplier = Math.max(0, multiplier)
    this.drum.setHatDensityMultiplier(this.hatDensityMultiplier)
  }

  setKickVelocityMultiplier(multiplier: number): void {
    this.kickVelocityMultiplier = Math.max(0, multiplier)
    this.drum.setKickVelocityMultiplier(this.kickVelocityMultiplier)
  }

  setBassVolumeMultiplier(multiplier: number): void {
    this.bassVolumeMultiplier = Math.max(0, multiplier)
    this.bass.applyVolumeMultiplier(this.bassVolumeMultiplier)
  }

  setMelodyPitchOffset(semitones: number): void {
    this.melodyPitchOffset = Math.round(semitones)
    this.melody.applyPitchOffset(semitones)
  }

  setMelodyVolumeMultiplier(multiplier: number): void {
    this.melodyVolumeMultiplier = Math.max(0, multiplier)
    this.melody.applyVolumeMultiplier(this.melodyVolumeMultiplier)
  }

  setTextureVolumeMultiplier(multiplier: number): void {
    this.textureVolumeMultiplier = Math.max(0, multiplier)
    this.texture.applyVolumeMultiplier(
      this.textureEnabled ? this.textureVolumeMultiplier : 0,
    )
  }

  applyReactiveMultipliers(output: {
    hatDensityMultiplier?: number
    kickVelocityMultiplier?: number
    bassVolumeMultiplier?: number
    melodyPitchOffsetSemitones?: number
    melodyVolumeMultiplier?: number
    textureVolumeMultiplier?: number
  }): void {
    // Part 2: the live mix is owned by MixEngine (mastered channel strips +
    // limiter). The per-frame reactive VOLUME path is removed — it fought the
    // channel strips and oscillated ("everyone in their own direction").
    // Only the non-mix pitch offset is still honored.
    if (output.melodyPitchOffsetSemitones != null) {
      this.setMelodyPitchOffset(output.melodyPitchOffsetSemitones)
    }
  }

  /** Enable or disable individual generators — disabled generators stop their
   *  Tone.Part immediately and skip onStateTransition until re-enabled.
   *  Re-enabling replays the current organism state so the generator restarts.
   *  All methods are idempotent — calling with the same value twice is a no-op. */
  private drumEnabled:   boolean = true
  private bassEnabled:   boolean = true
  private melodyEnabled: boolean = true
  private chordEnabled:  boolean = true

  private replayStateToGenerator(generator: { onStateTransition: (to: OState, physics: PhysicsState) => void }): void {
    if (!this.lastPhysics || !this.lastOrganism) return
    generator.onStateTransition(this.lastOrganism.current, this.lastPhysics)
  }

  setDrumEnabled(enabled: boolean): void {
    if (this.drumEnabled === enabled) return
    this.drumEnabled = enabled
    this.drum.setEnabled(enabled)
    if (enabled) {
      const state = this.director.getState()
      this.drum.loadGeneratedPattern(this.buildDrumHits(state.subGenre as HipHopSubGenre, state.drums.variantIndex), true)
    }
    this.updateSoloStates()
  }

  setBassEnabled(enabled: boolean): void {
    if (this.bassEnabled === enabled) return
    this.bassEnabled = enabled
    this.bass.setEnabled(enabled)
    if (enabled) this.later(() => this.replayStateToGenerator(this.bass), 50)
    this.updateSoloStates()
  }

  setMelodyEnabled(enabled: boolean): void {
    if (this.melodyEnabled === enabled) return
    this.melodyEnabled = enabled
    this.melody.setEnabled(enabled)
    if (enabled) this.later(() => this.replayStateToGenerator(this.melody), 120)
    this.updateSoloStates()
  }

  setChordEnabled(enabled: boolean): void {
    if (this.chordEnabled === enabled) return
    this.chordEnabled = enabled
    this.chord.setEnabled(enabled)
    if (enabled) this.later(() => this.replayStateToGenerator(this.chord), 180)
    this.updateSoloStates()
  }

  private updateSoloStates(): void {
    const activeCount = 
      (this.drumEnabled ? 1 : 0) +
      (this.bassEnabled ? 1 : 0) +
      (this.melodyEnabled ? 1 : 0) +
      (this.chordEnabled ? 1 : 0)
    
    const leadSolo =
      (activeCount === 1 && this.melodyEnabled) ||
      this.melodyOnlyMode ||
      this.featuredPerformance === 'melody' ||
      this.featuredPerformance === 'melody-chords'
    const bassSolo = (activeCount === 1 && this.bassEnabled)
    const drumSolo = (activeCount === 1 && this.drumEnabled)
    const chordSolo = (activeCount === 1 && this.chordEnabled)

    this.melody.setSoloMode(leadSolo)
    this.bass.setSoloMode(bassSolo)
    this.drum.setSoloMode(drumSolo)
    this.chord.setSoloMode(chordSolo)
    // Solo state decides whether a part is locked to its loop, so the locks are
    // resolved here too rather than only on the Beat Mode / feature toggles.
    this.applyPhraseLocks()
  }

  /** Enable or disable the texture generator entirely. */
  setTextureEnabled(enabled: boolean): void {
    this.textureEnabled = enabled
    this.texture.setEnabled(enabled)
    if (!enabled) {
      this.texture.applyVolumeMultiplier(0)
    } else {
      // applyVolumeMultiplier PERSISTS the value (TextureGenerator sets
      // this.textureVolumeMultiplier = m), so the disable branch above writes 0 into
      // the generator's own field. Without this restore, Texture off -> on left the
      // pad/keys permanently silent at multiplier 0 while every UI control said it
      // was on. Same shape as setMelodyOnly's restore path just above.
      this.texture.applyVolumeMultiplier(this.textureVolumeMultiplier)
      // VOLUME is only half of it. While disabled, every applyArrangement pass
      // writes 0 into the ARRANGEMENT multiplier (`textureEnabled ? mult : 0`),
      // and nothing rewrites it until the next SECTION CHANGE — up to 16 bars
      // of silence after the user turns texture back on, with the UI insisting
      // it is on. Restore the section's own value now so the pad returns at the
      // moment it is asked for.
      this.texture.applyArrangementMultiplier(this.lastTextureArrangementMultiplier)
    }
  }

  isTextureEnabled(): boolean {
    return this.textureEnabled
  }

  /** REACTIVE = the band responds to the MC's voice (thins out, drops energy,
   *  answers rests). STEADY = it plays through like a produced beat. See onFrame
   *  for the full list of behaviours this gates. */
  setVoiceReactive(enabled: boolean): void {
    this.voiceReactive = enabled
  }

  isVoiceReactive(): boolean {
    return this.voiceReactive
  }

  /**
   * Melody-only mode — silences drums, bass, and texture so the melody
   * generator plays solo. Ideal for freestyling: the user hears only the
   * melodic hook and can rap/sing over it without competing rhythms.
   *
   * Calling with `false` restores the normal arrangement multipliers.
   */
  private melodyOnlyMode = false
  private savedDrumMult  = 1.0
  private savedBassMult  = 1.0

  setMelodyOnly(enabled: boolean): void {
    if (enabled === this.melodyOnlyMode) return
    this.melodyOnlyMode = enabled
    if (enabled) {
      // Save current multipliers so we can restore them later
      this.savedDrumMult = this.kickVelocityMultiplier
      this.savedBassMult = this.bassVolumeMultiplier
      // Silence drums, bass, texture — kill BOTH arrangement and volume chains
      // so a quiet arrangement section can't leave melody muted alongside them.
      this.drum.applyArrangementMultiplier(0)
      this.bass.applyArrangementMultiplier(0)
      this.texture.applyArrangementMultiplier(0)
      this.texture.applyVolumeMultiplier(0)
      // Force melody and chord arrangement multipliers ON — otherwise an
      // arrangement section that had melody at 0 would keep it muted until
      // the next bar boundary.
      this.melody.applyArrangementMultiplier(1)
      this.chord.applyArrangementMultiplier(0.5)
      this.melody.applyVolumeMultiplier(Math.min(1.4, this.melodyVolumeMultiplier * 1.2))
      this.chord.applyVolumeMultiplier(0.5)
    } else {
      // Restore — clear arrangement caches so applyArrangement re-evaluates.
      this.drum.applyArrangementMultiplier(1.0)
      this.bass.applyArrangementMultiplier(1.0)
      this.texture.applyArrangementMultiplier(1.0)
      this.melody.applyArrangementMultiplier(1.0)
      this.chord.applyArrangementMultiplier(1.0)
      if (this.textureEnabled) this.texture.applyVolumeMultiplier(this.textureVolumeMultiplier)
      this.melody.applyVolumeMultiplier(this.melodyVolumeMultiplier)
      // Was hardcoded 1.0 — it discarded whatever the user had set on the chord
      // slider every time Melody-Only was switched off.
      this.chord.applyVolumeMultiplier(this.chordVolumeMultiplier)
    }
    // Force applyArrangement to re-evaluate on next bar so multipliers
    // converge to the current section.
    this.lastArrangementBar = -1
    this.lastPlanSectionLoadBar = -1
    this.harmonyReadyForBar = -1
    this.updateSoloStates()
  }

  isMelodyOnly(): boolean { return this.melodyOnlyMode }

  /** Enable/disable the Duet (the band answering the MC in the gaps). On by
   *  default; a UI toggle or a "no interruptions" recording mode can turn it off. */
  setDuetEnabled(enabled: boolean): void {
    this.duetEnabled = enabled
  }

  isDuetEnabled(): boolean { return this.duetEnabled }

  /**
   * Enable musician-style staggered instrument entry for the next start.
   * When true, melody+chords enter first; bass follows at bar 2; drums at bar 4;
   * full groove from bar 6. Disabled instantly restores all multipliers to 1.
   */
  setProgressiveIntroEnabled(enabled: boolean): void {
    if (this.progressiveIntroEnabled === enabled) return
    this.progressiveIntroEnabled = enabled
    this.introStartBar = -1
    if (!enabled && !this.arrangementEnabled && !this.melodyOnlyMode) {
      this.drum.applyArrangementMultiplier(1.0)
      this.bass.applyArrangementMultiplier(1.0)
      this.chord.applyArrangementMultiplier(1.0)
      this.melody.applyArrangementMultiplier(1.0)
      this.texture.applyArrangementMultiplier(this.textureEnabled ? 1.0 : 0)
    }
  }

  isProgressiveIntroEnabled(): boolean { return this.progressiveIntroEnabled }

  /** Set the emotional intent on the melody — shapes dynamics and scale.
   *  'sad' = natural minor, contained velocity; 'beautiful' = lush 7ths/9ths. */
  setMelodyEmotionalIntent(intent: 'sad' | 'beautiful' | null): void {
    this.melody.setEmotionalIntent(intent)
  }

  // ── Mix engine connection methods (Section 06) ────────────────────

  /**
   * Beat Mode. The section arc keeps running — harmony, texture, turnarounds
   * and the pre-drop break are all untouched — but the rhythm section stops
   * moving. Deliberately NOT coupled to Song Mode in either direction: the
   * Feature/Song-Mode pair already showed that two flags which force each
   * other are impossible to reason about. With the arrangement off this is
   * simply inert, and jam mode behaves exactly as before.
   */
  setBeatModeEnabled(enabled: boolean): void {
    if (this.beatModeEnabled === enabled) return
    this.beatModeEnabled = enabled
    orgLog('beatMode:toggle', { enabled })
    // Loops are the DEFAULT for every part; soloing is a role a part takes.
    // The melody's phrase counter was the one part still re-rolling on every
    // chord change, so it never read as a loop. It locks with the rest — unless
    // it is the featured performer, in which case it is supposed to develop.
    this.applyPhraseLocks()
    // Force applyArrangement to re-evaluate on the next call rather than
    // short-circuiting on an unchanged bar number.
    this.lastArrangementBar = -1

    // ── Jam mode: Beat Mode IS the beat machine (spec A.3) ──
    if (!this.arrangementEnabled) {
      if (enabled) {
        // Re-arm the build so it is audible on EVERY flip, not only at session
        // start — the user's report was that enabling it changed nothing.
        this.introStartBar = -1
        // Commit the band to a fresh, mutually consistent set of loops at the
        // moment he asked for one. Same lock/pass mechanism the sectioned path
        // uses, so cohesion comes from the existing song cell + Conductor
        // rather than five independent re-rolls.
        this.currentSectionPass++
        this.currentSectionVariantKey = sectionVariantKey(
          this.currentSectionOccurrence, this.currentSectionPass,
        )
        this.bass.setSectionName(this.currentSectionName, this.currentSectionVariantKey)
        this.melody.setSectionName(this.currentSectionName, this.currentSectionVariantKey)
        this.chord.setSectionName(this.currentSectionName, this.currentSectionVariantKey)
      } else {
        // Leaving mid-build must not strand a part silent — nothing else writes
        // these multipliers in jam mode. Same class of bug as the density that
        // setArrangementEnabled(false) used to leave behind (spec A.2).
        this.introStartBar = -1
        this.drum.applyArrangementMultiplier(1)
        this.drum.setSectionDensity(1)
        this.sectionDensityLevel = 1
        this.bass.applyArrangementMultiplier(1)
        this.chord.applyArrangementMultiplier(1)
        this.melody.applyArrangementMultiplier(1)
        this.lastTextureArrangementMultiplier = 1
        this.texture.applyArrangementMultiplier(this.textureEnabled ? 1 : 0)
      }
      return
    }

    // ── Song Mode: the A.2 behaviour, unchanged ──
    if (!enabled) return
    // Apply now rather than waiting for the next bar tick, so the floor comes
    // back the moment it is asked for instead of one section later.
    this.drum.applyArrangementMultiplier(1)
    this.drum.setSectionDensity(1)
    this.bass.applyArrangementMultiplier(1)
    this.sectionDensityLevel = 1
  }

  isBeatModeEnabled(): boolean { return this.beatModeEnabled }

  /** How many bars a chord holds in jam mode (1, 2 or 4). By ear only. */
  setBarsPerChord(bars: number): number {
    const n = Math.max(1, Math.min(8, Math.round(bars)))
    this.barsPerChord = n
    this.applyNoteLength()
    orgLog('harmonicRhythm', { barsPerChord: n })
    return n
  }

  getBarsPerChord(): number { return this.barsPerChord }

  /** Who is playing a locked loop and who is developing.
   *
   *  In Beat Mode every part is a loop by default — that is what makes it a
   *  tune the ear can learn, and the user's report ("i cant tell if they are
   *  playing a loop... not actually a tune") was the melody being the lone
   *  exception. A FEATURED part is the one that gets to solo, so it keeps its
   *  developing stream. Outside Beat Mode nothing is locked: the melody is the
   *  soloist by default, as before.
   *
   *  Only the melody has a develop-vs-lock stream today. Featuring chords or
   *  texture changes their role and level but cannot yet make them solo, and
   *  drums/bass cannot be featured at all — `FeaturedPerformance` has no case
   *  for them. See spec A.3; that is the next piece, not a silent omission. */
  /** Which seat carries the repeating hook. The other one is free to move.
   *
   *  Decided by ear 2026-08-17: with the melody locked, the user heard it
   *  "loop and evolve at the same time" and proposed the flip — "maybe its the
   *  chords that should have this loop and we allow melody to do its thing."
   *  That is the chords-as-the-hook model: most beats use keys/pads as the
   *  hook and let the lead answer around it, while the Organism was built
   *  melody-led. The chord seat already defaults to 'lead' in jam mode for the
   *  same reason.
   *
   *  Chords need no lock — their comp is already stable per section (the
   *  A-A-A' compCounter only fires on the legacy bars<=1 path, and the live
   *  comp is built with bars: 4). So this seat choice reduces to: does the
   *  MELODY hold still? */
  /** Does the melody repeat its phrase, or keep moving? */
  private melodyLoops = true
  /** How many 4-bar loops a melody phrase holds before it varies.
   *
   *  Not a switch between frozen and free — both of those have been tried and
   *  rejected. An EVOLVER: the same figure for this many loops, then a
   *  variation of it, then back. 4 loops = 16 bars at the default, long enough
   *  to learn and short enough to stay alive. By ear: __melodyEvolve(n). */
  private melodyEvolveLoops = 4

  private hookSeat: HookSeat = 'chord'

  /** Move the hook to the other seat. One line by design — this is a by-ear
   *  choice, not a tuned constant, and it should stay trivial to A/B. */
  setHookSeat(seat: HookSeat): void {
    if (this.hookSeat === seat) return
    this.hookSeat = seat
    orgLog('hookSeat', { seat })
    this.applyHookRoles()
    this.applyPhraseLocks()
  }

  getHookSeat(): HookSeat { return this.hookSeat }

  /** Loops a melody phrase holds before varying (0 = locked forever; 1..32 = vary every N loops). */
  setMelodyEvolveLoops(loops: number): number {
    if (!Number.isFinite(loops) || loops <= 0) {
      this.melodyEvolveLoops = 0
      this.melody.setRiffLoops(0)
      this.chord.setChanges(false)
      this.melody.setPhraseVariation(0)
      this.melody.setPhraseLocked(true)
      orgLog('melodyEvolve', { loops: 0, locked: true })
      return 0
    }
    this.melodyEvolveLoops = Math.max(1, Math.min(32, Math.round(loops)))
    this.melody.setRiffLoops(this.melodyEvolveLoops)
    this.chord.setChanges(true)
    this.applyPhraseLocks()
    orgLog('melodyEvolve', { loops: this.melodyEvolveLoops })
    return this.melodyEvolveLoops
  }

  getMelodyEvolveLoops(): number { return this.melodyEvolveLoops }

  /** Melody repeats its phrase (true) or keeps developing (false). By ear. */
  setMelodyLoops(loops: boolean): boolean {
    this.melodyLoops = loops
    orgLog('melodyLoops', { loops })
    this.applyPhraseLocks()
    return this.melodyLoops
  }

  getMelodyLoops(): boolean { return this.melodyLoops }

  /** The seat holding the hook LEADS; the other two support.
   *
   *  Role is what the generators already read to decide foreground vs
   *  background — chord density floors on 'lead', the comp switches to hook
   *  mode, the melody pockets itself when it is not the lead. So moving the
   *  hook is enough to move who is playing the tune; nothing new is needed. */
  private applyHookRoles(): void {
    this.chord.setRole(this.hookSeat === 'chord' ? 'lead' : 'support')
    this.melody.setRole(this.hookSeat === 'melody' ? 'lead' : 'support')
    this.bass.setRole(this.hookSeat === 'bass' ? 'lead' : 'support')
  }

  private applyPhraseLocks(): void {
    // Soloing arrives by TWO doors: `featured`, and updateSoloStates' rule that
    // the last player standing is soloing. A locked soloist is a contradiction,
    // so both doors unlock the phrase.
    const melodySolos =
      isFeaturedRole(this.featuredPerformance, 'melody') || this.melody.isSoloMode
    // Every reference loop repeats its melody phrase IDENTICALLY each cycle —
    // 13/13, whether the melody or the chords carried the hook. So the lock is
    // no longer tied to the hook seat: in Beat Mode the melody repeats unless
    // it is SOLOING, the one case where developing is the entire point.
    // hookSeat still decides who LEADS; it no longer decides who repeats.
    this.melody.setPhraseLocked(this.melodyLoops && this.beatModeEnabled && !melodySolos)
  }

  /**
   * Audition a CSBL line on the live drums.
   *
   * Loads the compiled hits and LOCKS the pattern, because the improviser rebuilds
   * on section changes and physics transitions and would otherwise overwrite the
   * audition within a bar or two. Reuses lockPattern() rather than adding a second
   * "hold this" mechanism.
   *
   * Adds no scheduler: the DrumGenerator plays these hits exactly as it plays the
   * improviser's. Returns the compile result so a caller can report the failure
   * instead of silently hearing nothing.
   */
  auditionCsbl(source: string): import('../csbl/csblToOrganism').CsblAudition {
    const result = compileCsbl(source)
    if (!result.ok) return result

    if (result.kind === 'drums') {
      // Replace only THIS voice and leave the rest of the kit playing. A vibe names
      // one part: trap.hats("2-step") is a hi-hat instruction, not a whole kit.
      // Loading its four hats as the entire pattern wiped the kick and snare, so
      // picking a hat vibe gave four quiet closed hats a bar — "i cant even hear any
      // drums if i select 2 step". Merging also lets vibes STACK, so a kit can be
      // assembled one named part at a time.
      const voice = CSBL_ROLE_TO_DRUM[result.role]
      if (!voice) return { ok: false, role: result.role, error: `No drum voice for role "${result.role}"` }
      this.drum.applyRoleHits(voice, result.hits)
      orgLog('csbl:audition', { kind: 'drums', role: result.role, voice, vibe: result.vibe, hits: result.hits.length })
      return result
    }

    if (result.kind === 'bass') {
      // The pattern supplies RHYTHM only. BassGenerator fills the pitch from the
      // Conductor's rootMidi at build time, so an auditioning bass line still
      // follows the chord changes instead of hammering one note (spec 13.6).
      this.bass.setCsblRhythm(result.steps)
      orgLog('csbl:audition', { kind: 'bass', role: result.role, vibe: result.vibe, steps: result.steps.length })
      return result
    }

    // Chords: hand DEGREES to the Conductor, which owns the key and transposes them.
    // This does not write notes into the ChordGenerator — the whole band reads the
    // Conductor, so bass and melody follow the new progression automatically instead
    // of a chord track playing against them. Locked so a section change cannot pick
    // fresh harmony out from under the audition.
    getConductor().setProgressionFromDegrees(result.degrees)
    getConductor().lockProgression()
    orgLog('csbl:audition', { kind: 'chords', role: result.role, vibe: result.vibe, degrees: result.degrees.length })
    return result
  }

  /** Apply one explicit CSBL band recipe through the existing generator paths. */
  auditionCsblRecipe(sources: readonly string[] = LINDSEY_TRAP_RECIPE): {
    ok: boolean
    results: Array<import('../csbl/csblToOrganism').CsblAudition>
  } {
    const results = sources.map((source) => this.auditionCsbl(source))
    return { ok: results.every((result) => result.ok), results }
  }

  /** Hand every role back to its improviser. */
  clearCsbl(): void {
    this.drum.unlockPattern()
    this.bass.setCsblRhythm(null)
    getConductor().unlockProgression()
    this.regenerateAll()
    orgLog('csbl:cleared', {})
  }

  /** How far the drums push and drag. 1 = as authored, 0 = metronomic. */
  setDrumHumanize(amount: number): void { this.drum.setHumanizeAmount(amount) }

  lockDrumPattern(): void   { this.drum.lockPattern() }
  unlockDrumPattern(): void { this.drum.unlockPattern() }
  isDrumPatternLocked(): boolean { return this.drum.isPatternLocked() }

  setGrooveLocked(locked: boolean): void {
    this.director.setGrooveLocked(locked)
  }

  /**
   * A sleeping band is unplugged from the mixer: the browser computes every
   * node that can reach the speakers, and the silent band cost 20-40% of the
   * audio thread. Plugged in from start() until its tails ring out after stop().
   */
  private readonly outputPlugs: { output: Tone.ToneAudioNode; destination: Tone.InputNode; gate: VoiceGate }[] = []
  private awake = false

  private connectOutput(output: Tone.ToneAudioNode, destination: Tone.InputNode): void {
    const gate = new VoiceGate(output, destination)
    this.outputPlugs.push({ output, destination, gate })
    if (this.awake) gate.open(Infinity)
  }

  private disconnectOutput(output: Tone.ToneAudioNode, destination: Tone.InputNode): void {
    const index = this.outputPlugs.findIndex((p) => p.output === output && p.destination === destination)
    if (index < 0) return
    const [{ gate }] = this.outputPlugs.splice(index, 1)
    if (gate.isOpen) output.disconnect(destination)
    gate.dispose()
  }

  private plugIn(): void {
    this.awake = true
    for (const { gate } of this.outputPlugs) gate.open(Infinity)
  }

  private unplugAfterTails(): void {
    this.awake = false
    for (const { gate } of this.outputPlugs) gate.closeAt(Tone.immediate() + SLEEP_TAIL_SEC)
  }

  connectDrumOutput(destination: Tone.InputNode): void {
    this.connectOutput(this.drum.output, destination)
  }

  disconnectDrumOutput(destination: Tone.InputNode): void {
    this.disconnectOutput(this.drum.output, destination)
  }

  connectBassOutput(destination: Tone.InputNode): void {
    this.connectOutput(this.bass.output, destination)
  }

  disconnectBassOutput(destination: Tone.InputNode): void {
    this.disconnectOutput(this.bass.output, destination)
  }

  connectMelodyOutput(destination: Tone.InputNode): void {
    this.connectOutput(this.melody.output, destination)
  }

  disconnectMelodyOutput(destination: Tone.InputNode): void {
    this.disconnectOutput(this.melody.output, destination)
  }

  connectTextureOutput(destination: Tone.InputNode): void {
    this.connectOutput(this.texture.output, destination)
  }

  disconnectTextureOutput(destination: Tone.InputNode): void {
    this.disconnectOutput(this.texture.output, destination)
  }

  connectChordOutput(destination: Tone.InputNode): void {
    this.connectOutput(this.chord.output, destination)
  }

  disconnectChordOutput(destination: Tone.InputNode): void {
    this.disconnectOutput(this.chord.output, destination)
  }

  /**
   * DIAGNOSTIC (read-only): raw output-node gain + arrangement multiplier per
   * generator. Lets __orgDebug split the silence: if `gain` ≈ 0 the signal is
   * zeroed INSIDE the generator (multiplier/output-ramp); if `gain` > 0 yet the
   * channel meter reads −inf, the break is the channel strip / wiring.
   */
  getGainReport(): Record<string, { gain: number; arr: number; on: boolean; pad?: Record<string, unknown>; part?: Record<string, unknown>; voice?: Record<string, unknown> }> {
    return {
      drum:    { gain: this.drum.output.gain.value,    arr: this.drum.getArrangementMultiplier(),    on: this.drumEnabled, part: this.drum.getPartDebug() },
      bass:    { gain: this.bass.output.gain.value,    arr: this.bass.getArrangementMultiplier(),    on: this.bassEnabled, voice: this.bass.getVoiceDebug() },
      melody:  { gain: this.melody.output.gain.value,  arr: this.melody.getArrangementMultiplier(),  on: this.melodyEnabled, part: this.melody.getPartDebug() },
      chord:   { gain: this.chord.output.gain.value,   arr: this.chord.getArrangementMultiplier(),   on: this.chordEnabled, voice: this.chord.getVoiceDebug() },
      texture: { gain: this.texture.output.gain.value, arr: this.texture.getArrangementMultiplier(), on: this.textureEnabled, pad: this.texture.getPadDebug() },
    }
  }

  /** Subscribe to chord changes for chord-aware generators. */
  onChordChange(listener: (chord: import('./patterns/ChordProgressionBank').ChordEvent, rootPitchClass: number) => void): () => void {
    return this.chord.onChordChange(listener)
  }

  /** Get the current chord from the chord generator. */
  getCurrentChord(): import('./patterns/ChordProgressionBank').ChordEvent | null {
    return this.chord.getCurrentChord()
  }

  /** Force a new chord progression pick. */
  pickNewChordProgression(): void {
    this.chord.pickNewProgression()
  }

  // ── Phase 5: ArrangementPlan ─────────────────────────────────────
  //
  // The Composer (server/services/composer.ts via Ollama, or any future
  // implementation of shared/arrangement.ts:Composer) writes a plan.
  // The plan is then handed to the Conductor here, and to ACE-Step on
  // the render endpoint. Both consume the same artifact so the live
  // performance and the rendered preview can't drift apart musically.

  /**
   * Load an ArrangementPlan. Switches the live engine into plan mode —
   * section transitions advance through `plan.sections` instead of
   * picking from the 176-entry bank. Calling this mid-session is safe;
   * the running progression continues until the next bar boundary, when
   * the section-change handler loads section 0 of the new plan.
   */
  loadArrangementPlan(plan: ArrangementPlan): void {
    getConductor().loadPlan(plan)
    // Make the live arrangement actually FOLLOW the composer's plan: section
    // durations come from plan.sections[].bars and per-channel levels from
    // slotFromPlanSection (energy/density). Without this call the plan only swapped
    // chords while section TIMING + dynamics ran off the generic PRODUCER_ARRANGEMENT
    // skeleton — i.e. "Song Mode" never really played the composed song.
    setArrangementFromPlan(plan.sections)
    // Force the next applyArrangement tick to treat this as a section
    // change so loadSection(0) actually fires through the bar-tick path
    // (the Conductor already loaded section 0 inside loadPlan, but
    // resetting lastArrangementSection ensures any plan-internal state
    // the orchestrator wants to seed on section entry gets a clean run).
    this.lastArrangementSection = ''
    this.lastPlanSectionLoadBar = -1
    this.harmonyReadyForBar = -1
  }

  /** Drop the active plan and return to jam mode (bank picker). */
  clearArrangementPlan(): void {
    getConductor().clearPlan()
    clearArrangementFromPlan()   // back to the named-template skeleton (jam mode)
    this.lastArrangementSection = ''
    this.lastPlanSectionLoadBar = -1
    this.harmonyReadyForBar = -1
  }

  /** The currently-loaded plan, or null if the engine is in jam mode. */
  /** The players on stage per seat — Render tags the ACE prompt with them. */
  getLivePerformers(): Record<'lead' | 'chord' | 'bass', InstrumentPerformerId | null> {
    return {
      lead:  this.melody.getPerformerId(),
      chord: this.chord.getPerformerId(),
      bass:  this.bass.getPerformerId(),
    }
  }

  getArrangementPlan(): ArrangementPlan | null {
    return getConductor().getActivePlan()
  }

  setChordVolumeMultiplier(multiplier: number): void {
    this.chordVolumeMultiplier = Math.max(0, multiplier)
    this.chord.applyVolumeMultiplier(this.chordVolumeMultiplier)
  }

  /**
   * Set the playing technique on the chord generator.
   * Available: 'piano-block-chord' (default), 'piano-rolled-chord',
   * 'piano-alberti', 'piano-sustained-pad', 'guitar-strum-down',
   * 'guitar-strum-up', 'guitar-arp-rolled', 'guitar-muted-stab'.
   */
  setChordTechnique(techniqueId: string, markAsOverride: boolean = true): void {
    this.chord.setTechnique(techniqueId, markAsOverride)
  }

  /**
   * Swap the chord voice to a real note-mapped multisample instrument (e.g. a
   * keys style comping on a Soulful Keys e-piano). null reverts to the performer.
   */
  setChordMultisample(noteUrls: Record<string, string> | null): void {
    this.chord.setMultisampleInstrument(noteUrls)
  }

  /**
   * Re-apply the bass + chord + melody performer voices. Called when the real-instrument
   * catalog finishes loading so a voice built on the GM fallback upgrades to its
   * real recorded multisample without waiting for the next section change.
   */
  refreshInstrumentVoices(): void {
    try { this.bass.refreshVoice() } catch { /* */ }
    try { this.chord.refreshVoice() } catch { /* */ }
    try { this.melody.refreshVoice() } catch { /* */ }
    try { this.texture.refreshVoice() } catch { /* */ }
  }

  /** Get the currently active chord technique id. */
  getChordTechnique(): string {
    return this.chord.getTechnique()
  }

  /**
   * Set melody articulation. Transforms each single-note melody event.
   * Available: 'none' (default), 'legato-slur', 'staccato-pop',
   * 'grace-flick', 'trill-ornament', 'scoop-up', 'fall-off',
   * 'double-tap', 'octave-echo', 'delayed-echo'.
   */
  setMelodyArticulation(articulationId: string, markAsOverride: boolean = true): void {
    this.melody.setArticulation(articulationId, markAsOverride)
  }

  getMelodyArticulation(): string {
    return this.melody.getArticulation()
  }

  resetMelodyArticulationOverride(): void {
    this.melody.resetArticulationOverride()
  }

  /**
   * Set bass articulation. Transforms each single-note bass event.
   * Available: 'none' (default), 'bass-slide-up', 'bass-ghost-note',
   * 'bass-octave-jump', 'bass-walking-step', 'bass-pickup',
   * 'bass-muted-pulse', 'bass-octave-walk', 'bass-drop-slide',
   * 'bass-dub-sustain'.
   */
  setBassArticulation(articulationId: string, markAsOverride: boolean = true): void {
    this.bass.setArticulation(articulationId, markAsOverride)
  }

  getBassArticulation(): string {
    return this.bass.getArticulation()
  }

  /** Freeplay switch — bass improvises from the live chord vs authored patterns. */
  setBassFreeplay(enabled: boolean): void {
    this.bass.setFreeplay(enabled)
  }

  /** Freeplay switch — melody improvises from the live chord vs authored motifs. */
  setMelodyFreeplay(enabled: boolean): void {
    this.melody.setFreeplay(enabled)
  }

  /** Freeplay switch for drums (UI: DRUMS panel pill). */
  setDrumFreeplay(enabled: boolean): void {
    if (this.drumFreeplay === enabled) return
    this.drumFreeplay = enabled
    if (this.drumEnabled && this.running) {
      const state = this.director.getState()
      this.drum.loadGeneratedPattern(this.buildDrumHits(state.subGenre as HipHopSubGenre, state.drums.variantIndex), true)
    }
  }

  /** Freeplay switch — chords comp freely vs a named technique. */
  setChordFreeplay(enabled: boolean): void {
    this.chord.setFreeplay(enabled)
  }

  resetBassArticulationOverride(): void {
    this.bass.resetArticulationOverride()
  }

  resetChordTechniqueOverride(): void {
    this.chord.resetTechniqueOverride()
  }

  /**
   * Wire the kick trigger callback for sidechain ducking.
   * The MixEngine calls this to receive a callback on every kick hit.
   */
  setKickSidechainCallback(cb: ((time: number) => void) | null): void {
    this.drum.setKickTriggerCallback(cb)
  }

  // ── Private ────────────────────────────────────────────────────────

  private onFrame(physics: PhysicsState, organism: OrganismState | null): void {
    if (!organism) return
    if (this.ending?.closed) return // the song is over: no new chords, sections or parts

    // ── STEADY vs REACTIVE (user-facing mode, default STEADY) ──
    // Seven places downstream change the music when a voice is detected: the
    // melody's behaviour/density (MelodyGenerator:700), its velocity floor (:1186),
    // its motif bank (motifSelection:36), a Lead-mode condition (:1357), the
    // chord duet answer (maybeAnswerMelodyRest below, and duet.ts:93).
    //
    // In STEADY mode we gate the SIGNAL here rather than patching all seven: they
    // all read this one field, so forcing it false makes the whole band behave as
    // if it were playing instrumentally — full energy, no backing off, no flinch.
    //
    // Why steady is the default: no record does this. As the user put it, listening
    // to a rap song you never hear the beat stop doing something because the
    // vocalist came in — the music keeps playing and the vocal goes over it.
    // Producers write the space in and mix it once; they do not duck live. The
    // reactive path is kept because a live band answering an MC is a real musical
    // idea worth having, just not the default for beats you rap over.
    if (!this.voiceReactive) {
      physics = { ...physics, voiceActive: false }
      // ...and FLOOR flowDepth. Zeroing voiceActive alone was half the job:
      // getMelodyBehavior gates density on flowDepth, which only rises when
      // someone is actually rapping. With no mic it stays ~0, so the melody fell
      // through to `return Hint` and stayed there — measured live: behavior
      // "hint", 2 events, activity pinned at 0.21, FOUR onsets in 20 seconds
      // soloed (the chords managed 107). The lead simply never played its part.
      //
      // STEADY means "plays through like a produced beat", so the band should
      // behave as if the performer is in flow: 0.55 lands in the Lead band
      // (>=0.5) while leaving REACTIVE mode's real, mic-driven depth untouched.
      // ...and FLOOR THE ALIVENESS ENVELOPE, which was the other half again.
      //
      // Every generator's level curve switches on the organism STATE:
      //   Dormant   -> 0                      (literal silence)
      //   Awakening -> 0.25 * awakeningProgress
      //   Breathing -> 0.56 * breathingWarmth
      //   Flow      -> 0.88
      // So when the creature settles, the BAND STOPS. Measured live in jam mode:
      // the drum Part stayed `started` with 117 events and never rebuilt, while its
      // output gain rode 0.31 -> 0.00 for five seconds -> 0.26 -> 0.53 -> 0.00.
      // Rendered, that is 2.5s of beat, 5.25s of digital silence, 2.5s of beat.
      // The user: "no way you can build a beat from drums that start and stop".
      //
      // The Part was never the problem, which is why instrumenting it found
      // nothing — the notes fire the whole time into a gain of zero.
      //
      // STEADY means "plays through like a produced beat", so the envelope may
      // still SHAPE dynamics but may not silence the band: Dormant is lifted to
      // Breathing, and warmth/progress are floored. Breathing now bottoms out at
      // 0.56 * 0.85 = 0.48 rather than zero. REACTIVE mode keeps the real,
      // mic-driven envelope untouched — a live band settling when nobody raps is
      // the whole point there.
      organism = {
        ...organism,
        flowDepth: Math.max(organism.flowDepth, 0.55),
        current: organism.current === OState.Dormant ? OState.Breathing : organism.current,
        breathingWarmth: Math.max(organism.breathingWarmth, 0.85),
        awakeningProgress: Math.max(organism.awakeningProgress, 1),
      }
    }

    // Throttle: physics fires at ~30fps but generators only need ~14fps.
    // Processing every frame creates 215 gain ramp evaluations/sec across 5
    // generators, flooding the Web Audio scheduler and causing crackling.
    const now = performance.now()
    if (now - this.lastFrameTime < GeneratorOrchestrator.MIN_FRAME_INTERVAL_MS) return
    this.lastFrameTime = now

    // The old auto-pilot switched the ARRANGEMENT OFF as soon as it heard a
    // voice, handing the show back to the mic. That is now exactly backwards:
    // with a locked loop, "arrangement off" means the same 4 bars for as long as
    // you rap — which is the one thing nobody wants. You need the song form MOST
    // while performing over it. The arrangement now simply stays on.

    // ── Musical Director update ──────────────────────────────────
    // The director reads physics + organism state and updates the
    // unified MusicalState. If it returns true, patterns need rebuilding.
    if (this.restartPending && getSongBar() >= -1) this.beginRestart()
    const currentBar = getSongBar()
    const needsRebuild = this.director.update(physics, organism, currentBar)

    if (needsRebuild && !this.melodyOnlyMode) {
      // Sub-genre or section changed — director already notified via events
      // which trigger onSubGenreChange / section dispatch
    }

    // Apply arrangement shaping from director state
    this.applyArrangement()

    // Process only enabled generators — disabled ones have no Tone.Part
    // and no scheduled notes, so running their frame logic wastes CPU.
    if (this.drumEnabled)   this.drum.processFrame(physics, organism)
    if (this.bassEnabled)   this.bass.processFrame(physics, organism)
    if (this.melodyEnabled) this.melody.processFrame(physics, organism)
    this.texture.setChordPerformer(this.chord.getPerformerId())
    this.texture.processFrame(physics, organism)
    if (this.chordEnabled) {
      this.syncLeadBusyToChords()
      this.chord.processFrame(physics, organism)
    }

    // Instrumental Duet: in listening mode (no MC on the mic) the chords
    // answer the melody's phrase-end rests with a comp stab.
    this.maybeAnswerMelodyRest(physics.voiceActive)

    // Density feedback loop: report generator activity levels to PhysicsEngine
    if (this.physicsEngineRef) {
      const ts = performance.now()
      this.physicsEngineRef.registerGeneratorLevel(
        this.drum.name,    this.drum.getActivityReport(ts).activityLevel
      )
      this.physicsEngineRef.registerGeneratorLevel(
        this.bass.name,    this.bass.getActivityReport(ts).activityLevel
      )
      this.physicsEngineRef.registerGeneratorLevel(
        this.melody.name,  this.melody.getActivityReport(ts).activityLevel
      )
      this.physicsEngineRef.registerGeneratorLevel(
        this.texture.name, this.texture.getActivityReport(ts).activityLevel
      )
      this.physicsEngineRef.registerGeneratorLevel(
        this.chord.name,   this.chord.getActivityReport(ts).activityLevel
      )
    }

    // Thinning: if density requests thinning, tell texture generator
    this.texture.setThinning(physics.density > 0.78)

    // Emit unified musical state for Astutely bridge
    this.emitMusicalState()

    // Live vitals for the on-screen debug HUD (OrganismDebugOverlay).
    this.emitDebugSnapshot(physics, organism, now)
  }

  // ── Director event handlers ────────────────────────────────────────

  /**
   * Called when the MusicalDirector changes sub-genre.
   * Rebuilds drum + bass patterns with the new sub-genre's vocabulary.
   */
  private onSubGenreChange(subGenre: HipHopSubGenre): void {
    // ONE pocket for the whole band: the drum pattern's sub-genre swing is the
    // groove anchor, and bass/chord/melody all swing by that same amount.
    // (Previously chords + melody swung by the physics MODE table and bass
    // stomped its sub-genre swing per state transition — on trap, drums were
    // near-straight at 0.20 while everything else dragged at 0.38, which is
    // why the generators sounded like they weren't playing together.)

    // BPM is NOT changed on sub-genre switch (2026-07-11 fire-beats).
    // The mode classifier drives sub-genre changes from physics, and each
    // sub-genre has a different BPM range — so auto-BPM was jumping 80+ BPM
    // in seconds (drill 140→trap 160→phonk 145→drill 140). BPM is set once
    // at start() or by explicit preset/user action and stays stable.
    // Sub-genre affects STYLE only: swing, pattern vocabulary, scale, kit.

    const swing = swingForSubGenre(subGenre)
    setBassSwingFromSubGenre(subGenre)
    this.chord.setSwing(swing)
    this.melody.setSwing(swing)
    const rapStyle = getRapStyle(subGenre)
    if (rapStyle) {
      this.barsPerChord = rapStyle.barsPerChord
      this.applyNoteLength()
    }
    // Tell the drum kit which genre we're in so it re-ranks voice pools
    // by DSP profile score (sub weight, punch, brightness) not hardcoded names.
    this.drum.setGenreTarget(subGenre)
    if (!this.arrangementEnabled) {
      setSongCellStyle(subGenre)
    }

    // Step 5 (Diagnosis #2 fix): ALWAYS build drums FIRST so buildDrumHits pushes
    // fresh setKickAnchors to bass, chords, and melody BEFORE bass.setSubGenre()
    // triggers a bass Part rebuild!
    const nextHits = this.buildDrumHits(subGenre, this.director.getState().drums.variantIndex)
    if (this.drumEnabled) {
      this.drum.loadGeneratedPattern(nextHits, true)
    }
    this.bass.setSubGenre(subGenre)

    // Emit event for UI
    window.dispatchEvent(new CustomEvent('organism:subgenre-change', {
      detail: { subGenre },
    }))
  }

  /**
   * Called when the MusicalDirector triggers a pattern mutation.
   * Mutates existing drum patterns for variation without full rebuild.
   */
  private onPatternMutation(): void {
    if (!this.arrangementEnabled) return
    // Solo-lock: pattern mutation must not resurrect disabled drums.
    if (!this.drumEnabled) return

    const state = this.director.getState()
    if (this.drumFreeplay) {
      // Groove lock: commit the core groove and LET IT LOOP. Regenerating a
      // fresh pattern every mutation tick was the "never a groove / mess" — the
      // committed 4-bar loop never got to repeat long enough to lock. When
      // locked (default), skip the re-roll; the loop keeps playing and section
      // changes still evolve it. Unlock (setGrooveLock(false)) for the old
      // constant-variation behaviour.
      if (this.grooveLock) return
      // Freeplay regenerates a fresh variation each mutation tick — that IS
      // the mutation (same skeleton + motif, new hats/ghosts/fill roll).
      this.drum.loadGeneratedPattern(this.buildDrumHits(state.subGenre as HipHopSubGenre, state.drums.variantIndex))
      return
    }
    const pattern = buildSubGenrePattern(state.subGenre, state.drums.variantIndex)
    const mutated = mutatePattern(pattern.hits, {
      ghostProbability: 0.08,
      dropProbability: 0,
      shiftProbability: 0,
      velocitySpread: 0.04,
    })
    this.drum.loadGeneratedPattern(mutated)
    const anchors = extractKickSlots(mutated)
    this.bass.setKickAnchors(anchors)
    this.chord.setKickAnchors(anchors)
    this.melody.setKickAnchors(anchors)
    const pocket = this.drum.getGroovePocket()
    this.bass.setGroovePocket(pocket)
    this.chord.setGroovePocket(pocket)
    this.melody.setGroovePocket(pocket)
  }

  /** ONE drum-pattern source: freeplay improviser (default) or the authored
   *  library. Also pushes kick anchors to the bass so the rhythm section is
   *  glued regardless of which source produced the pattern. */
  private buildDrumHits(subGenre: HipHopSubGenre, variantIndex: number): DrumHit[] {
    let hits: DrumHit[]
    if (this.drumFreeplay) {
      const seed = hashString(
        drumSectionSeedKey(
          this.currentSectionName,
          subGenre as string,
          this.currentSectionOccurrence,
          this.currentSectionPass,
        ),
      )
      hits = buildFreeplaySectionDrumHits({
        rootMidi: 0, chordIntervals: [0],           // drums don't use pitch
        bars: 4,
        swing: swingForSubGenre(subGenre),
        subGenre: subGenre as string,
        energy: this.sectionDensityLevel,
        density: this.sectionDensityLevel,
        sectionName: this.currentSectionName,
        motifSeed: seed,
        kickTimes16ths: [],
        // LOCKED LOOP (2026-07-11) — see BassGenerator. buildDrumHits() is called
        // from six places (sub-genre change, regenerateAll, re-enable, mutation
        // tick...). With a counter in the seed, every one of those re-rolled the
        // pocket — which quietly defeated grooveLock. Now the pattern is a pure
        // function of the section, so the beat is the SAME beat all section long.
        rng: mulberry32(seed + getSessionSalt()),
      // The Part is explicitly capped at 16 bars by the builder; that gives
      // long Song Mode sections a real mid-section lift and an ending turn while
      // retaining a bounded scheduler workload and a predictable recovery loop.
      }, Math.max(DRUM_CORE_BARS, this.currentSectionBars))
    } else {
      hits = buildSubGenrePattern(subGenre, variantIndex).hits
    }
    // Rhythm-section glue: BOTH followers hear the same kick. Bass locks its
    // onsets to it; chords comp in the pockets BETWEEN the kicks.
    //
    // Anchors come from the CORE cycle only. extractKickSlots numbers slots
    // absolutely (bar*16+...), so a tiled 16-bar section would hand the bass
    // anchors up to 255 — but bass and chords build 4-bar phrases and only
    // understand 0-63. The tiled bars are exact repeats of the core, so the core
    // cycle already carries every kick the followers need.
    const anchors = extractKickSlots(
      hits.filter(h => Number(h.time.split(':')[0]) < DRUM_CORE_BARS),
    )
    this.bass.setKickAnchors(anchors)
    this.chord.setKickAnchors(anchors)
    this.melody.setKickAnchors(anchors)
    const pocket = this.drum.getGroovePocket()
    this.bass.setGroovePocket(pocket)
    this.chord.setGroovePocket(pocket)
    this.melody.setGroovePocket(pocket)
    return hits
  }

  /**
   * Emit the unified musical state as a CustomEvent so the Astutely bridge
   * can observe it. Throttled to ~3Hz (every 5th frame at 18fps) to avoid
   * flooding the event bus.
   */
  private emitFrameCounter = 0
  private emitMusicalState(): void {
    this.emitFrameCounter++
    if (this.emitFrameCounter % 5 !== 0) return

    const state = this.director.getState()
    window.dispatchEvent(new CustomEvent('organism:musical-state', {
      detail: {
        subGenre:    state.subGenre,
        section:     state.section,
        energy:      state.energy,
        density:     state.density,
        groove:      state.groove,
        rootPitchClass: state.rootPitchClass,
        tempo:       state.tempo,
        chordLabel:  state.currentChordLabel,
        // Include technique and articulation state for UI sync
        chordTechnique: this.chord.getTechnique(),
        melodyArticulation: this.melody.getArticulation(),
        bassArticulation: this.bass.getArticulation(),
      },
    }))
  }

  private debugFrameCounter = 0
  /**
   * Emit a live vitals snapshot for the on-screen debug HUD. Throttled to
   * ~4Hz. Lets us watch state / presence / bounce / generator levels in real
   * time so we can SEE why the engine winds down to silence — the state
   * machine drops toward Dormant when (no voice && presence < 0.05 && bounce
   * < 0.3), and Dormant/Awakening makes generators stopPart().
   */
  private emitDebugSnapshot(physics: PhysicsState, organism: OrganismState, now: number): void {
    // Diagnostics are opt-in even in development. Building five activity
    // reports and dispatching a DOM event while the transport is running must
    // not compete with the real-time audio path. Set localStorage
    // `organism-debug` to `1` and refresh when the HUD is deliberately needed.
    if (!ORGANISM_DEBUG_ENABLED) return
    this.debugFrameCounter++
    if (this.debugFrameCounter % 4 !== 0) return
    const transport = Tone.getTransport()
    const bar = parseInt((transport.position as string).split(':')[0], 10) || 0
    window.dispatchEvent(new CustomEvent('organism:debug', {
      detail: {
        state:       organism.current,
        running:     this.running,
        transport:   transport.state,
        bar,
        mode:        physics.mode.toString(),
        subGenre:    this.director.getState().subGenre,
        section:     this.lastArrangementSection || 'none',
        presence:    physics.presence,
        bounce:      physics.bounce,
        density:     physics.density,
        voiceActive: physics.voiceActive,
        flowDepth:   organism.flowDepth,
        // destVol is Tone's master destination volume in dB. -Infinity here =
        // global mute → nothing plays regardless of the mix.
        destVol:     Tone.getDestination().volume.value,
        // `out` is each generator's ACTUAL output-node gain (linear). If `lvl`
        // (activity) is high but `out` is ~0, a multiplier (arrangement/volume)
        // is zeroing the signal before it reaches the mixer — that's the silence.
        gens: {
          drum:    { on: this.drumEnabled,    lvl: this.drum.getActivityReport(now).activityLevel,    out: this.drum.output.gain.value },
          bass:    { on: this.bassEnabled,    lvl: this.bass.getActivityReport(now).activityLevel,    out: this.bass.output.gain.value },
          melody:  { on: this.melodyEnabled,  lvl: this.melody.getActivityReport(now).activityLevel,  out: this.melody.output.gain.value },
          chord:   { on: this.chordEnabled,   lvl: this.chord.getActivityReport(now).activityLevel,   out: this.chord.output.gain.value },
          texture: { on: this.textureEnabled, lvl: this.texture.getActivityReport(now).activityLevel, out: this.texture.output.gain.value },
        },
      },
    }))
  }

  /** Get the current unified musical state from the director */
  getMusicalState(): Readonly<MusicalState> {
    return this.director.getState()
  }

  /** Force a specific sub-genre (from Astutely bridge) */
  forceSubGenre(subGenre: HipHopSubGenre): void {
    this.isForcingSubGenre = true
    try {
      this.director.forceSubGenre(subGenre)
    } finally {
      this.isForcingSubGenre = false
    }
  }

  /**
   * Enable/disable the 28-bar arrangement cycler. When disabled, generators
   * stay at their base multipliers instead of being scaled by breakdown/outro
   * sections — critical for freestyle recording where the beat must not dip.
   */
  setArrangementEnabled(enabled: boolean): void {
    if (this.arrangementEnabled === enabled) return
    this.arrangementEnabled = enabled
    this.director.setArrangementEnabled(enabled)
    orgLog('arrangement:toggle', { enabled })
    if (!enabled) {
      this.melody.setHook(false) // without sections there is no hook
      // Clear any pending scheduled break events
      const transport = Tone.getTransport()
      this.scheduledBreakEventIds.forEach(id => {
        try { transport.clear(id) } catch { /* */ }
      })
      this.scheduledBreakEventIds = []
      this.lastScheduledBreakBar = -1

      // Restore full multipliers so the drums don't stay at whatever reduced
      // level the last arrangement section applied.
      this.drum.applyArrangementMultiplier(1.0)
      // ...and the PATTERN too. Gain and density are separate controls, and
      // restoring only the gain stranded the thinning: below 0.45 the rebuild
      // filter keeps kick+snare and drops every hat and perc, so jam mode
      // inherited a skeleton from the last sparse section and never recovered.
      // Captured live as arr:1 with sectionDensity:0.30 — 96 raw hits reaching
      // the Part as 31 events, which is the "drums are very sparse" report.
      this.drum.setSectionDensity(1.0)
      this.bass.applyArrangementMultiplier(1.0)
      this.melody.applyArrangementMultiplier(1.0)
      this.chord.applyArrangementMultiplier(1.0)
      this.lastArrangementBar = -1
      this.lastArrangementSection = ''
      this.lastPlanSectionLoadBar = -1
      this.harmonyReadyForBar = -1
    }
  }

  isArrangementEnabled(): boolean {
    return this.arrangementEnabled
  }

  getCurrentSection(): string {
    return this.lastArrangementSection || 'none'
  }

  /**
   * The performer picked the style by name: keep it until they pick another, and
   * cast the band from it. Unpinning hands style, cast and scale back to presets.
   */
  setStylePinned(pinned: boolean): void {
    this.stylePinned = pinned
    this.director.setSubGenrePinned(pinned)
    if (!pinned) {
      setPerformerStyle(null)
      this.playTypeBeat(null)
      getConductor().setUserScale(null)
    }
  }
  private stylePinned = false
  private beatName: string | null = null

  /** What to call the beat that is playing: its artist, else its style family. */
  getBeatName(): string {
    return this.beatName
      ?? this.director.getState().subGenre.replace(/(^|-)(\w)/g, (_, dash: string, c: string) => (dash ? ' ' : '') + c.toUpperCase())
  }

  /** Riffs and rhythms are remembered per family, so without the clear a second
   *  type beat of the same family would open with the first one's ideas. */
  private playTypeBeat(style: RapStyle | null): boolean {
    this.beatName = style?.references[0] ?? null
    if (!setActiveRapStyle(style)) return false
    clearMotifs()
    clearCompCounters()
    clearMelodyMotifs()
    return true
  }

  /** The mic went away: drop its last frame's biases instead of freezing on them. */
  clearPerformerState(): void {
    this.drum.setKickVelocityMultiplier(this.kickVelocityMultiplier)
    this.drum.setHatDensityMultiplier(this.hatDensityMultiplier * this.hatArcMultiplier)
    this.melody.setPerformerFeatures(0.5, 0.5, 4)
    this.chord.setPerformerEnergy(0.5)
  }

  /**
   * Live preset swap — change sub-genre + BPM without teardown. Patterns
   * rebuild via the director's sub-genre listener, and an explicit
   * regenerateAll() ensures bass/melody/chord rebuild as well.
   */
  swapSubGenre(subGenre: HipHopSubGenre, bpm?: number, typeBeat: RapStyle | null = null): void {
    if (bpm != null) this.setBpm(bpm)
    // A preset swap is a CLEAN CUT, not a section crossfade. Stop the outgoing
    // preset's parts immediately so they can't keep looping for the ~1–2 bars of
    // the seamless-handoff lead and stack audibly over the incoming preset (the
    // "presets pile over each other" bug on a live swap). The rebuild below then
    // builds fresh parts for the new sub-genre.
    // Exception: a style picked by name mid-performance. Cutting there left up to
    // two bars of dead air, so the old beat carries to the next downbeat, where
    // every generator hands off on the same tick (see getLivePartStart).
    if (!this.stylePinned || !this.running) this.cutActivePartsForSwap()
    this.clearSectionDirectives()   // written for the outgoing style
    const newRules = this.playTypeBeat(this.stylePinned ? typeBeat : null)
    // Harmony, song cell and cast switch WITH the drums. With Song Mode on they
    // used to wait for the next section, so a new style played the old chords.
    // The loop is chosen first: its number also decides which chords are played.
    const saltBefore = getSessionSalt()
    setSongCellStyle(subGenre)
    if (!this.running) {
      this.readyNextBeat(subGenre)
    } else if (newRules || getSessionSalt() !== saltBefore) {
      pickBestLoop(subGenre, getConductor().getUserScale())
      rememberBeat(subGenre)
    }
    this.castDrums(subGenre)
    getConductor().switchStyle(subGenre)
    if (this.stylePinned) {
      setPerformerStyle(subGenre)
      holdCast(null)
      this.melody.refreshPerformer()
      this.chord.refreshPerformer()   // bass re-casts itself on every rebuild
    }
    this.isForcingSubGenre = true
    try {
      this.director.forceSubGenre(subGenre)
    } finally {
      this.isForcingSubGenre = false
    }
    this.regenerateAll()
    this.publishBeat()
  }

  /**
   * Immediately stop + dispose each pitched/rhythmic generator's current Part.
   * Used ONLY on a live preset swap (swapSubGenre) so the outgoing preset is
   * silenced at once instead of riding the section-change handoff — which holds
   * the old part for ~1–2 bars and makes the old and new presets stack. Section
   * changes still use the seamless crossfade (this is not called there). Texture
   * has no scheduled Part — its cut releases the sustained keys/pad voicing.
   */
  private cutActivePartsForSwap(): void {
    // Hard-cuts ALL FIVE Parts mid-bar. Logged because it is the loudest
    // candidate for an audible teardown and must be distinguishable from the
    // per-bar seamless chord rebuild when reading __partLog().
    logPart('ALL', 'stopPart', { reason: 'cutActivePartsForSwap (preset swap)' })
    this.drum.stopPart()
    this.bass.stopPart()
    this.melody.stopPart()
    this.chord.stopPart()
    this.texture.stopPart()
  }

  /**
   * Producer-style arrangement flourishes fired on section entry.
   *
   *   build      → riser sweeps up over the section, peaks at the drop
   *   drop       → cinematic impact hit (sub boom + cymbal splash) on bar 1
   *   drop2      → second impact, slightly softer than the first
   *   breakdown  → riser cancelled implicitly (its tail-off is < 200ms)
   *   intro/verse → nothing, lets the groove breathe
   *
   * All timings derive from BPM so the riser climaxes precisely when the drop
   * enters. Skipped in melodyOnlyMode (freestyle) where flourishes would compete
   * with vocal performance, and skipped if the drum kit is soloed off.
   */
  private fireSectionFx(sectionName: string, _bpm: number, impactVelocity?: number): void {
    if (this.melodyOnlyMode) return
    if (!this.arrangementEnabled) return

    switch (sectionName) {
      // 'build': the rising "woosh" riser was REMOVED (2026-06-22) at the user's
      // request. It read as a random sweep firing mid-performance — worst in
      // boom-bap / lo-fi, where risers simply don't belong — and it force-enabled
      // the texture generator even when the user had turned texture off. The drop
      // impact below is section flourish enough; no synthetic wind sweep.
      case 'drop':
      case 'drop2': {
        // Schedule impact ~10ms after the bar boundary so the hit lands
        // simultaneously with the first kick of the drop.
        if (this.drumEnabled) {
          const impactTime = Tone.now() + 0.01
          const vel = impactVelocity ?? (sectionName === 'drop' ? 0.98 : 0.88)
          this.drum.triggerImpact(impactTime, vel)
        }
        break
      }
      // intro / verse / breakdown intentionally have no flourish — they're
      // the negative space that makes the drops feel earned.
    }
  }

  /** Whether the mixer lets a part through: false when muted, or when another is soloed. */
  private mixHears: (role: 'chord') => boolean = () => true
  setMixHears(hears: (role: 'chord') => boolean): void { this.mixHears = hears }

  /** The levels of the song's opening at `bar`, or null when that bar is not in it.
   *  The chords carry it, so without them it would be silence: then the band just plays. */
  private openingAt(bar: number): ReturnType<typeof openingLevels> | null {
    const { slot, sectionBar, slotIndex, cycle } = getProducerArrangementSlot(bar)
    if (slot.name !== 'intro' || slotIndex !== 0 || cycle !== 0) return null
    if (this.beatModeEnabled || this.featuredPerformance !== 'none') return null
    if (!this.chordEnabled || !this.mixHears('chord')) return null
    return openingLevels(sectionBar, slot.bars)
  }

  /** Reads the current Transport bar and applies arrangement section multipliers. */
  private applyArrangement(): void {
    if (!this.running) return
    // Waiting for a restart's downbeat: the old section plays out as it was.
    const barNumber = getSongBar()
    if (barNumber < 0) return

    // Song Mode OFF = pure beat machine: no section multipliers, no section
    // FX, no plan-section loading — but the HARMONIC clock still beats. The
    // chord advance used to live behind the arrangement gate, so disabling
    // the arrangement froze the progression on one chord forever.
    if (!this.arrangementEnabled) {
      if (barNumber === this.lastArrangementBar) return
      this.lastArrangementBar = barNumber
      // HARMONIC RHYTHM. Advance on the bar BEFORE the boundary so the new
      // harmony lands exactly on the even downbeat (see arrangement path).
      //
      // Was hardcoded to 4 bars per chord, which with a 4-chord progression
      // means the harmony takes SIXTEEN bars to come back around. Two reference
      // loops captured 2026-08-18 both complete in 4 bars — one moves every bar,
      // the other every two. The user, on the 4-bar version: "it might be
      // looping but its a long loop." Two is the middle of the two references
      // and half our old value; it is a by-ear constant, so hear 1, 2 and 4
      // before treating any of them as settled.
      if (barNumber % this.barsPerChord === this.barsPerChord - 1) {
        const conductor = getConductor()
        conductor.advanceChord()
        // THE 4-BAR LOOP. Thirteen reference loops, thirteen agreements: the
        // loop resolves in four bars. Two chords of two, or four of one — the
        // chord COUNT varies between records, the loop LENGTH does not.
        // Wrapping here rather than at the end of the progression means a long
        // progression simply contributes its first N chords, and the loop still
        // returns where the ear expects. Structural only: the Conductor still
        // chooses the key and the chords, this decides when they come back.
        // DRUM_CORE_BARS is already "the phrase the ear recognises as the beat"
        // (4). The loop length and the locked drum phrase are the same idea, so
        // this reuses it rather than introducing a second constant named 4.
        const chordsPerLoop = Math.max(1, Math.round(DRUM_CORE_BARS / this.barsPerChord))
        if (conductor.getChordIndex() >= chordsPerLoop) conductor.resetChordIndex()
      }

      // MELODY EVOLVER. The phrase holds for melodyEvolveLoops loops, then
      // takes a variation, then returns — A A A A' rather than one frozen
      // figure or a fresh one every rebuild. Derived from the bar count, so it
      // can only change ON a loop boundary and never part-way through a phrase.
      const loopIndex = Math.floor(barNumber / DRUM_CORE_BARS)
      const variation = this.melodyEvolveLoops <= 0
        ? 0
        : Math.floor(loopIndex / this.melodyEvolveLoops) % MELODY_VARIATIONS
      this.melody.setPhraseVariation(variation)
      // Chords evolve on the SAME clock, so the band varies together rather
      // than each seat drifting on its own schedule.
      this.chord.setPhraseVariation(variation)

      // The build: bring the band in one part at a time, like starting groove
      // pads. Beat Mode owns this in jam mode — it is what makes Beat Mode the
      // beat machine rather than a Song Mode modifier (spec A.3). Progressive
      // Intro keeps driving it too, with its own randomly-picked lead.
      // Not in melody-only mode, which has its own multiplier logic.
      if ((this.beatModeEnabled || this.progressiveIntroEnabled) && !this.melodyOnlyMode) {
        if (this.introStartBar === -1) {
          this.introStartBar = barNumber
          // Beat Mode does not roll for a lead: the user asked for drums first,
          // so the pocket is the thing you hear open. Progressive Intro still
          // picks any of the five, salt-seeded, so a take opens the same way
          // throughout and differently next time.
          this.introLead = this.beatModeEnabled ? 'drums' : pickIntroLead(getSessionSalt())
        }
        // The ROUND is the unit, not the bar and not the second: a part gets a
        // round or two to itself before the next lands. The round is the locked
        // core's own cycle, so an entry can never fall part-way through a loop.
        const roundsElapsed = Math.floor((barNumber - this.introStartBar) / DRUM_CORE_BARS)
        const stage = introMultipliers(this.introLead, roundsElapsed)
        this.drum.applyArrangementMultiplier(stage.drums)
        this.bass.applyArrangementMultiplier(stage.bass)
        this.chord.applyArrangementMultiplier(stage.chord)
        this.melody.applyArrangementMultiplier(stage.melody)
        this.lastTextureArrangementMultiplier = stage.texture
        this.texture.applyArrangementMultiplier(this.textureEnabled ? stage.texture : 0)
      }
      return
    }

    if (this.melodyOnlyMode) {
      this.drum.applyArrangementMultiplier(0)
      this.bass.applyArrangementMultiplier(0)
      this.texture.applyArrangementMultiplier(0)
      this.melody.applyArrangementMultiplier(1)
      this.chord.applyArrangementMultiplier(0.5)
      return
    }

    const transport = Tone.getTransport()
    // Tone schedules on the Transport's own bars, not the song's.
    const transportBar = barNumber + getSongStartBar()

    // Only update when bar changes
    if (barNumber === this.lastArrangementBar) return
    this.lastArrangementBar = barNumber

    const { slot: section, cycleBar, sectionBar } = getProducerArrangementSlot(barNumber)

    // Schedule 2-beat bar-end break on the final bar of a section — but ONLY
    // when the NEXT section is a real energy lift (a drop). Firing this at
    // every section end dropped the bass out every few seconds once sections
    // are short, which read as "jumping mid-play." Gating it to drops keeps
    // the dramatic pre-drop snare break and lets ordinary section changes
    // cross-fade smoothly at the bar line instead. The decision logic lives
    // in the pure planner (ArrangementMoments.ts) so it stays unit-testable;
    // this block only executes the returned plan.
    if (sectionBar === section.bars - 1 && this.lastScheduledBreakBar !== barNumber) {
      const nextBarNumber = barNumber + 1
      const nextSection = getProducerArrangementSlot(nextBarNumber).slot

      const moment = planPreDropMoment({
        current: section,
        next: nextSection,
        sectionBar,
        barNumber: transportBar,
        cycleBar,
        arrangementEnabled: this.arrangementEnabled,
        melodyOnlyMode: this.melodyOnlyMode,
        drumEnabled: this.drumEnabled,
      })

      if (moment.shouldFire && moment.breakStartTime && moment.breakEndTime) {
        this.lastScheduledBreakBar = barNumber
        const breakStartId = transport.scheduleOnce((time) => {
          // Bass drops out briefly — the classic hip-hop "snare break" moment.
          // Melody and chords do NOT hard-mute: wiping them caused a jarring
          // complete dropout that read as playback failure. On build-like
          // sections the planner tucks them slightly (negative space makes the
          // drop feel bigger); otherwise they hold at current-section levels
          // and cross-fade into the next section at the bar boundary.
          this.bass.applyArrangementMultiplierAt(moment.bassDuck, time)
          this.melody.applyArrangementMultiplier(moment.melodyDuck)
          this.chord.applyArrangementMultiplier(moment.chordDuck)
        }, moment.breakStartTime)

        const breakEndId = transport.scheduleOnce((time) => {
          // Restore multipliers to next section's values (all instruments)
          this.bass.applyArrangementMultiplierAt(nextSection.bass, time)
          this.melody.applyArrangementMultiplier(nextSection.melody)
          this.chord.applyArrangementMultiplier(nextSection.chord)
          this.lastTextureArrangementMultiplier = nextSection.texture
          this.texture.applyArrangementMultiplier(this.textureEnabled ? nextSection.texture : 0)
        }, moment.breakEndTime)

        this.scheduledBreakEventIds.push(breakStartId, breakEndId)
      }
    }

    // Merge AI directive if one was buffered for this section
    const sectionRules = this.sectionDirectives.get(section.name)
    const musicalState = this.director.getState()
    // A style the performer picked outranks the AI's: otherwise drums played the
    // pick while chords and melody played whatever the AI had named.
    const aiStyle = this.stylePinned ? undefined : sectionRules
    const scoreSubGenre = aiStyle?.subGenre ?? musicalState.subGenre
    const scoreEnergy = sectionRules?.energy ?? musicalState.energy
    const scoreGroove = aiStyle?.groove ?? scoreSubGenre

    const conductor = getConductor()
    conductor.setSubGenre(scoreSubGenre)
    // The whole band shares ONE song cell for this section — key it off the
    // conductor's per-section style so bass/drums/chords/melody can't fork into
    // different cells (the cohesion break: verse had 3 different cell keys).
    setSongCellStyle(scoreSubGenre)
    // OrganismMode drives the bank picker's mood scoring. Fall back to
    // 'smoke' (neutral) if physics isn't seeded yet.
    const physicsMode = this.lastPhysics ? this.lastPhysics.mode.toString() : 'smoke'
    conductor.setMode(physicsMode)
    conductor.updateScoreContext({
      bar: barNumber,
      bpm: transport.bpm.value,
      section: section.name,
      energy: scoreEnergy,
      density: musicalState.density,
      groove: scoreGroove,
      mood: scoreSubGenre,
      mode: physicsMode,
    })

    // Bar tick — advance the conductor's chord position, OR rotate
    // harmony if the arrangement just entered a new section. The rotation
    // path branches on whether an ArrangementPlan is loaded:
    //   - Plan mode: load the next plan section's progression. Conductor
    //     reads `plan.sections[i].progression` as Roman numerals against
    //     `plan.key`, so the live performance follows the same arrangement
    //     ACE-Step rendered from the same plan.
    //   - Jam mode: pick a fresh progression from the 176-entry bank.
    // Either way, exactly one chord-change event fires on a section bar
    // (no advance + pick double-fire).
    // A section's harmony is chosen on the bar BEFORE it, so its first chord lands
    // on its first beat. Choosing it on the section's own bar is only the fallback
    // for the very first bar, or a bar the tab slept through.
    const onLastBar = sectionBar === section.bars - 1
    const nextBar = getProducerArrangementSlot(barNumber + 1).slot.name
    this.melody.setHook(/drop|hook|chorus/i.test(nextBar))
    const entersSection = onLastBar
      ? nextBar !== section.name
      : section.name !== this.lastArrangementSection && this.harmonyReadyForBar !== barNumber
    if (entersSection) {
      const plan = conductor.getActivePlan()
      if (plan) {
        if (this.lastPlanSectionLoadBar !== barNumber) {
          const nextIdx = (conductor.getActiveSectionIndex() + 1) % plan.sections.length
          conductor.loadSection(nextIdx)
          this.lastPlanSectionLoadBar = barNumber
        }
      } else {
        conductor.pickNewProgression()
      }
      if (onLastBar) this.harmonyReadyForBar = barNumber + 1
    } else {
      const styleBarsPerChord = getRapStyle(this.director.getState().subGenre)?.barsPerChord ?? 2
      if (sectionBar % styleBarsPerChord === styleBarsPerChord - 1) {
        // Advance on the bar BEFORE the style's barsPerChord boundary (1 or 2 for rap styles,
        // 2 for the rest, so a 4-chord loop fits an 8-bar section) so generators rebuild on the next processFrame and land on the bar line.
        conductor.advanceChord()
      }
    }

    const opening = this.openingAt(barNumber)
    const drumsMultiplier = opening?.drums ?? featuredArrangementMultiplier(
      this.featuredPerformance, 'drums', sectionRules ? sectionRules.drumsArrangement : section.drums,
    )
    const bassMultiplier = opening?.bass ?? featuredArrangementMultiplier(
      this.featuredPerformance, 'bass', sectionRules ? sectionRules.bassVolume : section.bass,
    )
    const melodyMultiplier = featuredArrangementMultiplier(
      this.featuredPerformance, 'melody', sectionRules ? sectionRules.melodyVolume : section.melody,
    )
    const textureMultiplier = featuredArrangementMultiplier(
      this.featuredPerformance, 'texture', section.texture,
    )
    const chordMultiplier = opening?.chord ?? featuredArrangementMultiplier(
      this.featuredPerformance, 'chord', section.chord,
    )

    // Beat Mode pins the foundation: the section still changes, but it speaks
    // through harmony/texture/turnaround instead of pulling the floor out from
    // under the MC. Melodic parts keep following the section below.
    const heldDrums = beatModeMultiplier(this.beatModeEnabled, 'drums', drumsMultiplier)
    const heldBass  = beatModeMultiplier(this.beatModeEnabled, 'bass', bassMultiplier)

    this.drum.applyArrangementMultiplier(heldDrums)
    // Density drives HIT COUNT (pattern thinning) separate from volume.
    // Intro (0.28) → kick+hat skeleton; verse (0.85) → full minus percs;
    // drop (1.0) → every hit including fills.
    // The opening changes who is heard, not the pattern: that stays the section's own.
    const heldDensity = beatModeDrumDensity(this.beatModeEnabled, opening ? section.drums : drumsMultiplier)
    // On the last bar the next section's drums are already being built at ITS density.
    if (!onLastBar) {
      this.drum.setSectionDensity(heldDensity)
      this.sectionDensityLevel = Math.max(0, Math.min(1, heldDensity))
    }
    this.bass.applyArrangementMultiplier(heldBass)
    this.melody.applyArrangementMultiplier(melodyMultiplier)
    this.lastTextureArrangementMultiplier = textureMultiplier
    this.texture.applyArrangementMultiplier(this.textureEnabled ? textureMultiplier : 0)
    this.chord.applyArrangementMultiplier(chordMultiplier, opening?.chordLift)

    // Whoever comes in on the next bar is there for its first beat.
    if (opening) {
      const next = this.openingAt(barNumber + 1) ?? getProducerArrangementSlot(barNumber + 1).slot
      if (next.drums !== opening.drums || next.bass !== opening.bass) {
        this.scheduledBreakEventIds.push(transport.scheduleOnce((time) => {
          this.drum.applyArrangementMultiplierAt(next.drums, time)
          this.bass.applyArrangementMultiplierAt(next.bass, time)
        }, `${transportBar + 1}:0:0`))
      }
    }

    // Composer roles: who plays / how forward this section. Absent orchestration
    // (old plans / jam mode) should still behave like a hip-hop beat machine:
    // drums and bass lead, melodic parts support.
    const orch = section.orchestration
    // Chords-as-the-hook flip (2026-07-17): in jam mode (no plan orchestration)
    // the CHORD seat leads — most modern beats use keys/pads/chords AS the
    // hook, and the melody answers sparsely around it. Chord 'lead' also flips
    // the ChordImproviser into hook mode (foreground gestures, presence).
    this.drum.setRole(resolveFeaturedRole(this.featuredPerformance, 'drums', orch?.drums ?? 'lead'))
    this.bass.setRole(resolveFeaturedRole(this.featuredPerformance, 'bass', orch?.bass ?? 'lead'))
    this.melody.setRole(resolveFeaturedRole(this.featuredPerformance, 'melody', orch?.melody ?? 'support'))
    this.chord.setRole(resolveFeaturedRole(this.featuredPerformance, 'chord', orch?.chord ?? 'lead'))
    this.texture.setRole(resolveFeaturedRole(this.featuredPerformance, 'texture', orch?.texture ?? 'support'))
    // When chords lead and melody doesn't, discipline the melody to sparse
    // answering phrases ('hint') — a continuous lead line over a chord hook
    // is exactly the old inverted arrangement.
    const chordLeadsBand = (orch?.chord ?? 'lead') === 'lead' && (orch?.melody ?? 'support') !== 'lead'

    if (sectionRules) {
      this.hatArcMultiplier = sectionRules.hatDensity
      this.drum.setHatDensityMultiplier(this.hatDensityMultiplier * this.hatArcMultiplier)
      this.drum.setKickVelocityMultiplier(this.kickVelocityMultiplier * sectionRules.kickPunch)
    }

    if (!sectionRules) {
      if (section.name === 'build') {
        // Build section ramp: hats climb 1x → 1.8x over the build bars for
        // the classic pre-drop tension squeeze.
        const buildProgress = section.bars > 1 ? sectionBar / (section.bars - 1) : 0
        this.hatArcMultiplier = 1.0 + buildProgress * 0.8
      } else {
        // Within-section arc: hats gradually open up over the first 8 bars so
        // bar 8 of a verse sounds noticeably fuller than bar 1. Caps at 8 bars
        // so there's a natural "settled" plateau rather than endless growth.
        const intraProgress = Math.min(1, sectionBar / 8)
        this.hatArcMultiplier = 1.0 + intraProgress * 0.3
      }
      this.drum.setHatDensityMultiplier(this.hatDensityMultiplier * this.hatArcMultiplier)
    }

    // Notify on section change: swap instrument voices + dispatch event
    if (section.name !== this.lastArrangementSection) {
      this.lastArrangementSection = section.name
      // If an AI loop arrangement is loaded, swap loops to this section's scene.
      this.applyLoopSceneForSection(section.name)
      orgLog('arrangement:apply', {
        section: section.name,
        bar: barNumber,
        cycleBar,
        drums: drumsMultiplier,
        bass: bassMultiplier,
        melody: melodyMultiplier,
        byRules: Boolean(sectionRules),
      })

      // Shift melody density and chord technique per section.
      // Staggered so Part rebuilds don't collide on the audio thread.
      this.later(() => {
        if (this.featuredPerformance === 'melody' || this.featuredPerformance === 'melody-chords') {
          this.melody.onSectionChange(section.name, 'lead' as MelodyBehavior)
        } else if (this.featuredPerformance === 'chord' || this.featuredPerformance === 'texture') {
          this.melody.onSectionChange(section.name, 'hint' as MelodyBehavior)
        } else if (sectionRules?.melodyBehavior) {
          this.melody.onSectionChange(section.name, sectionRules.melodyBehavior as any)
        } else if (chordLeadsBand && this.voiceReactive) {
          // Chord hook leads → melody answers sparsely instead of noodling.
          //
          // ONLY while a voice is actually in the room. This used to be
          // unconditional, and because `chordLeadsBand` is TRUE BY DEFAULT
          // (chord?.role ?? 'lead', melody?.role ?? 'support' — see above), the
          // lead was pinned to Hint on every section change forever: measured
          // live as behavior "hint", events 2, activity stuck at 0.21 through a
          // section change into a DROP. Two notes on a three-beat loop, which is
          // not "answering sparsely" — it is a stuck note, and it is what the
          // user heard as "it plays the same key over and over".
          //
          // Leaving room for the MC is right when the MC is there. In STEADY
          // (no mic, the demo and auto case) there is no vocal to leave room
          // for, so the band should play the tune. Same bug class as the
          // flowDepth floor and the mono-instrument chord collapse: a signal
          // that only exists while a human performs was deciding what the band
          // plays when nobody is.
          this.melody.onSectionChange(section.name, 'hint' as MelodyBehavior)
        } else {
          this.melody.onSectionChange(section.name)
        }
      }, 80)
      this.later(() => {
        if (sectionRules?.chordTechnique) {
          this.chord.onSectionChange(section.name, sectionRules.chordTechnique)
        } else {
          this.chord.onSectionChange(section.name)
        }
      }, 160)
      // Texture (the pad BED) shapes how it sits per section — staggered after
      // chord so the three Part-affecting rebuilds don't collide on the thread.
      this.later(() => this.texture.onSectionChange(section.name), 240)

      // ── Arrangement primitives ──────────────────────────────────
      // Producer-style flourishes that turn the loop into a song.
      // Routed through the existing drum/texture channels so they inherit
      // the channel-strip EQ + compressor + the new MasterBus chain.
      //
      // Drop-entry boost: one bar of extra kick punch + hat excitement so the
      // drop lands harder than the pre-drop break that set it up. Multipliers
      // stack on top of the user/base values (never replace them) and settle
      // back after `settleBars`. The per-bar hat-arc recompute above naturally
      // resets hats next bar; the scheduled settle covers the kick.
      const boost = planDropEntryBoost(section, sectionBar)
      if (boost.shouldBoost && this.drumEnabled) {
        this.drum.setKickVelocityMultiplier(Math.min(1.5, this.kickVelocityMultiplier * boost.kickMultiplier))
        this.drum.setHatDensityMultiplier(this.hatDensityMultiplier * this.hatArcMultiplier * boost.hatMultiplier)
        const settleId = transport.scheduleOnce(() => {
          this.drum.setKickVelocityMultiplier(this.kickVelocityMultiplier)
          this.drum.setHatDensityMultiplier(this.hatDensityMultiplier * this.hatArcMultiplier)
        }, `${transportBar + boost.settleBars}:0:0`)
        this.scheduledBreakEventIds.push(settleId)
      }
      this.fireSectionFx(section.name, transport.bpm.value, boost.shouldBoost ? boost.impactVelocity : undefined)

      window.dispatchEvent(new CustomEvent('organism:section-change', {
        detail: {
          section:    section.name,
          physics:    this.lastPhysics,
          bpm:        transport.bpm.value,
          subGenre:   this.director.getState().subGenre,
          barInCycle: cycleBar,
          barInSection: sectionBar,
          totalBars:  this.arrangementTotalBars,
          byRules: Boolean(sectionRules),
        },
      }))
    }
  }

  /**
   * Buffer an AI-produced directive for a named section.
   * Called by SectionPlanner as that section begins.
   * The values are applied the next time applyArrangement() enters that section.
   */
  setNextSectionDirective(directive: import('@shared/sectionRules').SectionDirective): void {
    const subGenre = this.bandSubGenre(directive.subGenre)
    this.sectionDirectives.set(directive.section, {
      drumsArrangement: directive.drums.arrangement,
      bassVolume:       directive.bass.volume,
      melodyVolume:     directive.melody.volume,
      melodyBehavior:   directive.melody.behavior as MelodyBehavior,
      chordTechnique:   directive.melody.chordTechnique,
      hatDensity:       directive.drums.hat,
      kickPunch:        directive.drums.kick,
      energy:           directive.energy,
      subGenre,
      groove:           directive.groove,
    })
  }

  private bandSubGenre(subGenre: import('@shared/sectionRules').SectionDirective['subGenre']): HipHopSubGenre {
    if (subGenre === 'afrobeats') return 'afrobeat'
    if (subGenre === 'r&b-soul') return 'chill'
    return subGenre
  }

  /** Discard all buffered AI section directives (call on stop/reset so stale overrides
   *  from a previous session don't silence generators in the next session). */
  clearSectionDirectives(): void {
    this.sectionDirectives.clear()
  }

  /**
   * Load a LoopPack: distribute one clip per generator (first clip of each
   * type — V1 selection), lock the Transport BPM to the pack's tempo, and
   * flip all five generators into loop-playback mode.
   */
  async loadLoopPack(pack: LoopPack, loopRows?: LoopInstrument[]): Promise<void> {
    // 1. Gather all clips in the pack and warm up the buffer cache in parallel
    const clips: LoopClip[] = []
    const rows: LoopInstrument[] = ['drums', 'bass', 'melody', 'chords', 'texture']
    for (const r of rows) {
      if (pack.loops[r]) {
        clips.push(...pack.loops[r])
      }
    }
    await Promise.all(clips.map(clip => GeneratorBase.getOrCreateBuffer(clip.url).catch(() => null)))

    // Hybrid (switches, not modes): `loopRows` limits which rows flip to loop
    // playback — the rest keep their live generators composing on top. Omitted
    // = all five rows loop (the original Loops Mode, unchanged). Buffers and
    // baseline clips still load for EVERY row so a later flip is instant.
    const flipRows: LoopInstrument[] = loopRows ?? rows

    // 2. Load the baseline first clips into active player slots
    await Promise.all([
      pack.loops.drums[0]   ? this.drum.loadLoop(pack.loops.drums[0])     : Promise.resolve(),
      pack.loops.bass[0]    ? this.bass.loadLoop(pack.loops.bass[0])      : Promise.resolve(),
      pack.loops.melody[0]  ? this.melody.loadLoop(pack.loops.melody[0])  : Promise.resolve(),
      pack.loops.chords[0]  ? this.chord.loadLoop(pack.loops.chords[0])   : Promise.resolve(),
      pack.loops.texture[0] ? this.texture.loadLoop(pack.loops.texture[0]): Promise.resolve(),
    ])

    // Harmonize Conductor key with loop pack key
    if (pack.key) {
      const match = pack.key.match(/^([A-G][#b]?)(m)?$/)
      if (match) {
        const root = match[1]
        try {
          getConductor().setKey(root)
        } catch (e) {
          console.warn('[loops] Failed to set Conductor key to', root, e)
        }
      }
    }

    // Save session BPM before locking to pack tempo so clearLoopPack can restore it
    this._preLockBpm = useStudioStore.getState().bpm ?? Tone.getTransport().bpm.value
    // Lock BPM to the pack — store.setBpm writes Transport too, so no direct
    // transport write is needed (and a direct write would desync the store).
    // Locked whenever ANY row loops: WAV clips can't follow tempo.
    useStudioStore.getState().setBpm(pack.bpm)
    // Flip the requested rows to loop playback; the rest stay live (band).
    this._loopPack = pack
    for (const r of rows) {
      if (flipRows.includes(r)) {
        this.generatorFor(r).setLoopMode(true, pack.bpm)
        this._rowSources[r] = 'loop'
      } else {
        this._rowSources[r] = 'band'
      }
    }

    // Record what's now playing (clip[0] per row) as the baseline scene, so a
    // subsequent AI arrangement (setLoopArrangement → applyScene) only SWAPS the
    // rows it actually changes. Without this, applyScene treats every row as new
    // and re-starts a second player over the one we just started — a doubled loop.
    this._currentScene = {
      drums:   pack.loops.drums[0]?.id   ?? null,
      bass:    pack.loops.bass[0]?.id    ?? null,
      melody:  pack.loops.melody[0]?.id  ?? null,
      chords:  pack.loops.chords[0]?.id  ?? null,
      texture: pack.loops.texture[0]?.id ?? null,
    }
    this.publishBeat()
  }

  /**
   * Exit loop-pack mode: revert all generators to their synthesis engines.
   * Replay the last known organism state to each generator so they rebuild
   * their Tone.Parts / synth scheduling that was stopped when loops were enabled.
   */
  clearLoopPack(): void {
    if (this._sampleLeadRow !== null) this.setSampleLead(null)
    this._currentScene = null
    this._loopPack = null
    this._loopScenes = null
    this._rowSources = { drums: 'band', bass: 'band', melody: 'band', chords: 'band', texture: 'band' }
    ;[this.drum, this.bass, this.melody, this.chord, this.texture]
      .forEach(g => g.unloadLoopPlayback())

    // Restore BPM if we locked it to the pack (store.setBpm writes Transport too)
    if (this._preLockBpm !== null) {
      useStudioStore.getState().setBpm(this._preLockBpm)
      this._preLockBpm = null
    }

    // Replay the last organism/physics state to each generator so they can
    // rebuild their Parts and resume scheduled playback. Stagger slightly to
    // avoid simultaneous Tone.Part rebuild collisions on the audio thread.
    if (this.lastPhysics && this.lastOrganism) {
      // Drum/bass need immediate rebuild; melody/chord slightly later.
      this.later(() => this.replayStateToGenerator(this.drum), 40)
      this.later(() => this.replayStateToGenerator(this.bass), 60)
      this.later(() => this.replayStateToGenerator(this.melody), 120)
      this.later(() => this.replayStateToGenerator(this.chord), 160)
      this.later(() => this.replayStateToGenerator(this.texture), 80)
    }
    this.publishBeat()
  }

  /**
   * Scene control — mute/unmute ONE instrument's loop without stopping it. The
   * player keeps running so it stays phase-locked and drops back in on the grid
   * when unmuted. This is how the arranger layers an instrument in/out per
   * section (e.g. melody out in the intro, in on the drop) with no desync.
   */
  setLoopMute(instrument: LoopInstrument, muted: boolean): void {
    switch (instrument) {
      case 'drums':   this.drum.setLoopMute(muted);    break
      case 'bass':    this.bass.setLoopMute(muted);    break
      case 'melody':  this.melody.setLoopMute(muted);  break
      case 'chords':  this.chord.setLoopMute(muted);   break
      case 'texture': this.texture.setLoopMute(muted); break
    }
  }

  /**
   * Pick a variant clip from a pack pool by index (clamped to the pool), so the
   * arranger can choose loop 2/3/4 instead of always clip[0]. Returns null only
   * if the instrument's pool is empty.
   */
  pickVariant(pack: LoopPack, instrument: LoopInstrument, index: number): LoopClip | null {
    const pool = pack.loops[instrument]
    if (!pool?.length) return null
    return pool[Math.max(0, Math.min(pool.length - 1, index))]
  }

  /** Map a loop row to its generator. */
  private generatorFor(row: LoopInstrument): GeneratorBase {
    switch (row) {
      case 'drums':   return this.drum
      case 'bass':    return this.bass
      case 'melody':  return this.melody
      case 'chords':  return this.chord
      case 'texture': return this.texture
    }
  }

  // ── Hybrid: per-row source switches (switches, not modes) ────────────────
  // 'band' = the live generator composes; 'loop' = the pack clip plays.
  // Loops Mode is just all five on 'loop'; any mix is the hybrid. See
  // docs/superpowers/specs/2026-06-24-loop-pack-system-design.md (Hybrid
  // Implementation section).
  private _rowSources: Record<LoopInstrument, 'band' | 'loop'> = {
    drums: 'band', bass: 'band', melody: 'band', chords: 'band', texture: 'band',
  }

  getRowSources(): Readonly<Record<LoopInstrument, 'band' | 'loop'>> {
    return { ...this._rowSources }
  }

  /**
   * Flip ONE row between the live generator and its pack loop, live, without
   * touching the other rows. Returns false when asked for 'loop' with no pack
   * loaded OR no clip for this row in the pack (nothing to play) — the live
   * band keeps going in that case. BPM stays locked to the pack while ≥1 row loops
   * (WAV clips can't follow tempo) and restores when the last one flips back.
   */
  setRowSource(row: LoopInstrument, source: 'band' | 'loop'): boolean {
    if (this._rowSources[row] === source) return true
    const gen = this.generatorFor(row)

    if (source === 'loop') {
      const pack = this._loopPack
      if (!pack) return false
      // This pack has no clip for this row → refuse the flip and leave the live
      // band playing. Without this guard, setLoopMode(true) would stop the live
      // part (anti-doubling) but have no loop to replace it with → dead silence
      // (the "flip bass to loop and the bass vanishes" bug).
      if (!pack.loops[row]?.length) return false
      // First row to loop locks the tempo to the pack.
      if (!Object.values(this._rowSources).includes('loop')) {
        this._preLockBpm = useStudioStore.getState().bpm ?? Tone.getTransport().bpm.value
        useStudioStore.getState().setBpm(pack.bpm)
      }
      gen.setLoopMode(true, pack.bpm)
      this._rowSources[row] = 'loop'
      return true
    }

    // → band: stop the loop player, rebuild this generator's live parts.
    // If this row was the sample, the band stops following it too.
    if (this._sampleLeadRow === row) this.setSampleLead(null)
    gen.setLoopMode(false)
    this._rowSources[row] = 'band'
    if (this.lastPhysics && this.lastOrganism) {
      this.later(() => this.replayStateToGenerator(gen), 60)
    }
    // Last loop row gone → give the tempo back to the session.
    if (!Object.values(this._rowSources).includes('loop') && this._preLockBpm !== null) {
      useStudioStore.getState().setBpm(this._preLockBpm)
      this._preLockBpm = null
    }
    return true
  }

  // ── Sample Leads: the band HEARS the loop ─────────────────────────────────
  // The loop is the SAMPLE the beat is built around (hip-hop production
  // model). Its analyzed musical DNA (clip.musical — key, chord-per-bar,
  // onset grid) is fed to the band's existing brains: the Conductor plays the
  // sample's harmony, the song cell becomes the sample's bounce, and every
  // generator re-derives. See the loop-pack spec, "Sample Leads" section.

  private _sampleLeadRow: LoopInstrument | null = null

  getSampleLeadRow(): LoopInstrument | null { return this._sampleLeadRow }

  /**
   * Engage (row) or release (null) Sample Leads. Requires a loaded pack, the
   * row sourced to 'loop', and an analyzed clip (clip.musical). Returns false
   * when any of those are missing so the UI can say why.
   */
  setSampleLead(row: LoopInstrument | null): boolean {
    const conductor = getConductor()

    if (row === null) {
      if (this._sampleLeadRow === null) return true
      this._sampleLeadRow = null
      setSampleCell(null)
      conductor.unlockProgression()
      conductor.pickNewProgression()
      this.rebuildBandFromCell()
      return true
    }

    const pack = this._loopPack
    if (!pack || this._rowSources[row] !== 'loop') return false
    const clipId = this._currentScene?.[row]
    const pool = pack.loops[row] ?? []
    const clip = pool.find((c) => c.id === clipId) ?? pool[0]
    if (!clip?.musical) return false

    // 1. Harmony: the sample's key + chords become THE progression, locked so
    //    section changes can't replace them. Key first — setProgression
    //    transposes into the current key, so this makes that a no-op.
    if (clip.musical.keyGuess) {
      conductor.setKey(clip.musical.keyGuess.replace(/m$/, ''))
    }
    if (clip.musical.chordPerBar.length) {
      conductor.setProgression(clip.musical.chordPerBar)
      conductor.lockProgression()
    }

    // 2. Rhythm: the sample's bounce becomes THE song cell for every player.
    setSampleCell(cellFromOnsetGrid(clip.musical.onsetGrid))

    // 3. Space: the sample is the hook — the band's melody steps back to
    //    support (sparse, answers in the sample's gaps).
    this.melody.setRole('support')

    this._sampleLeadRow = row
    this.rebuildBandFromCell()
    return true
  }

  /** Clear motifs and rebuild every band-sourced generator so they re-derive
   *  from the current song cell (sample or generated) immediately. */
  private rebuildBandFromCell(): void {
    clearMotifs()
    const state = this.director.getState()
    if (this._rowSources.drums === 'band') {
      this.drum.loadGeneratedPattern(this.buildDrumHits(state.subGenre as HipHopSubGenre, state.drums.variantIndex), true)
    }
    if (this._rowSources.bass === 'band')    this.later(() => this.replayStateToGenerator(this.bass), 50)
    if (this._rowSources.chords === 'band')  this.later(() => this.replayStateToGenerator(this.chord), 110)
    if (this._rowSources.melody === 'band')  this.later(() => this.replayStateToGenerator(this.melody), 170)
    if (this._rowSources.texture === 'band') this.later(() => this.replayStateToGenerator(this.texture), 80)
  }

  /** The scene currently playing, so applyScene only swaps rows that changed. */
  private _currentScene: LoopScene | null = null

  /** Next bar boundary as an absolute transport tick — ONE value the whole band
   *  shares so a scene switch flips every row on the exact same beat (no
   *  per-generator @1m desync). Scheduled in ticks, never seconds. */
  private nextSharedBarTick(): string {
    const t = Tone.getTransport()
    const ticksPerBar = t.PPQ * 4 // 4/4
    const nextBar = Math.ceil((t.ticks + 1) / ticksPerBar) * ticksPerBar
    return `${nextBar}i`
  }

  /**
   * Apply an AI-arranged scene: gaplessly swap each row to its assigned loop
   * (only rows whose clip changed) and mute the rows the arranger left null. All
   * swaps land on ONE shared bar tick so the band stays locked. Call from the
   * Conductor's section-change hook with that section's scene.
   */
  async applyScene(pack: LoopPack, scene: LoopScene): Promise<void> {
    const prev = this._currentScene
    // Hybrid guard: the scene arranger only owns rows sourced to 'loop'. A
    // 'band' row's generator owns its own part — swapping or muting its loop
    // player would either double it or silence nothing.
    const rows = (Object.keys(scene) as LoopInstrument[])
      .filter((r) => this._rowSources[r] === 'loop')
    const changed = rows.filter((r) => (!prev || prev[r] !== scene[r]) && scene[r] != null)

    // Preload only the rows whose clip changed — current loops keep playing.
    await Promise.all(changed.map((r) => {
      const clip = (pack.loops[r] ?? []).find((c) => c.id === scene[r])
      return clip ? this.generatorFor(r).preloadNextLoop(clip) : Promise.resolve()
    }))

    // Commit changed rows on one shared tick; set mute state for every row.
    const at = this.nextSharedBarTick()
    for (const row of rows) {
      const gen = this.generatorFor(row)
      if (changed.includes(row)) gen.commitNextLoopAt(at)
      gen.setLoopMute(scene[row] == null)
    }
    this._currentScene = { ...scene }
  }

  // ── AI loop arrangement (loopMind) — scene per section ──────────────────────
  private _loopPack: LoopPack | null = null
  private _loopScenes: Map<string, LoopScene> | null = null

  /**
   * Install an AI-arranged loop plan (from loopMind / POST /api/loops/arrange):
   * a scene per section name. Applies the current section's scene immediately;
   * later sections apply automatically on each section change (see
   * applyArrangement). Call after loadLoopPack when Loops Mode turns on.
   */
  async setLoopArrangement(
    pack: LoopPack,
    arrangement: { sections: Array<{ name: string; scene: LoopScene }> },
  ): Promise<void> {
    this._loopPack = pack
    this._loopScenes = new Map(arrangement.sections.map((s) => [s.name, s.scene]))
    const current = this.lastArrangementSection || arrangement.sections[0]?.name
    const scene = this._loopScenes.get(current) ?? arrangement.sections[0]?.scene
    if (scene) await this.applyScene(pack, scene)
  }

  /** Apply the arranged scene for a section, if a loop arrangement is loaded.
   *  Called from applyArrangement on each section change. */
  private applyLoopSceneForSection(sectionName: string): void {
    if (!this._loopPack || !this._loopScenes) return
    const scene = this._loopScenes.get(sectionName)
    if (scene) void this.applyScene(this._loopPack, scene)
  }

  /** Load an AI-generated drum pattern into the drum generator (Gap 2). */
  loadGeneratedDrumPattern(hits: import('./types').DrumHit[], force = false): void {
    this.drum.loadGeneratedPattern(hits, force)
  }

  /** Immediate vocal-response drum pulse for the WOW layer. */
  triggerWowDrumPulse(instrument: import('./types').DrumInstrument, velocity = 0.75): void {
    this.drum.triggerImmediateHit(instrument, velocity)
  }

  /**
   * Apply a detected scale from ScaleSnapEngine to the melody generator.
   * The melody will rebuild its next phrase in the new key.
   *
   * @param rootPitchClass - 0-11 (C=0, C#=1 ... B=11)
   * @param intervals      - semitone intervals from root
   */
  setDetectedScale(rootPitchClass: number, intervals: number[]): void {
    this.melody.setRootAndScale(rootPitchClass, intervals)
    this.chord.setRootPitchClass(rootPitchClass)
    this.director.setScale(rootPitchClass, intervals)
    getConductor().setKeyByPitchClass(rootPitchClass)
  }

  /** Thin live-surface setters over existing generator nodes (no new audio nodes). */
  setKeyScale(root: number, intervals: number[]): void {
    const safeRoot = ((Math.trunc(Number.isFinite(root) ? root : 0) % 12) + 12) % 12
    const safeIntervals = Array.isArray(intervals) && intervals.length > 0 ? intervals : [0, 2, 3, 5, 7, 8, 10]
    getConductor().setUserScale(safeIntervals)
    this.setDetectedScale(safeRoot, safeIntervals)
  }

  setReverbAmount(amount01: number): void {
    this.chord.setReverbSendAmount(amount01)
    this.melody.setReverbSendAmount(amount01)
  }

  setDelayAmount(amount01: number): void {
    this.melody.setDelaySendAmount(amount01)
  }

  /** Route live Swing slider through the single swingForSubGenre source. */
  setLiveSwing(swing01: number | null): void {
    setGlobalSwingOverride(swing01)
    const subGenre = this.director.getState().subGenre as HipHopSubGenre
    const effective = swingForSubGenre(subGenre)
    setBassSwingFromSubGenre(subGenre)
    this.chord.setSwing(effective)
    this.melody.setSwing(effective)
    if (this.running) {
      this.regenerateAll()
    }
  }

  /**
   * Apply an emotional intent across the melody + chord layer. The melody
   * generator handles its own scale/velocity/duration shaping; we route the
   * chord technique here so 'beautiful' gets rolled chords without callers
   * having to know about both subsystems.
   *
   *   'sad' / 'melancholy' → natural-minor melody, velocity 0.4-0.6, legato.
   *   'beautiful' / 'lush' → rolled-chord chord technique, melody 7th/9th bias,
   *                          softer velocity ceiling.
   *   null                 → revert all overrides (chord technique reverts to
   *                          its mode-default on the next section change).
   */
  setEmotionalIntent(intent: 'sad' | 'melancholy' | 'beautiful' | 'lush' | null): void {
    // Normalize the user-facing vocabulary into the two internal categories.
    const normalized: 'sad' | 'beautiful' | null =
      intent === 'sad' || intent === 'melancholy' ? 'sad'
      : intent === 'beautiful' || intent === 'lush' ? 'beautiful'
      : null

    this.melody.setEmotionalIntent(normalized)

    if (normalized === 'beautiful') {
      // Rolled piano chords + Maj7/min9 tensions are the signature of lush
      // production. Override flag is true so the section-change auto-default
      // does not stomp on this until the user explicitly clears intent.
      this.chord.setTechnique('piano-rolled-chord')
    } else if (normalized === null) {
      // Let the per-section default chord technique take over again.
      this.chord.resetTechniqueOverride()
    }
    // 'sad' intentionally does not force a chord technique — block chords
    // under a minor-scale legato lead carry the mood without further gilding.
  }

  /** Read current emotional intent (null = neutral). */
  getEmotionalIntent(): 'sad' | 'beautiful' | null {
    return this.melody.getEmotionalIntent()
  }
}
