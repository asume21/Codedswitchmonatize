// Section 04 — Musical Director
//
// The central brain of the Organism's musical intelligence.
// Reads physics + organism state every frame, updates the unified
// MusicalState, and issues directives to all generators.
//
// This replaces the scattered decision logic that was spread across
// each generator. The director makes ALL musical decisions:
//   - Which sub-genre to use
//   - What groove parameters to set
//   - When to mutate patterns
//   - When to drop instruments for breathing room
//   - How to react to voice energy
//   - How to coordinate bass, drums, melody, and chords

import type { PhysicsState } from '../physics/types'
import { OrganismMode } from '../physics/types'
import type { OrganismState } from '../state/types'
import { OState } from '../state/types'
import { BassBehavior, MelodyBehavior } from '../generators/types'
import {
  type MusicalState,
  type HipHopSubGenre,
  type ArrangementSection,
  MODE_SUBGENRES,
  SUBGENRE_GROOVES,
  SUBGENRE_BPM,
  createDefaultMusicalState,
} from './MusicalState'
import {
  getProducerArrangementTotalBars,
  type ProducerArrangementSlot,
  getProducerArrangementSlot,
} from './ProducerArrangement'
import {
  getBassBehaviorFromSubGenre,
  shouldEnableSlide,
  getPortamentoTime,
  getBassFilterCutoffFromSubGenre,
} from '../generators/patterns/BassPatternLibrary'
import { getMelodyBehavior } from '../generators/patterns/MelodyPatternLibrary'
import type { ChordEvent } from '../generators/patterns/ChordProgressionBank'

// ── Sub-genre classification from physics ─────────────────────────────

function classifySubGenre(mode: OrganismMode, energy: number, density: number): HipHopSubGenre {
  const candidates = MODE_SUBGENRES[mode.toString()] ?? ['chill']

  // Use energy + density to pick from candidates:
  // High energy → pick more aggressive sub-genres (later in list)
  // Low energy → pick mellow sub-genres (earlier in list)
  const biasedIndex = Math.min(
    candidates.length - 1,
    Math.floor((energy * 0.6 + density * 0.4) * candidates.length)
  )
  return candidates[biasedIndex]
}

// ── Melody behavior from director context ─────────────────────────────

function computeMelodyBehavior(voiceActive: boolean, flowDepth: number, dropout: boolean): MelodyBehavior {
  if (dropout) return MelodyBehavior.Rest
  return getMelodyBehavior('heat', voiceActive, flowDepth)
}

// ── Root MIDI from pitch class ────────────────────────────────────────

const ROOT_POOL_BY_OCTAVE = [33, 36, 38, 40, 41, 43, 45, 48]  // A1–C3

function rootMidiFromPitchClass(pitchClass: number): number {
  // Find the closest note in bass range with the given pitch class
  // Default octave 2 (C2 = 36)
  const baseMidi = 24 + pitchClass  // octave 1
  // Clamp to bass range
  if (baseMidi < 33) return baseMidi + 12
  if (baseMidi > 48) return baseMidi - 12
  return baseMidi
}

// ══════════════════════════════════════════════════════════════════════
//  MUSICAL DIRECTOR
// ══════════════════════════════════════════════════════════════════════

/** Where in the form a section change happened.
 *  `slotIndex` — position in the slot list, which is what identifies a section
 *  (names repeat). `cycle` — which pass through the whole form, so a returning
 *  section can answer the last one instead of replaying it. */
export interface SectionChangeContext {
  slotIndex: number
  cycle: number
}

export type SectionChangeListener = (
  section: ArrangementSection,
  slot: ProducerArrangementSlot,
  ctx: SectionChangeContext,
) => void

/** Bars in a jam-mode loop. Four, because thirteen reference loops captured
 *  2026-08-18 resolved in four bars without exception — and because it matches
 *  DRUM_CORE_BARS, the phrase the ear already recognises as "the beat". */
const JAM_LOOP_BARS = 4

export class MusicalDirector {
  private state: MusicalState = createDefaultMusicalState()
  private lastArrangementBar = -1
  private lastSubGenre: HipHopSubGenre = 'boom-bap'
  private subGenreLockBars = 0  // don't change sub-genre too often
  private subGenrePinned = false // the user chose it: never reclassify
  private isGrooveLocked = false // Story Mode: lock the rhythm once in Flow
  private arrangementEnabled = false

