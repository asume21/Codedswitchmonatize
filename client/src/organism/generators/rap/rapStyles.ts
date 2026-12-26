// client/src/organism/generators/rap/rapStyles.ts
// One source of truth for how each rap style is built. Every improviser
// (drums, bass, chords, melody) reads its idiom from here instead of keeping
// its own per-genre table.
//
// Slots are 16ths in one bar (0..15). 4 = beat 2, 8 = beat 3, 12 = beat 4.
// Tempos are written BPM. Half-time styles (trap, drill, detroit) are written
// at 130-160 with the backbeat on slot 8.
//
// Values are starting points. Calibrate by ear against reference tracks
// (see design_handoff_rap_beats/README.md, step 10).

import type { InstrumentPerformerId } from '../../performers/types'

export type HatEngine =
  | 'eighths'        // straight or swung 8ths, accent on the beat
  | 'eighthsSwung16' // 8ths plus 1-2 swung 16th pickups (boom bap)
  | 'sixteenths'     // steady 16ths, accent cycle (aftermath, g-funk)
  | 'trapRolls'      // 16ths + planned rolls (1/32, 1/16-triplet, 1/64 burst)
  | 'drillSkip'      // 8th-triplet "skippy" grouping
  | 'sparse'         // quarters / 8ths, low velocity (detroit, lo-fi intros)

export type BassMode =
  | 'kickShort'      // one note per kick, released at ~70% of gap (boom bap, aftermath, lo-fi)
  | 'kick808'        // one 808 note per kick, legato to next kick, glide on pitch change
  | 'drillSlide'     // 808 notes slide ±2..7 semitones inside the note
  | 'gfunkMelodic'   // kick notes + 1-2 pickup / octave pops in kick gaps
  | 'kickStutter'    // short 808 hits locked to a busy syncopated kick (detroit/flint)

export interface RapStyle {
  id: string
  label: string
  references: string[]
  bpm: [number, number]
  /** 0 = straight, 0.33 = full triplet (same convention as swungTime). */
  swing: number
  kicksA: number[]
  kicksB: number[]
  snares: number[]
  /** Low-velocity snares allowed in this style (boom bap / lo-fi only). */
  ghostSnares: number[]
  clapLayer: boolean
  hats: HatEngine
  /** Per-16th velocity multipliers for hats, cycles every 4 slots. */
  hatAccent: [number, number, number, number]
  openHatSlots: number[]
  /** Per-instrument timing offset in ms (positive = late / laid back). */
  pocketMs: { kick: number; snare: number; hat: number; bass: number; keys: number }
  /** Random timing spread ± ms per hit (humanise). 0 = quantised. */
  jitterMs: number
  bass: BassMode
  /** Glide time for 808 portamento, ms. 0 = no glide. */
  glideMs: number
  /** Scale intervals for melody + chords, semitones from key root. */
  scale: number[]
  /** Chord loops as scale degrees (0-based). One chord per `barsPerChord`.
   *  Never a diminished one: a loop that parks on it for bars never settles. */
  progressions: number[][]
  barsPerChord: 1 | 2
  /** Extensions added to triads: 7 = seventh, 9 = ninth. */
  extensions: Array<7 | 9>
  compWeights: Partial<Record<'stabs' | 'sustain' | 'roll' | 'phrase-end' | 'alternate' | 'call-response', number>>
  melody: {
    riffBars: 1 | 2
    notesPerBar: [number, number]
    octave: number
    /** Where riff notes may land. 'gaps' = not on kick slots. */
    placement: 'gaps' | 'eighths' | 'offbeats'
    voice: string
    /** Longest a lead note may ring, in 16ths. Past it is a rest: the rapper's room. */
    maxHold?: number
  }
  /** Who plays it, best first. Used when the performer picks the style by name
   *  (see setPerformerStyle); presets keep their own mode pools. */
  band: Record<'lead' | 'bass' | 'chord', InstrumentPerformerId[]>
  confidence: 'high' | 'medium' | 'low'
}

export const MINOR = [0, 2, 3, 5, 7, 8, 10]
export const HARM_MINOR = [0, 2, 3, 5, 7, 8, 11]
export const DORIAN = [0, 2, 3, 5, 7, 9, 10]
export const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10]

