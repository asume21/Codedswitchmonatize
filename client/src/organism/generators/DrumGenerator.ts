// Section 04 — Drum Generator

import * as Tone from 'tone'
import { VoiceGate } from './VoiceGate'
import { orgLog }             from '../../lib/perf/organismLog'
import { GeneratorBase }      from './GeneratorBase'
import { GeneratorName, DrumInstrument } from './types'
import type { DrumHit }       from './types'
import { getLivePartStart, livePartStartOffset, quantizeGridTime } from './CompositionClock'
import { SampledDrumKit }       from './SampledDrumKit'
import { logPart }              from './partLog'
import type { PhysicsState }   from '../physics/types'
import { OrganismMode }        from '../physics/types'
import type { OrganismState }  from '../state/types'
import { OState }              from '../state/types'
import { getConductor }        from '../conductor/Conductor'
import { mulberry32, getSessionSalt, hashString } from './freeplay/utils'
import { DEFAULT_HAT_AMOUNT, setHatAmount } from './freeplay/hatAmount'
import { swingForSubGenre } from './patterns/DrumPatternLibrary'
import { applyGroovePocket, GROOVE_SLOT_COUNT } from './groove'
import { retirePart } from './partLifecycle'
import { getRapStyle } from './rap/rapStyles'
import { emitNote } from '../performance/performanceStream'

const GENRE_VELOCITY_PROFILES: Record<string, (velocity: number) => number> = {
  'latin': (v: number) => v < 0.6 ? v * 0.7 : v,
  'jazz': (v: number) => v < 0.6 ? v * 0.7 : v,
  'lo-fi': (v: number) => v < 0.6 ? v * 0.75 : v,
  'chill': (v: number) => v < 0.6 ? v * 0.75 : v,
  'west-coast': (v: number) => v < 0.6 ? v * 0.8 : v,
  'rock': (v: number) => v * 0.3 + 0.7,
  'edm': (v: number) => v * 0.2 + 0.8,
  'trap': (v: number) => v * 0.25 + 0.75,
  'drill': (v: number) => v * 0.2 + 0.8,
  'phonk': (v: number) => v * 0.15 + 0.85,
  'default': (v: number) => v,
}

/** Velocity above which a hat is voiced OPEN rather than closed (the kit's own
 *  split — see resolveVoice). Shared so the thinning rule below and the voice
 *  selection can never drift apart. */
export const OPEN_HAT_VELOCITY_SPLIT = 0.55

/**
 * Section density thinning — which hits survive a sparse section.
 *
 * The sparse tier used to keep Kick and Snare and drop everything else, while
 * the orchestrator's comment claimed it produced a "kick+hat skeleton". The
 * comment was right and the code was wrong: in hip-hop the hats ARE the motion,
 * so removing them first does not read as sparse, it reads as broken. The
 * sparse tier now keeps the CLOSED hats (the pulse) and drops the loud
 * decoration — perc and open-hat accents — which is what actually makes a
 * breakdown feel stripped.
 *
 * Exported and pure so the ladder is testable without a Tone transport.
 */
export function keepAtDensity(hit: DrumHit, density: number): boolean {
  if (density >= 0.75) return true                              // drop/build: everything
  if (density >= 0.45) return hit.instrument !== DrumInstrument.Perc   // verse: no fills
  // intro/breakdown (< 0.45): backbeat + closed-hat pulse, no perc, no open hats.
  if (hit.instrument === DrumInstrument.Perc) return false
  if (hit.instrument === DrumInstrument.Hat) return hit.velocity <= OPEN_HAT_VELOCITY_SPLIT
  return true
}

/** Longest synth drum (the drop impact: a half note plus release) with room to spare. */
const SYNTH_TAIL_SEC = 4

/** Which drums a beat plays: its number, and whose shelf (null = the shared one). */
interface DrumCast { salt: number; typeBeat: string | null }

export class DrumGenerator extends GeneratorBase {
  /** The loaded drum kit, so the editor can play the captured hits on the same
   *  samples instead of falling back to its own synth drum set. */
  protected currentVoiceId(): string | undefined {
    return this.sampledKit?.getKitSource()
  }

  readonly output: Tone.Gain

  // Kick: sub layer + click transient
  private kickSub:   Tone.MembraneSynth | null = null
  private kickClick: Tone.NoiseSynth | null = null
  private kickBus:   Tone.Gain | null = null

  // Snare: noise body + tonal ring
  private snareBody: Tone.NoiseSynth | null = null
  private snareTone: Tone.MembraneSynth | null = null
  private snareBus:  Tone.Gain | null = null

  // Hat: closed (short decay) + open (long decay) — NoiseSynth + highpass sounds
  // far more like real hi-hats than MetalSynth's FM screech which reads as techno.
  private hat:        Tone.NoiseSynth | null = null
  private hatOpen:    Tone.NoiseSynth | null = null
  private hatFilter:  Tone.Filter | null = null

  // Perc: bandpass noise
  private perc:       Tone.NoiseSynth | null = null
  private percFilter: Tone.Filter | null = null

  // Master drum bus
  private compressor: Tone.Compressor | null = null
  private sampleBus: Tone.Gain | null = null
  // The synth drums only back up the samples (and layer the drop impact), so
  // they stay unplugged until one is hit.
  private kickGate:  VoiceGate | null = null
  private snareGate: VoiceGate | null = null
  private hatGate:   VoiceGate | null = null
  private percGate:  VoiceGate | null = null
  private sampledKit: SampledDrumKit | null = null

  private part: Tone.Part | null = null
  private microFillPart: Tone.Part | null = null
  private hasStartedPlayback: boolean = false

  // Physics cache
  private currentBounce:   number = 0
  private currentPresence: number = 0
  private currentPocket:   number = 0

  // Kit preset — timbre varies per pattern rebuild for sound variety
  private currentKickNote: string = 'C1'

  // Reactive multipliers (Section 05)
  private hatDensityMult:      number = 1.0
  private kickVelocityMult:    number = 1.0

  // Sidechain callback — fired on every kick hit so the bass channel can duck
  private onKickTrigger: ((time: number) => void) | null = null

  // Track last kick time for hat-on-kick ducking
  private lastKickTime: number = 0
  private lastOutputGain: number = 0
  private currentSubGenre: string = ''
  swingAmount: number = 0