  // ── Change listeners ────────────────────────────────────────────
  private subGenreChangeListeners: Array<(subGenre: HipHopSubGenre) => void> = []
  private sectionChangeListeners: Array<SectionChangeListener> = []
  // Which slot of the form is playing. Section changes are detected by INDEX,
  // not by name: templates repeat names (back-and-forth is verse/drop/verse/
  // drop/...), and a name comparison merges adjacent same-name slots into one
  // unbroken block. -1 = nothing entered yet / jam mode.
  private lastSlotIndex = -1
  private mutationListeners: Array<() => void> = []

  // ── Public API ──────────────────────────────────────────────────

  /** While pinned, only forceSubGenre() (an explicit choice) changes the style. */
  setSubGenrePinned(pinned: boolean): void {
    this.subGenrePinned = pinned
  }

  /** Set Story Mode (Groove Lock) status */
  setGrooveLocked(locked: boolean): void {
    this.isGrooveLocked = locked
  }

  /**
   * Set whether song/arrangement sections are active. Jam mode must be truly
   * sectionless: no hidden intro/build/drop state, no section listeners, and no
   * dropout/fill masks. Harmony can still advance elsewhere.
   */
  setArrangementEnabled(enabled: boolean): void {
    if (this.arrangementEnabled === enabled) return
    this.arrangementEnabled = enabled
    this.lastArrangementBar = -1

    if (!enabled) {
      this.state.section = 'none'
      this.state.sectionBar = 0
      this.state.arrangementTotalBars = 0
      this.state.drums.dropout = false
      this.state.bass.dropout = false
      this.state.melody.dropout = false
      this.state.drums.fillRequested = false
    }
  }

  /** Get the current unified musical state (read-only snapshot) */
  getState(): Readonly<MusicalState> {
    return this.state
  }