export const RAP_STYLES: Record<string, RapStyle> = {
  'boom-bap': {
    id: 'boom-bap', label: 'Boom bap / East Coast',
    references: ['Nas', 'Mobb Deep', 'Gang Starr', 'early Jay-Z'],
    bpm: [86, 96], swing: 0.28,
    kicksA: [0, 7, 10], kicksB: [0, 3, 10, 14], snares: [4, 12], ghostSnares: [7, 15],
    clapLayer: false, hats: 'eighthsSwung16', hatAccent: [1, 0.45, 0.75, 0.45], openHatSlots: [14],
    pocketMs: { kick: 0, snare: 14, hat: 6, bass: 0, keys: 10 }, jitterMs: 6,
    bass: 'kickShort', glideMs: 0,
    scale: MINOR, progressions: [[0, 5], [0, 3], [0, 6, 5, 4]], barsPerChord: 2, extensions: [7, 9],
    compWeights: { sustain: 0.5, stabs: 0.3, 'phrase-end': 0.2 },
    melody: { riffBars: 1, notesPerBar: [3, 5], octave: 5, placement: 'gaps', voice: 'jazz sample / rhodes' },
    band: { lead: ['rhodes', 'sax', 'piano'], bass: ['bass-upright', 'bass-electric'], chord: ['rhodes', 'piano'] },
    confidence: 'high',
  },
  'aftermath': {
    id: 'aftermath', label: 'Aftermath (Dre-era)',
    references: ['Dr. Dre', 'Eminem', '50 Cent', 'Tupac (late)'],
    bpm: [88, 100], swing: 0.06,
    kicksA: [0, 10], kicksB: [0, 6, 10], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'sixteenths', hatAccent: [1, 0.35, 0.6, 0.35], openHatSlots: [],
    pocketMs: { kick: 0, snare: 4, hat: 0, bass: 0, keys: 0 }, jitterMs: 2,
    bass: 'kickShort', glideMs: 0,
    scale: HARM_MINOR, progressions: [[0, 5], [0, 0, 5, 4]], barsPerChord: 2, extensions: [],
    compWeights: { stabs: 0.6, sustain: 0.4 },
    melody: { riffBars: 1, notesPerBar: [4, 8], octave: 4, placement: 'eighths', voice: 'staccato piano / strings' },
    band: { lead: ['piano', 'cello', 'violin'], bass: ['bass-electric', 'bass-synth'], chord: ['piano', 'strings'] },
    confidence: 'high',
  },
  'west-coast': {
    id: 'west-coast', label: 'West Coast / G-funk',
    references: ['Tupac', 'Dr. Dre (The Chronic)', 'Snoop Dogg', 'Warren G'],
    bpm: [88, 98], swing: 0.2,
    kicksA: [0, 7, 10], kicksB: [0, 3, 8, 10], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'sixteenths', hatAccent: [1, 0.4, 0.7, 0.4], openHatSlots: [6, 14],
    pocketMs: { kick: 0, snare: 8, hat: 4, bass: 0, keys: 6 }, jitterMs: 4,
    bass: 'gfunkMelodic', glideMs: 40,
    scale: DORIAN, progressions: [[0, 3], [0, 6, 3]], barsPerChord: 2, extensions: [7, 9],
    compWeights: { sustain: 0.6, 'call-response': 0.4 },
    melody: { riffBars: 2, notesPerBar: [1, 3], octave: 6, placement: 'offbeats', voice: 'portamento sine lead ("whistle")' },
    band: { lead: ['flute', 'guitar-clean', 'rhodes'], bass: ['bass-synth', 'bass-electric'], chord: ['rhodes', 'organ'] },
    confidence: 'high',
  },
  'trap': {
    id: 'trap', label: 'Trap',
    references: ['Metro Boomin', 'Southside', 'Zaytoven'],
    bpm: [130, 150], swing: 0.03,
    kicksA: [0, 11], kicksB: [0, 3, 6, 11], snares: [8], ghostSnares: [],
    clapLayer: true, hats: 'trapRolls', hatAccent: [1, 0.55, 0.8, 0.55], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'kick808', glideMs: 70,
    scale: MINOR, progressions: [[0], [0, 5], [0, 6]], barsPerChord: 2, extensions: [],
    compWeights: { sustain: 0.7, 'phrase-end': 0.3 },
    melody: { riffBars: 2, notesPerBar: [3, 6], octave: 5, placement: 'gaps', voice: 'bells / pluck / flute', maxHold: 8 },
    band: { lead: ['violin', 'harp', 'flute'], bass: ['bass-synth'], chord: ['strings', 'piano', 'rhodes'] },
    confidence: 'high',
  },
  'dirty-south': {
    id: 'dirty-south', label: 'Dirty South / Crunk',
    references: ['Ludacris', 'Lil Jon', 'T.I. (early)'],
    bpm: [72, 82], swing: 0.12,
    kicksA: [0, 3, 6, 10], kicksB: [0, 6, 10, 14], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'eighths', hatAccent: [1, 0.5, 0.8, 0.5], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 2,
    bass: 'kick808', glideMs: 0,
    scale: PHRYGIAN, progressions: [[0, 1], [0]], barsPerChord: 2, extensions: [],
    compWeights: { stabs: 0.7, 'call-response': 0.3 },
    melody: { riffBars: 1, notesPerBar: [2, 4], octave: 4, placement: 'eighths', voice: 'synth brass stabs' },
    band: { lead: ['organ', 'guitar-clean', 'piano'], bass: ['bass-synth'], chord: ['organ', 'strings'] },
    confidence: 'medium',
  },
  'drill': {
    id: 'drill', label: 'Drill (UK / NY)',
    references: ['808Melo', 'Axl Beats', 'M1OnTheBeat'],
    bpm: [140, 146], swing: 0.0,
    kicksA: [0, 10], kicksB: [0, 3, 10], snares: [8], ghostSnares: [],
    clapLayer: false, hats: 'drillSkip', hatAccent: [1, 0.6, 0.85, 0.6], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'drillSlide', glideMs: 110,
    scale: HARM_MINOR, progressions: [[0, 5], [0, 3, 0, 5]], barsPerChord: 1, extensions: [],
    compWeights: { sustain: 0.6, stabs: 0.4 },
    melody: { riffBars: 2, notesPerBar: [3, 5], octave: 5, placement: 'gaps', voice: 'dark piano / choir / strings' },
    band: { lead: ['piano', 'cello', 'violin'], bass: ['bass-synth'], chord: ['choir', 'strings'] },
    confidence: 'medium',
  },
  'detroit': {
    id: 'detroit', label: 'Detroit',
    references: ['42 Dugg', 'Veeze', 'Tee Grizzley', 'Babyface Ray'],
    bpm: [100, 150], swing: 0.04,
    kicksA: [0, 3, 6, 9, 14], kicksB: [0, 3, 7, 10, 13], snares: [8], ghostSnares: [],
    clapLayer: true, hats: 'sparse', hatAccent: [1, 0.4, 0.6, 0.4], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'kickStutter', glideMs: 0,
    scale: MINOR, progressions: [[5, 6, 0, 0], [0], [0, 5]], barsPerChord: 1, extensions: [],
    compWeights: { sustain: 0.5, stabs: 0.5 },
    melody: { riffBars: 2, notesPerBar: [4, 8], octave: 4, placement: 'eighths', voice: 'distorted guitar riff / eerie piano loop' },
    band: { lead: ['guitar-clean', 'piano'], bass: ['bass-synth'], chord: ['piano', 'strings'] },
    confidence: 'medium',
  },
  'lo-fi': {
    id: 'lo-fi', label: 'Lo-fi rap',
    references: ['Nujabes', 'J Dilla (Donuts era)', 'Madlib'],
    bpm: [72, 88], swing: 0.3,
    kicksA: [0, 7, 10], kicksB: [0, 10, 11], snares: [4, 12], ghostSnares: [15],
    clapLayer: false, hats: 'eighths', hatAccent: [0.7, 0.35, 0.55, 0.35], openHatSlots: [],
    pocketMs: { kick: 4, snare: 20, hat: 10, bass: 8, keys: 18 }, jitterMs: 10,
    bass: 'kickShort', glideMs: 0,
    scale: DORIAN, progressions: [[0, 3], [1, 4, 0, 6]], barsPerChord: 2, extensions: [7, 9],
    compWeights: { sustain: 0.7, roll: 0.3 },
    melody: { riffBars: 2, notesPerBar: [2, 4], octave: 5, placement: 'gaps', voice: 'detuned keys / guitar' },
    band: { lead: ['rhodes', 'guitar-nylon', 'vibraphone'], bass: ['bass-upright', 'bass-electric'], chord: ['rhodes', 'guitar-nylon'] },
    confidence: 'high',
  },
}

export const NEW_SUBGENRES = ['aftermath', 'detroit'] as const

/**
 * Together or clearly apart. A part that lands one 16th beside an off-beat kick
 * is heard as a stumble, so it lands WITH that kick (and the 808) instead. Only
 * kicks that are there in every bar count: the ear has to expect them.
 */
export function pocketSlot(style: RapStyle | null, slot: number): number {
  if (!style) return slot
  const lock = style.kicksA.filter((k) => k % 2 === 1 && style.kicksB.includes(k))
  return lock.find((k) => Math.abs(k - slot) === 1) ?? slot
}

/** The type beat being played (see typeBeats.ts): its family's rules, changed. */
let activeStyle: RapStyle | null = null

/** Returns true if the rules changed, so the caller can drop remembered ideas. */
export function setActiveRapStyle(style: RapStyle | null): boolean {
  if (style === activeStyle) return false
  activeStyle = style
  return true
}

/** THE way to read a rap style: every part must go through here, or it plays
 *  the plain family while the rest of the band plays the type beat. */
export function getRapStyle(subGenre: string): RapStyle | null {
  if (activeStyle?.id === subGenre) return activeStyle
  return RAP_STYLES[subGenre] ?? null
}