  // Per-voice last-trigger time. Monophonic Tone synths (MembraneSynth, NoiseSynth,
  // MetalSynth) require every new trigger time to be ≥ the previous one on that voice.
  // Humanization jitter can go negative, so we clamp each voice's next time here.
  private lastTriggerByVoice: Map<string, number> = new Map()

  constructor() {
    super(GeneratorName.Drum)

    this.output     = new Tone.Gain(1)
    // Near-transparent drum bus comp. The signal already hits the ChannelStrip
    // compressor and then the MasterBus glue comp — three compressors in series
    // (was -24/2.4 here) was squashing kick/snare transients flat. -8 threshold,
    // 1.4:1 ratio means this only catches the loudest peaks for safety.
    this.compressor = new Tone.Compressor({ threshold: -8, ratio: 1.4, attack: 0.012, release: 0.18 })
    this.compressor.connect(this.output)
    this.sampleBus = new Tone.Gain(1.0)
    this.sampleBus.connect(this.compressor)
    this.sampledKit = new SampledDrumKit(this.sampleBus)

    // ── Kick: sub + click layered ──
    this.kickBus  = new Tone.Gain(0.85)
    // No kick distortion — saturator on master bus is sufficient.
    this.kickGate = new VoiceGate(this.kickBus, this.compressor)

    this.kickSub = new Tone.MembraneSynth({
      pitchDecay:  0.06,
      octaves:     2.5,
      oscillator:  { type: 'sine' },
      envelope:    { attack: 0.001, decay: 0.32, sustain: 0.0, release: 0.22 },
    })
    this.kickSub.volume.value = -6
    this.kickSub.connect(this.kickBus)

    this.kickClick = new Tone.NoiseSynth({
      noise:    { type: 'white' },
      envelope: { attack: 0.001, decay: 0.02, sustain: 0 },
    })
    this.kickClick.volume.value = -10  // louder click for transient definition on small speakers
    this.kickClick.connect(this.kickBus)

    // ── Snare: body + tonal ring ──
    this.snareBus = new Tone.Gain(0.9)
    this.snareGate = new VoiceGate(this.snareBus, this.compressor)

    this.snareBody = new Tone.NoiseSynth({
      noise:    { type: 'pink' },
      // decay 0.08 (was 0.15): a 150ms unfiltered noise tail read as a "woosh"
      // wash instead of a boom-bap crack. Tighter tail = snap, not sweep.
      envelope: { attack: 0.001, decay: 0.08, sustain: 0 },
    })
    this.snareBody.volume.value = -12  // was -9: cut the washy noise body further toward a crack
    this.snareBody.connect(this.snareBus)

    this.snareTone = new Tone.MembraneSynth({
      pitchDecay: 0.01,
      octaves:    2,           // was 4
      oscillator: { type: 'triangle' },
      envelope:   { attack: 0.001, decay: 0.1, sustain: 0, release: 0.08 },
    })
    this.snareTone.volume.value = -15  // was -12
    this.snareTone.connect(this.snareBus)

    // ── Hat: white NoiseSynth + highpass — natural hi-hat snap without FM screeching ──
    this.hatFilter = new Tone.Filter({ frequency: 8000, type: 'highpass', Q: 0.4 })
    this.hatGate = new VoiceGate(this.hatFilter, this.compressor)

    this.hat = new Tone.NoiseSynth({
      noise:    { type: 'white' },
      envelope: { attack: 0.001, decay: 0.045, sustain: 0, release: 0.01 },
    })
    this.hat.volume.value = -20
    this.hat.connect(this.hatFilter)

    // Open hat — a SHORT "tss", not a long sweep. decay 0.12 (was 0.22): the
    // 220ms white-noise tail read as an off-beat "woosh" in boom-bap (the user's
    // off-beat woosh). Shorter tail = a hat tick that breathes without sweeping.
    this.hatOpen = new Tone.NoiseSynth({
      noise:    { type: 'white' },
      envelope: { attack: 0.001, decay: 0.12, sustain: 0, release: 0.04 },
    })
    this.hatOpen.volume.value = -22
    this.hatOpen.connect(this.hatFilter)

    // ── Perc: bandpass noise for rim/shaker ──
    this.percFilter = new Tone.Filter({ frequency: 2000, type: 'bandpass', Q: 1.5 })
    this.percGate = new VoiceGate(this.percFilter, this.compressor)

    this.perc = new Tone.NoiseSynth({
      noise:    { type: 'pink' },
      envelope: { attack: 0.001, decay: 0.07, sustain: 0 },
    })
    this.perc.volume.value = -22
    this.perc.connect(this.percFilter)

    this.setOutputLevel(0)
  }

  processFrame(physics: PhysicsState, organism: OrganismState): void {
    this.currentBounce   = physics.bounce
    this.currentPresence = physics.presence
    this.currentPocket   = physics.pocket

    // Composer's role caps activity; reactive curve adds feel under the ceiling.
    const targetLevel = this.computeTargetLevel(organism) * this.roleCeiling()
    this.activityLevel += this.smoothingCoeff(80) * (targetLevel - this.activityLevel)
    this.setOutputLevel(this.activityLevel)
  }

  // Tunable micro-timing and groove settings
  private lazySnareMinMs: number = 5
  private lazySnareMaxMs: number = 15
  private hatCyclicPattern: number[] = [1.0, 0.4, 0.75, 0.5]
  private hatShuffleMinPct: number = 1.5
  private hatShuffleMaxPct: number = 3.0

  /** New beat, new drums: one recording per voice, held until the next beat.
   *  They load now but come in with the next pattern: while a beat plays, the
   *  old pattern keeps its own drums up to the downbeat that replaces it. */
  castForNewBeat(salt: number, typeBeat: string | null = null): void {
    this.nextCast = { salt, typeBeat }
    this.sampledKit?.preload(typeBeat)
    if (!this.part) this.useCast(this.nextCast)
  }
  private nextCast: DrumCast | null = null
  private playingCast: DrumCast | null = null

  private useCast(cast: DrumCast | null): void {
    if (!cast || cast === this.playingCast) return
    this.playingCast = cast
    this.sampledKit?.castForNewBeat(cast.salt, cast.typeBeat)
  }