  /**
   * Main frame update — called by GeneratorOrchestrator every throttled frame.
   * Reads physics + organism state and updates the unified MusicalState.
   * Returns true if a pattern rebuild is needed (sub-genre or section changed).
   */
  update(physics: PhysicsState, organism: OrganismState, currentBar: number): boolean {
    let needsRebuild = false

    this.state.frameIndex = physics.frameIndex
    this.state.timestamp = physics.timestamp
    this.state.mode = physics.mode
    this.state.tempo = physics.pulse > 0 ? physics.pulse : this.state.tempo
    this.state.energy = physics.presence * 0.6 + physics.density * 0.4
    this.state.density = physics.density
    this.state.voiceActive = physics.voiceActive
    this.state.flowDepth = organism.flowDepth
    this.state.arrangementTotalBars = this.arrangementEnabled
      ? getProducerArrangementTotalBars()
      : 0

    // ── Sub-genre classification ──────────────────────────────────
    // Freeze sub-genre when: groove is locked, in Flow state, OR no voice
    // input. The mode classifier processes silence as random audio data,
    // producing erratic mode→sub-genre switches that fight the user's
    // preset selection. Without a live mic, the sub-genre stays put.
    const isFlow = organism.current === OState.Flow
    const shouldSkipGenreShift = this.subGenrePinned || this.isGrooveLocked || isFlow || !physics.voiceActive

    if (this.subGenreLockBars <= 0 && !shouldSkipGenreShift) {
      const newSubGenre = classifySubGenre(physics.mode, this.state.energy, physics.density)
      if (newSubGenre !== this.lastSubGenre) {
        this.lastSubGenre = newSubGenre
        this.state.subGenre = newSubGenre
        this.state.groove = { ...SUBGENRE_GROOVES[newSubGenre] }
        this.subGenreLockBars = 8  // don't change again for 8 bars
        needsRebuild = true

        // Notify listeners
        for (const cb of this.subGenreChangeListeners) cb(newSubGenre)
      }
    }

    // ── Arrangement section ───────────────────────────────────────
    // Below -1 a restart is still waiting: the old section plays on.
    if (currentBar !== this.lastArrangementBar && currentBar >= -1) {
      this.lastArrangementBar = currentBar
      if (this.subGenreLockBars > 0) this.subGenreLockBars--
      this.state.barsSinceLastMutation++

      // Keep Flow performance stable. Random drum mutation during playback can
      // make the beat feel like it forgets its own pocket.
      if (isFlow || this.isGrooveLocked) {
        this.state.mutationProbability = 0
      } else {
        this.state.mutationProbability = Math.min(0.6,
          this.state.barsSinceLastMutation / 48
        )
      }

      if (!this.arrangementEnabled) {
        this.state.section = 'none'
        this.state.sectionBar = 0
        this.lastSlotIndex = -1
        this.state.drums.dropout = false
        this.state.bass.dropout = false
        this.state.melody.dropout = false
        // THE TURNAROUND (reference-backed 2026-08-18). Thirteen captured loops
        // all put a small fill — hat roll, double snare, a hat-pattern change —
        // in the LAST BAR of the four-bar loop, cueing the reset. That is how a
        // 4-bar loop repeats indefinitely without feeling stuck: it announces
        // its own return.
        //
        // Jam mode used to force this flag off, so the announcement fired only
        // at section boundaries — sixteen-plus bars apart in Song Mode, and
        // never at all with the arrangement off. This is the user's oldest
        // stated requirement ("to freestyle you have to know where the beat is
        // GOING to go... change must be ANNOUNCED — that's what a turnaround is
        // for"), and the engine simply was not saying it.
        this.state.drums.fillRequested = (currentBar + JAM_LOOP_BARS) % JAM_LOOP_BARS === JAM_LOOP_BARS - 1
      } else {
        // Announced one bar early, like chord changes: parts hand over at the next
        // bar line, so announcing on the section's own first bar made the new
        // drums and chords arrive a bar late (no hats on bar 1 of the verse).
        const coming = getProducerArrangementSlot(currentBar + 1)

        // Section masks belong to the bar that is playing, never the announced one.
        // Bar -1 is the bar before a restart: it still belongs to the old section.
        if (currentBar >= 0) {
          const { slot, sectionBar } = getProducerArrangementSlot(currentBar)
          this.state.sectionBar = sectionBar
          this.state.drums.dropout = slot.drumDropout
          this.state.bass.dropout = slot.bassDropout
          this.state.melody.dropout = slot.melodyDropout
          this.state.drums.fillRequested = (sectionBar === slot.bars - 1)
        }

        if (coming.slotIndex !== this.lastSlotIndex) {
          this.lastSlotIndex = coming.slotIndex
          this.state.section = coming.slot.name
          needsRebuild = true
          this.state.drums.variantIndex = (this.state.drums.variantIndex + 1)

          // Notify section change listeners after state is complete.
          for (const cb of this.sectionChangeListeners) {
            cb(coming.slot.name, coming.slot, { slotIndex: coming.slotIndex, cycle: coming.cycle })
          }

          // Check for pattern mutation on section change
          if (!isFlow && !this.isGrooveLocked && Math.random() < this.state.mutationProbability) {
            this.state.barsSinceLastMutation = 0
            this.state.mutationProbability = 0
            for (const cb of this.mutationListeners) cb()
          }
        }
      }
    }

    // ── Per-engine directives ─────────────────────────────────────

    // Drums
    this.state.drums.subGenre = this.state.subGenre
    this.state.drums.hatDensityMult = 1.0  // base — reactive layer overrides
    this.state.drums.kickVelocityMult = 1.0

    // Bass
    const bassState = organism.current.toString()
    const bassBehavior = getBassBehaviorFromSubGenre(this.state.subGenre, bassState)
    this.state.bass.behavior = bassBehavior
    this.state.bass.slideEnabled = shouldEnableSlide(bassBehavior)
    this.state.bass.portamentoTime = getPortamentoTime(bassBehavior)
    this.state.bass.filterCutoff = getBassFilterCutoffFromSubGenre(this.state.subGenre, physics.pocket)
    this.state.bass.rootMidi = rootMidiFromPitchClass(this.state.rootPitchClass)

    // Melody
    this.state.melody.behavior = computeMelodyBehavior(
      physics.voiceActive, organism.flowDepth, this.state.melody.dropout
    )

    return needsRebuild
  }