  /** Forward genre target to the sampled kit so it can re-rank voice pools by profile. */
  setGenreTarget(subGenre: string): void {
    this.currentSubGenre = subGenre
    this.sampledKit!.setGenreTarget(subGenre)

    const sg = subGenre.toLowerCase()
    if (sg.includes('jazz') || sg.includes('latin') || sg.includes('funk')) {
      this.swingAmount = 0.08
    } else if (sg.includes('edm') || sg.includes('rock')) {
      this.swingAmount = 0
    } else if (sg.includes('boom-bap')) {
      this.swingAmount = 0.05
    } else if (sg.includes('lo-fi') || sg.includes('chill')) {
      this.swingAmount = 0.04
    } else {
      this.swingAmount = 0.02
    }
  }

  private enabled: boolean = true

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) {
      this.reset()
    } else if (this.patternLocked && this.lockedHits.length > 0) {
      // onStateTransition returns early when pattern is locked, so rebuild
      // directly from the saved hits so the Part resumes immediately.
      this.rebuildPart(this.lockedHits)
    }
  }

  setLazySnareRange(minMs: number, maxMs: number): void {
    this.lazySnareMinMs = Math.max(0, minMs)
    this.lazySnareMaxMs = Math.max(minMs, maxMs)
  }

  setHatCyclicPattern(pattern: number[]): void {
    if (pattern.length > 0) {
      this.hatCyclicPattern = [...pattern]
    }
  }

  setHatShuffleRange(minPct: number, maxPct: number): void {
    this.hatShuffleMinPct = Math.max(0, minPct)
    this.hatShuffleMaxPct = Math.max(minPct, maxPct)
  }

  onStateTransition(to: OState, _physics: PhysicsState): void {
    if (!this.enabled) return
    if (to === OState.Dormant) {
      this.stopPart()
      this.activityLevel = 0
      return
    }
    // Pattern building is owned by GeneratorOrchestrator (buildDrumHits →
    // loadGeneratedPattern) so the freeplay improviser, not the static authored
    // library, is always the source.  This method only handles Dormant teardown.
  }

  reset(): void {
    this.stopPart()
    this.activityLevel   = 0
    this.currentBounce   = 0
    this.currentPresence = 0
    this.currentPocket   = 0
    this.hasStartedPlayback = false
    this.lastRebuildTime = -Infinity  // clear throttle so next onStateTransition always rebuilds
    this.lastTriggerByVoice.clear()
    this.lastBroadcastSig  = ''
    this.lastBroadcastTime = 0
    this.setOutputLevel(0)
  }

  // ── Pattern lock ─────────────────────────────────────────────────
  // When locked, the drum pattern is frozen — physics/state transitions
  // no longer rebuild it. The user can still tweak individual parameters
  // (hat density, kick velocity, tempo) without losing the groove.

  private patternLocked = false
  private lockedHits: DrumHit[] = []
  private currentHits: DrumHit[] = []   // snapshot updated by rebuildPart

  lockPattern(): DrumHit[] {
    this.patternLocked = true
    // Use the snapshot stored by rebuildPart — no Tone.js internal access needed
    this.lockedHits = [...this.currentHits]
    return this.lockedHits
  }

  unlockPattern(): void {
    this.patternLocked = false
    this.lockedHits = []
  }

  isPatternLocked(): boolean { return this.patternLocked }

  getLockedHits(): DrumHit[] { return this.lockedHits }

  /**
   * Replace ONE voice's hits and keep the rest of the kit playing.
   *
   * A CSBL vibe names one part — trap.hats("2-step") is a hi-hat instruction, not a
   * whole kit. Loading its four hats as the entire pattern replaced the kick and
   * snare with nothing, so selecting a hat vibe produced four quiet closed hats a
   * bar and read as "I can't even hear any drums".
   *
   * Merging also means vibes STACK: pick a kick, then a hat, then a snare, and you
   * are assembling a kit one named part at a time — which is what the vocabulary is
   * for. Falls back to the live pattern when nothing is locked yet.
   */
  applyRoleHits(instrument: DrumInstrument, hits: DrumHit[]): void {
    const base = this.lockedHits.length > 0 ? this.lockedHits : this.currentHits
    const kept = base.filter(h => h.instrument !== instrument)
    const merged = [...kept, ...hits].sort((a, b) => {
      const bar = (t: string) => Number(t.split(':')[0]) || 0
      const beat = (t: string) => Number(t.split(':')[1]) || 0
      const sub = (t: string) => Number(t.split(':')[2]) || 0
      return (bar(a.time) - bar(b.time)) || (beat(a.time) - beat(b.time)) || (sub(a.time) - sub(b.time))
    })
    this.loadGeneratedPattern(merged, true)
    this.lockPattern()
  }

  // ── Reactive mutation methods (Section 05) ────────────────────────

  /** How many hats play (0..1, the written beat at the default). Lands on the next bar. */
  setHatAmount(amount: number): void {
    if (amount === this.hatAmount) return
    this.hatAmount = amount
    if (this.part) this.rebuildPart(this.patternLocked ? this.lockedHits : this.rawHits)
  }
  private hatAmount = DEFAULT_HAT_AMOUNT

  /** Hat LOUDNESS, despite the name. How many play is setHatAmount. */
  setHatDensityMultiplier(multiplier: number): void {
    this.hatDensityMult = Math.max(0, multiplier)
  }

  setKickVelocityMultiplier(multiplier: number): void {
    this.kickVelocityMult = Math.max(0, multiplier)
  }

  // ── Private ──────────────────────────────────────────────────────

  private computeTargetLevel(organism: OrganismState): number {
    switch (organism.current) {
      case OState.Dormant:   return 0
      case OState.Awakening: return 0.25 * organism.awakeningProgress
      case OState.Breathing: return 0.56 * organism.breathingWarmth
      // 0.88 (was 0.78): the drums NEVER reached full level even in Flow, and
      // after the serial compressor stack there was no makeup gain anywhere —
      // the beat sat quiet against any reference, which reads as amateur before
      // the notes are even judged. Master headroom (-9 dB) + the -0.3 dBFS
      // WaveShaper ceiling absorb the increase safely.
      case OState.Flow:      return 0.88
      default:               return 0
    }
  }

  // Rebuild throttle — prevent rapid Part rebuilds from flooding the audio scheduler.
  // The MusicalDirector can trigger rebuilds on sub-genre changes, mutations, AND
  // state transitions. Without a throttle, these can pile up in the same frame.
  private lastRebuildTime: number = -Infinity
  private static readonly MIN_REBUILD_INTERVAL_MS = 900

  /** Load an AI-generated pattern externally (Gap 2 — generative patterns).
   *  Honors `this.enabled` so MusicalDirector sub-genre changes and pattern
   *  mutations cannot force-inject drums while the user has soloed them off. */
  loadGeneratedPattern(hits: DrumHit[], force = false): void {
    if (!this.enabled) return
    const now = performance.now()
    if (!force && now - this.lastRebuildTime < DrumGenerator.MIN_REBUILD_INTERVAL_MS) return
    this.lastRebuildTime = now
    this.rawHits = hits
    // TANK BUILD: forced rebuilds (sub-genre changes, state transitions) yield
    // to the event loop so the Tone.js audio scheduler can process pending
    // callbacks before we create a new Tone.Part. Without this yield, the
    // synchronous Part creation + start() starves the scheduler → audio stall.
    if (force) {
      setTimeout(() => this.rebuildPart(hits), 0)
    } else {
      this.rebuildPart(hits)
    }
  }

  /**
   * Store incoming section density before its pattern is built. Callers that
   * are about to load a replacement pattern can skip an unnecessary interim
   * Part rebuild, which is especially important at section boundaries.
   */
  /** DIAGNOSTIC (read-only) — Part state, so __orgDebug can explain a silent
   *  drum channel without a debugger. Mirrors TextureGenerator.getPadDebug.
   *    hasPart=false      → nothing scheduled at all (stopPart ran, or an empty build)
   *    events=0           → a Part exists but carries no notes (a wipe that never refilled)
   *    started=false      → built but never .start()ed
   *    loopEnd            → how long a silent stretch can last before the loop wraps
   *    rawHits=0          → the BUILDER produced nothing; the fault is upstream of Tone
   *  A silent channel with hasPart, events>0 and started=true means the Part is
   *  scheduled but its callback is not firing — a Transport/timing fault, not a
   *  generator one. */
  getPartDebug(): Record<string, unknown> {
    const part = this.part as unknown as { length?: number; state?: string; loopEnd?: unknown } | null
    return {
      hasPart:   part !== null,
      events:    part?.length ?? 0,
      state:     part?.state ?? 'none',
      loopEnd:   String(part?.loopEnd ?? ''),
      started:   this.hasStartedPlayback,
      rawHits:   this.rawHits.length,
      enabled:   this.enabled,
      loopMode:  this._loopMode,
      sectionDensity: Number(this.sectionDensity.toFixed(2)),
      msSinceRebuild: Math.round(performance.now() - this.lastRebuildTime),
      samples: this.sampledKit?.getDebug() ?? null,
      // WHERE the hits sit inside the loop window. A Part can be `started` with a
      // healthy event count and full gain and still produce silence for bars at a
      // time if its events are clustered in part of the window — the loop dutifully
      // replays the empty half. Counting events per bar is the only way to see it;
      // every other field looks perfectly healthy while it happens.
      hitsPerBar: this.currentHits.reduce<number[]>((acc, h) => {
        const bar = Number(h.time.split(':')[0])
        if (Number.isFinite(bar)) acc[bar] = (acc[bar] ?? 0) + 1
        return acc
      }, []),
    }
  }

  setSectionDensity(density: number, rebuild = true): void {
    const prev = this.sectionDensity
    this.sectionDensity = Math.max(0, Math.min(1.5, density))
    const tierOf = (d: number) => d >= 0.75 ? 2 : d >= 0.45 ? 1 : 0
    if (rebuild && tierOf(prev) !== tierOf(this.sectionDensity) && this.rawHits.length > 0 && !this.patternLocked) {
      this.rebuildPart(this.rawHits)
    }
  }

  /** Immediate audition hit for voice/WOW interactions. Disabled when the user
   *  has soloed drums off — vocal WOW shots must not bypass the mute. */
  triggerImmediateHit(instrument: DrumInstrument, velocity = 0.75): void {
    if (!this.enabled) return
    const time = Tone.immediate() + 0.018
    this.triggerDrum(instrument, time, Math.max(0.2, Math.min(1, velocity)), velocity)
  }

  /**
   * Section-impact hit — schedules a "drop boom" at the given AudioContext time.
   * Layers a low sub-octave kick (G0, long decay) under a brief noise burst to
   * give the entry into drop/drop2 sections the cinematic *thump* listeners
   * associate with a real producer drop. Honors the mute (this.enabled) so a
   * soloed-off kit can't be revived by section changes.
   *
   * @param time AudioContext.currentTime to schedule the hit at (default: next ~18ms)
   * @param velocity 0-1, default 0.95 — drops should be loud
   */
  triggerImpact(time?: number, velocity = 0.95): void {
    if (!this.enabled) return
    const at = time ?? Tone.now() + 0.018
    const vel = Math.max(0.5, Math.min(1, velocity))

    // Sub boom — drop the kick an octave below the current preset and stretch
    // its decay. We re-use kickSub rather than allocating a new voice so the
    // hit goes through the existing kick → kickBus → compressor signal chain.
    const subTime = this.clampTime('kickSub', at)
    this.kickGate?.open(subTime + SYNTH_TAIL_SEC)
    this.kickSub!.triggerAttackRelease('G0', '2n', subTime, vel)
    // Click layer for transient definition on small speakers.
    this.triggerNoise('kickClick', this.kickClick!, '16n', at, vel * 0.55)
    // Hi-frequency splash — re-use the open-hat NoiseSynth via a longer release.
    // It already routes through the high-pass filter so it reads as cymbal-like.
    const hatTime = this.clampTime('hatOpen', at + 0.002)
    this.hatGate?.open(hatTime + SYNTH_TAIL_SEC)
    this.hatOpen!.triggerAttackRelease('4n', hatTime, vel * 0.7)

    this.lastKickTime = subTime
    if (this.onKickTrigger) this.onKickTrigger(subTime)
  }

  /** The last hit of the beat: kick and open hat together, left to ring. */
  playLastHit(time: number): void {
    if (this._loopMode || !this.playEvent) return
    this.applyArrangementMultiplierAt(1, time)
    for (const [instrument, velocity] of [[DrumInstrument.Kick, 0.95], [DrumInstrument.Hat, 0.7]] as const) {
      this.playEvent(time, { time: '0:0:0', instrument, velocity, open: instrument === DrumInstrument.Hat, microShift: 0 })
    }
  }

  // ── Kit presets — deterministic per mode so the groove keeps one body ──

  private static readonly KIT_PRESETS = [
    // Classic — warm boom-bap feel
    { kickNote: 'C1',  kickPitchDecay: 0.05, kickVol: -6,  snareDecay: 0.15, snareVol: -9,  hatDecay: 0.05, hatVol: -19, hatResonance: 3400, percDecay: 0.07, percVol: -21 },
    // Punchy — tighter transients, brighter hat
    { kickNote: 'D1',  kickPitchDecay: 0.03, kickVol: -5,  snareDecay: 0.10, snareVol: -8,  hatDecay: 0.03, hatVol: -19, hatResonance: 3800, percDecay: 0.05, percVol: -20 },
    // Lo-fi / dusty — deep kick, long snare, muffled hat
    { kickNote: 'A#0', kickPitchDecay: 0.08, kickVol: -8,  snareDecay: 0.22, snareVol: -11, hatDecay: 0.08, hatVol: -22, hatResonance: 2600, percDecay: 0.10, percVol: -23 },
    // Hard — higher pitch kick, crispy hat, tight snare
    { kickNote: 'E1',  kickPitchDecay: 0.04, kickVol: -5,  snareDecay: 0.12, snareVol: -8,  hatDecay: 0.04, hatVol: -20, hatResonance: 3600, percDecay: 0.06, percVol: -21 },
    // Deep 808 — very sub-heavy kick, dry snare snap, minimal hat
    { kickNote: 'G0',  kickPitchDecay: 0.09, kickVol: -5,  snareDecay: 0.08, snareVol: -8,  hatDecay: 0.025, hatVol: -22, hatResonance: 4200, percDecay: 0.04, percVol: -24 },
    // Crispy Trap — short punchy kick, sharp snare, sparkly hat
    { kickNote: 'F1',  kickPitchDecay: 0.02, kickVol: -5,  snareDecay: 0.09, snareVol: -7,  hatDecay: 0.025, hatVol: -20, hatResonance: 3900, percDecay: 0.04, percVol: -20 },
    // Vinyl — wide pitch decay, long dusty snare, rolled-off hat
    { kickNote: 'B0',  kickPitchDecay: 0.10, kickVol: -7,  snareDecay: 0.28, snareVol: -12, hatDecay: 0.10, hatVol: -23, hatResonance: 2300, percDecay: 0.12, percVol: -24 },
  ] as const

  // Map physics modes to one grounded kit preset. Random kit swaps were making
  // the drummer sound like it changed rooms whenever the pattern rebuilt.
  // Indices match KIT_PRESETS array: 0=Classic, 1=Punchy, 2=Lo-fi, 3=Hard, 4=Deep808, 5=CrispyTrap, 6=Vinyl
  private static readonly MODE_KIT_MAP: Record<string, number> = {
    [OrganismMode.Heat]:   1,
    [OrganismMode.Gravel]: 0,
    [OrganismMode.Smoke]:  0,
    [OrganismMode.Ice]:    2,
    [OrganismMode.Glow]:   0,
  }

  private currentPhysicsMode: OrganismMode = OrganismMode.Glow
  private sectionDensity: number = 1.0
  private rawHits: DrumHit[] = []
  private grooveSnareLagMs: number[] = Array(16).fill(0)
  private grooveHatShiftPct: number[] = []

  /**
   * Scales how far the groove template pushes and drags. 1 = as authored.
   *
   * MEASURED 2026-08-09 against audio/reference-beats: our onset timing spread is
   * 6.0ms where the reference beats sit at 8.6ms — we are more metronomic than real
   * hip-hop, which is the "mechanical / stiff" complaint expressed as a number. The
   * magnitudes below were hard-coded, so there was no way to test whether more human
   * timing actually sounds better. Now it can be A/B'd rather than argued about.
   */
  private humanizeAmount: number = 1

  setHumanizeAmount(amount: number): void {
    this.humanizeAmount = Math.max(0, Math.min(4, amount))
    this.buildGrooveTemplate()
    if (this.rawHits.length > 0 && !this.patternLocked) this.rebuildPart(this.rawHits)
  }

  getHumanizeAmount(): number { return this.humanizeAmount }

  private buildGrooveTemplate(): void {
    // Generate static humanization offsets per 16th-slot. Seeded off the
    // freeplay session salt (same convention as Bass/Chord/GeneratorOrchestrator's
    // freeplay RNGs) so setFreeplaySeed(...) + restart reproduces the exact
    // groove micro-timing feel, not just the pattern/note choices.
    const rng = mulberry32(hashString('groove-template') + getSessionSalt())
    const amt = this.humanizeAmount
    this.grooveHatShiftPct = Array.from({ length: 16 }, () => (rng() - 0.5) * 1.5 * amt)
    this.grooveSnareLagMs  = Array.from({ length: 16 }, () => rng() * 8 * amt)
  }

  getGroovePocket(): number[] {
    if (this.grooveHatShiftPct.length === 0) this.buildGrooveTemplate()
    const bpm = Tone.getTransport().bpm.value || 120
    const sixteenthDurationSec = 60 / (bpm * 4)

    return Array.from({ length: GROOVE_SLOT_COUNT }, (_, slot) => {
      let offset = 0
      if (slot === 4 || slot === 12) {
        offset = Math.max(offset, (this.grooveSnareLagMs[slot] ?? 0) / 1000)
      }

      const shiftPct = (this.grooveHatShiftPct[slot] ?? 0) / 100
      if (shiftPct > 0) {
        offset = Math.max(offset, shiftPct * sixteenthDurationSec)
      }
      // NOTE (2026-07-10 fire-beats cohesion): swing is NOT re-added here.
      // The pocket carries human micro-feel only (snare lag, hat shift). Swing
      // is the ONE authored source — swungTime(swingForSubGenre) in freeplay and
      // the pattern-authored sub.swing in the library path. Adding swingAmount
      // here double-swung every off-beat (trap: authored 0.10 of a 16th + up to
      // ~80ms pocket = a rubbery pocket that never locked). See plan
      // 2026-07-10-fire-beats-shared-pocket.md.
      return offset
    })
  }

  private applyKitPreset(): void {
    const idx    = DrumGenerator.MODE_KIT_MAP[this.currentPhysicsMode] ?? 0
    const preset = DrumGenerator.KIT_PRESETS[idx]
    this.sampledKit!.setKeyRoot(getConductor().getKeyPitchClass())
    this.sampledKit!.setMode(this.currentPhysicsMode)
    this.currentKickNote          = preset.kickNote
    this.kickSub!.pitchDecay       = preset.kickPitchDecay
    // Step 5: lower kickSub by ~6 dB when style bass is kick808, drillSlide, or kickStutter so kick sub doesn't stack with 808
    const rapStyle = getRapStyle(this.currentSubGenre.toLowerCase())
    const is808BassStyle = rapStyle?.bass === 'kick808' || rapStyle?.bass === 'drillSlide' || rapStyle?.bass === 'kickStutter'
    this.kickSub!.volume.rampTo(preset.kickVol - (is808BassStyle ? 6 : 0), 0.3)
    this.snareBody!.envelope.decay = preset.snareDecay
    this.snareBody!.volume.rampTo(preset.snareVol, 0.3)
    this.hat!.envelope.decay       = preset.hatDecay
    this.hat!.volume.rampTo(preset.hatVol, 0.3)
    this.perc!.envelope.decay      = preset.percDecay
    this.perc!.volume.rampTo(preset.percVol, 0.3)
  }

  private rebuildPart(hits: DrumHit[]): void {
    // Loop mode owns this row: the WAV loop is the drums. NEVER build the live
    // part here or it doubles with the loop. Soloing (enable/disable churn) and
    // section changes trigger rebuilds, and DrumGenerator otherwise had no
    // loop-mode awareness — that was the "more than one drum" bug. Match the
    // bass/chord generators, which stop their live part in loop mode.
    if (this._loopMode) {
      this.stopPart()
      return
    }
    this.applyKitPreset()
    
    const thinned = hits.filter(h => keepAtDensity(h, this.sectionDensity))

    // THE PATTERN'S OWN LENGTH, computed BEFORE quantizing — because quantizeGridTime
    // WRAPS times modulo its loopBars argument, which defaults to 4.
    //
    // Calling it without that argument folded every 8-bar pattern onto bars 0-3 while
    // loopEnd was still set to 8 bars from the unwrapped hits. The Part then played
    // four bars of drums and four bars of SILENCE, forever. Measured live: loopEnd
    // 13.33s (8 bars at 144) with hitsPerBar [22,26,22,26] — ninety-six events, none
    // of them past bar 3. The user heard it as "drums that start and stop", and no
    // beat can be built on that.
    //
    // It hid well: the Part reports started, 96 events, gain 0.88, activity 0.88,
    // state FLOW. Every diagnostic reads healthy while the loop faithfully replays
    // its empty half. It also destroyed the section turnaround, which
    // buildFreeplaySectionDrumHits writes on the LAST bar — folded on top of bar 3.
    //
    // ChordGenerator and MelodyGenerator already pass their loop length here; only
    // the rhythm section did not.
    const patternBars = Math.max(
      1,
      ...hits.map(h => Number(h.time.split(':')[0]) + 1).filter(Number.isFinite),
    )

    const quantizedHits = thinned.map(h => ({
      ...h,
      time: quantizeGridTime(h.time, patternBars),
    }))
    this.currentHits = [...quantizedHits]   // snapshot for lockPattern(): the beat as written, before Density
    const played = setHatAmount(quantizedHits, this.hatAmount, swingForSubGenre(this.currentSubGenre))
    this.broadcastToBeatMaker(played)

    // Groove template — stable per-slot offsets, NOT per-event randomness.
    if (this.grooveHatShiftPct.length === 0) this.buildGrooveTemplate()

    let finalHits = played
    if (this.isSoloMode) {
      const soloSnareGhosts: DrumHit[] = []
      for (const h of quantizedHits) {
        if (h.instrument === DrumInstrument.Snare) {
          const parts = h.time.split(':')
          const bar = parts[0]
          const beat = parseInt(parts[1] ?? '0', 10)
          if (beat >= 1) {
            soloSnareGhosts.push({ instrument: DrumInstrument.Snare, time: `${bar}:${beat - 1}:2.00`, velocity: 0.28 })
          }
          if (beat <= 2) {
            soloSnareGhosts.push({ instrument: DrumInstrument.Snare, time: `${bar}:${beat}:2.00`, velocity: 0.22 })
          }
        }
      }
      finalHits = [...played, ...soloSnareGhosts]
    }

    const groovePocket = this.getGroovePocket()
    const events = finalHits.map(h => {
      // Preserve authored microShift from RAP_STYLES pocketMs ± jitterMs when present
      if (h.microShift !== undefined) {
        return {
          time:       h.time,
          instrument: h.instrument,
          velocity:   h.velocity,
          open:       h.open,
          microShift: h.microShift,
        }
      }

      const parts = h.time.split(':')
      const beat = parseInt(parts[1] ?? '0', 10)
      const sub = parseFloat(parts[2] ?? '0')

      let microShift = 0

      // 1. Lazy Snare: backbeats (2 and 4) land late by the template's lag
      if (h.instrument === DrumInstrument.Snare && (beat === 1 || beat === 3) && sub === 0) {
        microShift = applyGroovePocket(0, Math.floor(beat * 4 + sub), groovePocket)
      }

      // 2. Hat shuffle: off-beat 16ths pushed late by the template's per-slot
      //    percentage of a 16th — the same slot always lands the same amount late.
      if (h.instrument === DrumInstrument.Hat) {
        const sixteenthPos = Math.floor(beat * 4 + sub) % 16
        microShift = applyGroovePocket(0, sixteenthPos, groovePocket)
      }

      return {
        time:       h.time,
        instrument: h.instrument,
        velocity: h.velocity,
        open: h.open,
        microShift,
      }
    })

    const startAt = getLivePartStart(this.hasStartedPlayback)

    const transport = Tone.getTransport()
    const oldPart = this.part
    if (oldPart) {
      if (transport.state === 'started' && this.hasStartedPlayback && startAt !== 0) {
        this.handOverPart(oldPart, startAt)
      } else {
        try { oldPart.stop() } catch { }
        oldPart.dispose()
      }
      this.lastTriggerByVoice.clear()
    }
    this.part = null

    const cast = this.nextCast
    this.part = this.createLivePart((time, event) => {
      this.useCast(cast)
      const vel = this.applyDynamics(event.instrument, event.velocity, time)
      // Pattern velocity picks the voice (open vs closed hat); dynamics-adjusted
      // velocity sets loudness — so a kick-duck can't flip an open hat closed.
      this.triggerDrum(event.instrument, time + (event.microShift ?? 0), vel, event.velocity, event.open)
    }, events)

    // Loop over the pattern's OWN length. The orchestrator now builds a whole
    // section — the locked 4-bar core tiled across 8/12/16 bars with a turnaround
    // on the last one (buildFreeplaySectionDrumHits) — and a fixed '4m' loop point
    // would replay the first cycle forever, so the turnaround would never sound.
    // Measured from the RAW hits, not the density-thinned set, so a sparse
    // section whose last bar is all perc can't silently shorten the loop.
    // (Computed once above, before quantizing — the quantizer needs it too, and the
    // two MUST agree or the loop window and the events describe different lengths.)
    this.part.loop    = true
    this.part.loopEnd = `${patternBars}m`
    this.part.start(startAt, livePartStartOffset(startAt, patternBars))
    this.hasStartedPlayback = true
    // Drums were the ONE role with no lifecycle instrumentation, so every drum
    // dropout left no trace: __partLog() showed only chord churn while the kit
    // sat at -600 dB with the Part reporting state:'started'. Captured live
    // 2026-08-09 — ~4s of digital silence around bar 25, nothing in the log to
    // explain it. Log the same shape chord already logs.
    logPart('drum', 'start', {
      events: events.length,
      rawHits: hits.length,
      bars: patternBars,
      startAt: String(startAt),
      offset: String(livePartStartOffset(startAt, patternBars)),
    })
  }

  private lastBroadcastSig: string = ''
  private lastBroadcastTime: number = 0
  private static readonly MIN_BROADCAST_INTERVAL_MS = 500

  private broadcastToBeatMaker(hits: DrumHit[]): void {
    const sig = hits.map(h => `${h.instrument}@${h.time}:${h.velocity.toFixed(2)}`).join('|')
    const now = performance.now()
    if (sig === this.lastBroadcastSig) return
    if (now - this.lastBroadcastTime < DrumGenerator.MIN_BROADCAST_INTERVAL_MS) return
    this.lastBroadcastSig  = sig
    this.lastBroadcastTime = now

    const STEPS = 64 
    const instToId: Record<string, string> = {
      [DrumInstrument.Kick]:  'kick',
      [DrumInstrument.Snare]: 'snare',
      [DrumInstrument.Hat]:   'hihat',
      [DrumInstrument.Perc]:  'perc',
    }

    const trackMap: Record<string, { active: boolean; velocity: number }[]> = {
      kick:  Array.from({ length: STEPS }, () => ({ active: false, velocity: 100 })),
      snare: Array.from({ length: STEPS }, () => ({ active: false, velocity: 100 })),
      hihat: Array.from({ length: STEPS }, () => ({ active: false, velocity: 100 })),
      perc:  Array.from({ length: STEPS }, () => ({ active: false, velocity: 100 })),
    }

    for (const h of hits) {
      const id = instToId[h.instrument]
      if (!id || !trackMap[id]) continue
      const parts = h.time.split(':')
      const bar  = parseInt(parts[0] ?? '0', 10)
      const beat = parseInt(parts[1] ?? '0', 10)
      const sub  = Math.floor(parseFloat(parts[2] ?? '0'))
      const step = bar * 16 + beat * 4 + sub
      if (step >= 0 && step < STEPS) {
        trackMap[id][step] = { active: true, velocity: Math.round(h.velocity * 127) }
      }
    }

    if (typeof window === 'undefined') return
    window.dispatchEvent(new CustomEvent('ai:loadBeatPattern', {
      detail: {
        tracks: Object.entries(trackMap).map(([id, pattern]) => ({
          id,
          name: id.charAt(0).toUpperCase() + id.slice(1),
          pattern,
        })),
        bpm: Tone.getTransport().bpm.value,
        source: 'organism',
        silent: true,
      },
    }))
  }

  private applyDynamics(instrument: DrumInstrument, baseVelocity: number, time: number): number {
    let vel = baseVelocity

    // Step 3: apply GENRE_VELOCITY_PROFILES to kick and snare only — hats & perc keep their accent-map dynamics!
    if (instrument === DrumInstrument.Kick || instrument === DrumInstrument.Snare) {
      const profile = GENRE_VELOCITY_PROFILES[this.currentSubGenre.toLowerCase()] || GENRE_VELOCITY_PROFILES['default']
      vel = profile(vel)
    }

    if (instrument === DrumInstrument.Kick) {
      vel *= (1 + this.currentBounce * 0.5) * this.kickVelocityMult
    }

    if (instrument === DrumInstrument.Hat) {
      const msSinceKick = (time - this.lastKickTime) * 1000
      const kickDuck = (msSinceKick >= 0 && msSinceKick < 80) ? Math.max(0.35, msSinceKick / 80) : 1.0
      vel *= kickDuck * this.hatDensityMult
    }

    if (this.isSoloMode) {
      // Accent solo hits and add subtle natural humanized random variance
      if (instrument === DrumInstrument.Snare || instrument === DrumInstrument.Kick) {
        vel = vel * 1.15
      }
      vel += (Math.random() - 0.5) * 0.08
    }

    return Math.min(1, Math.max(0, vel))
  }

  /**
   * Never in the past, never twice at once. "Past" is measured from what is
   * sounding now: Tone.now() is lookAhead (0.8 s) in the future, later than every
   * note Tone hands us, so clamping to it pushed each hit to the end of its
   * 0.4 s batch and piled them up there (2026-12-23).
   */
  private clampTime(voice: string, t: number): number {
    const last = this.lastTriggerByVoice.get(voice) ?? 0
    const safeBase = Math.max(t, Tone.immediate() + 0.002)
    const safe = safeBase > last + 0.001 ? safeBase : last + 0.001
    this.lastTriggerByVoice.set(voice, safe)
    return safe
  }

  private triggerNoise(
    voice: string,
    synth: Tone.NoiseSynth,
    duration: Tone.Unit.Time,
    time: number,
    velocity: number,
  ): void {
    const t = this.clampTime(voice, time)
    try {
      synth.triggerAttackRelease(duration, t, velocity)
    } catch (err) {
      if (err instanceof Error && err.message.includes('Start time must be strictly greater')) return
      throw err
    }
  }

  private triggerDrum(instrument: DrumInstrument, time: number, velocity: number, voiceVelocity: number, open = voiceVelocity > 0.55): void {
    const t = Math.max(0, time)
    const drumKind = instrument === DrumInstrument.Kick ? 'kick'
      : instrument === DrumInstrument.Snare ? 'snare'
      : instrument === DrumInstrument.Hat ? 'hat'
      : 'perc'
    const drumDur = drumKind === 'kick' ? 0.09 : drumKind === 'snare' ? 0.07 : drumKind === 'hat' ? 0.035 : 0.06
    emitNote({ role: 'drum', time: t, dur: drumDur, midi: null, vel: velocity, drum: drumKind, open: drumKind === 'hat' && open, voice: this.currentVoiceId(), sound: this.sampledKit?.soundOf(instrument, voiceVelocity, open) })

    const sampledVoice = instrument === DrumInstrument.Hat && open ? 'sampleHatOpen' : `sample${instrument}`
    const sampledTime = this.clampTime(sampledVoice, t)
    if (this.sampledKit!.trigger(instrument, sampledTime, velocity, voiceVelocity, open)) {
      if (instrument === DrumInstrument.Kick) {
        this.lastKickTime = sampledTime
        if (this.onKickTrigger) this.onKickTrigger(sampledTime)
      }
      return
    }

    switch (instrument) {
      case DrumInstrument.Kick: {
        const tSub = this.clampTime('kickSub', t)
        this.kickGate?.open(tSub + SYNTH_TAIL_SEC)
        this.kickSub!.triggerAttackRelease(this.currentKickNote, '8n', tSub, velocity)
        this.triggerNoise('kickClick', this.kickClick!, '32n', t, velocity * 0.6)
        this.lastKickTime = tSub
        if (this.onKickTrigger) this.onKickTrigger(tSub)
        break
      }
      case DrumInstrument.Snare: {
        const tTone = this.clampTime('snareTone', t)
        this.snareGate?.open(tTone + SYNTH_TAIL_SEC)
        this.triggerNoise('snareBody', this.snareBody!, '8n', t, velocity)
        this.snareTone!.triggerAttackRelease('E3', '16n', tTone, velocity * 0.7)
        break
      }
      case DrumInstrument.Hat:
        this.hatGate?.open(t + SYNTH_TAIL_SEC)
        if (open) {
          const tOpen = this.clampTime('hatOpen', t)
          this.hatOpen!.triggerAttackRelease('32n', tOpen, velocity * 0.85)
        } else {
          const tHat = this.clampTime('hat', t)
          this.hat!.triggerAttackRelease('32n', tHat, velocity)
        }
        break
      case DrumInstrument.Perc: {
        this.percGate?.open(t + SYNTH_TAIL_SEC)
        this.triggerNoise('perc', this.perc!, '16n', t, velocity)
        break
      }
    }
  }

  // Matches GeneratorBase's `abstract stopPart(): void` — must not be private,
  // since GeneratorOrchestrator calls it directly on generator instances.
  stopPart(): void {
    this.silenceRetiringParts()
    if (this.part) {
      logPart('drum', 'stopPart', { state: String(this.part.state), enabled: this.enabled })
      this.part = retirePart(this.part)
    }
    this.lastTriggerByVoice.clear()
  }

  setKickTriggerCallback(cb: ((time: number) => void) | null): void {
    this.onKickTrigger = cb
  }

  /** Jump to a section level exactly at `time`. The usual 0.35 s ramp starts
   *  whenever the next frame comes, which softened the first kick of a section. */
  applyArrangementMultiplierAt(multiplier: number, time: number): void {
    this.applyArrangementMultiplier(multiplier)
    this.setOutputLevel(this.activityLevel, 0.02, time)
  }

  private setOutputLevel(level: number, rampSec = 0.35, time?: number): void {
    const shaped = level * this.arrangementMultiplier
    const linear = shaped <= 0.0001 ? 0 : shaped
    if (Math.abs(linear - this.lastOutputGain) < 0.008) return
    this.lastOutputGain = linear
    // rampTo carries on from a ramp in progress; cancelling first would discard it.
    this.output.gain.rampTo(linear, rampSec, time)
  }

  dispose(): void {
    this.stopPart()
    for (const gate of [this.kickGate, this.snareGate, this.hatGate, this.percGate]) gate?.dispose()
    this.kickSub?.dispose()
    this.kickClick?.dispose()
    this.kickBus?.dispose()
    this.snareBody?.dispose()
    this.snareTone?.dispose()
    this.snareBus?.dispose()
    this.hat?.dispose()
    this.hatOpen?.dispose()
    this.hatFilter?.dispose()
    this.perc?.dispose()
    this.percFilter?.dispose()
    this.sampledKit?.dispose()
    this.sampleBus?.dispose()
    this.compressor?.dispose()
    this.output.dispose()

    this.kickSub = null
    this.kickClick = null
    this.kickBus = null
    this.snareBody = null
    this.snareTone = null
    this.snareBus = null
    this.hat = null
    this.hatOpen = null
    this.hatFilter = null
    this.perc = null
    this.percFilter = null
    this.sampledKit = null
    this.sampleBus = null
    this.compressor = null
  }
}