  /**
   * Handle state transition — called when organism state changes
   * (Dormant → Awakening → Breathing → Flow)
   */
  onStateTransition(to: OState, physics: PhysicsState): void {
    // On awakening: pick initial sub-genre and groove
    if (to === OState.Awakening) {
      // Use energy=0 so we always pick candidates[0] — the calm anchor subGenre
      // (boom-bap for Smoke/Glow, trap for Heat) rather than a mid-list pick
      // that depends on the bootstrap physics energy value.
      const subGenre = this.subGenrePinned
        ? this.state.subGenre
        : classifySubGenre(physics.mode, 0, 0)
      this.state.subGenre = subGenre
      this.lastSubGenre = subGenre
      this.state.groove = { ...SUBGENRE_GROOVES[subGenre] }
      this.subGenreLockBars = 4

      // Reset mutation tracking
      this.state.barsSinceLastMutation = 0
      this.state.mutationProbability = 0
    }

    // On flow: allow sub-genre to adapt more freely
    if (to === OState.Flow) {
      this.subGenreLockBars = Math.min(this.subGenreLockBars, 2)
    }
  }

  /**
   * Chord change notification — updates the unified state so all
   * generators can access chord information.
   */
  setCurrentChord(chord: ChordEvent, rootPitchClass: number): void {
    this.state.rootPitchClass = rootPitchClass
    this.state.currentChordIntervals = chord.intervals
    this.state.currentChordRootOffset = chord.rootOffset
    this.state.currentChordLabel = chord.label
    this.state.melody.chordTones = chord.intervals

    // Update bass root from chord
    this.state.bass.rootMidi = rootMidiFromPitchClass(
      (rootPitchClass + chord.rootOffset) % 12
    )
  }

  /** Set detected scale from ScaleSnapEngine */
  setScale(rootPitchClass: number, intervals: number[]): void {
    this.state.rootPitchClass = rootPitchClass
    this.state.scaleIntervals = intervals
  }

  // applyReactiveMultipliers was deleted (Part 2): it wrote state.*.volumeMult
  // which nothing read — MixEngine owns the mix now. Per-frame reactive volume
  // was the churn Part 2 removed. Had zero callers.

  /** Force a specific sub-genre (from Astutely bridge command) */
  forceSubGenre(subGenre: HipHopSubGenre): void {
    this.state.subGenre = subGenre
    this.lastSubGenre = subGenre
    this.state.groove = { ...SUBGENRE_GROOVES[subGenre] }
    this.subGenreLockBars = 16  // lock for longer when forced
    for (const cb of this.subGenreChangeListeners) cb(subGenre)
  }

  // ── Event subscriptions ─────────────────────────────────────────

  /** Subscribe to sub-genre changes. Returns unsubscribe function. */
  onSubGenreChange(cb: (subGenre: HipHopSubGenre) => void): () => void {
    this.subGenreChangeListeners.push(cb)
    return () => {
      this.subGenreChangeListeners = this.subGenreChangeListeners.filter(c => c !== cb)
    }
  }

  /** Subscribe to arrangement section changes. Returns unsubscribe function. */
  onSectionChange(cb: SectionChangeListener): () => void {
    this.sectionChangeListeners.push(cb)
    return () => {
      this.sectionChangeListeners = this.sectionChangeListeners.filter(c => c !== cb)
    }
  }

  /** Subscribe to pattern mutation events. Returns unsubscribe function. */
  onMutation(cb: () => void): () => void {
    this.mutationListeners.push(cb)
    return () => {
      this.mutationListeners = this.mutationListeners.filter(c => c !== cb)
    }
  }

  /** Reset to default state */
  /** Count the song form from its first section again, whatever is playing now. */
  restartForm(): void {
    this.lastArrangementBar = NaN
    this.lastSlotIndex = -1
    this.state.drums.variantIndex = 0
  }

  reset(): void {
    this.state = createDefaultMusicalState()
    this.lastArrangementBar = -1
    this.lastSubGenre = 'chill'
    this.subGenreLockBars = 0
  }

  dispose(): void {
    this.subGenreChangeListeners = []
    this.sectionChangeListeners = []
    this.mutationListeners = []
  }
}
