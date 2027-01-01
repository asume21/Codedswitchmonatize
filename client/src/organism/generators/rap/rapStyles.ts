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
import { hashString, mulberry32 } from '../freeplay/utils'
import { bookOf, type DrumFeel, type KickPair } from './beatBooks'
import { growChords, growFeels, growKicks } from './beatGrowth'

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

export interface RapStyle extends Pick<DrumFeel, 'hatBars' | 'snaresB' | 'rollStarts' | 'bassBars' | 'percBar'> {
  id: string
  /** The type beat whose book it plays from (beatBooks.ts). */
  beat: string
  /** The set these rules came in with. Beats from before it play the old general rules. */
  since?: BeatSet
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
  /** How well the rules are backed up; nothing reads it. low = written from general
   *  knowledge, medium = the core matches published patterns, high = also checked
   *  against real records and by ear. */
  confidence: 'high' | 'medium' | 'low'
}

export const MINOR = [0, 2, 3, 5, 7, 8, 10]
export const HARM_MINOR = [0, 2, 3, 5, 7, 8, 11]
export const DORIAN = [0, 2, 3, 5, 7, 9, 10]
export const PHRYGIAN = [0, 1, 3, 5, 7, 8, 10]

export const RAP_STYLES: Record<string, RapStyle> = {
  'boom-bap': {
    id: 'boom-bap', beat: 'nas', label: 'Boom bap / East Coast',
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
    id: 'aftermath', beat: 'dr-dre', label: 'Aftermath (Dre-era)',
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
    id: 'west-coast', beat: 'snoop-dogg', label: 'West Coast / G-funk',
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
    id: 'trap', beat: 'metro-boomin', label: 'Trap',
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
    id: 'dirty-south', beat: 'lil-jon', label: 'Dirty South / Crunk',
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
    id: 'drill', beat: 'pop-smoke', label: 'Drill (UK / NY)',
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
    id: 'detroit', beat: '42-dugg', label: 'Detroit',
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
    id: 'lo-fi', beat: 'j-dilla', label: 'Lo-fi rap',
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
  'phonk': {
    id: 'phonk', beat: 'three-6-mafia', since: 3, label: 'Memphis',
    references: ['Three 6 Mafia', 'Project Pat', '8Ball & MJG'],
    bpm: [132, 146], swing: 0.08,
    kicksA: [0, 3, 6, 11], kicksB: [0, 3, 6, 10, 14], snares: [8], ghostSnares: [],
    clapLayer: false, hats: 'sixteenths', hatAccent: [1, 0.5, 0.75, 0.5], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'kick808', glideMs: 0,
    scale: PHRYGIAN, progressions: [[0, 1, 0, 0], [0, 6]], barsPerChord: 2, extensions: [],
    compWeights: { sustain: 0.6, stabs: 0.4 },
    melody: { riffBars: 1, notesPerBar: [4, 6], octave: 4, placement: 'eighths', voice: 'horror piano / cold bells' },
    band: { lead: ['piano', 'vibraphone', 'organ'], bass: ['bass-synth'], chord: ['choir', 'strings'] },
    confidence: 'low',
  },
  'bounce': {
    id: 'bounce', beat: 'juvenile', since: 3, label: 'New Orleans bounce',
    references: ['Juvenile', 'Mannie Fresh', 'B.G.'],
    bpm: [92, 102], swing: 0.12,
    kicksA: [0, 3, 6, 10], kicksB: [0, 3, 6, 10, 14], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'sixteenths', hatAccent: [1, 0.45, 0.7, 0.45], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 2,
    bass: 'kick808', glideMs: 0,
    scale: HARM_MINOR, progressions: [[0, 3], [0, 5, 4, 4]], barsPerChord: 2, extensions: [],
    compWeights: { stabs: 0.6, 'call-response': 0.4 },
    melody: { riffBars: 1, notesPerBar: [5, 7], octave: 5, placement: 'eighths', voice: 'plucked strings' },
    band: { lead: ['violin', 'harp', 'cello'], bass: ['bass-synth'], chord: ['strings', 'piano'] },
    confidence: 'low',
  },
  'afrobeat': {
    id: 'afrobeat', beat: 'burna-boy', since: 3, label: 'Afrobeats',
    references: ['Burna Boy', 'Wizkid', 'Rema'],
    bpm: [98, 112], swing: 0.1,
    kicksA: [0, 6], kicksB: [0, 6, 10], snares: [4, 12], ghostSnares: [],
    clapLayer: false, hats: 'sixteenths', hatAccent: [1, 0.4, 0.7, 0.4], openHatSlots: [],
    pocketMs: { kick: 0, snare: 6, hat: 3, bass: 4, keys: 6 }, jitterMs: 4,
    bass: 'kickShort', glideMs: 0,
    scale: MINOR, progressions: [[5, 6, 0, 0], [0, 6, 5, 6]], barsPerChord: 2, extensions: [7, 9],
    compWeights: { stabs: 0.5, 'call-response': 0.3, sustain: 0.2 },
    melody: { riffBars: 2, notesPerBar: [2, 5], octave: 5, placement: 'gaps', voice: 'clean guitar / marimba' },
    band: { lead: ['guitar-clean', 'marimba', 'sax'], bass: ['bass-electric'], chord: ['rhodes', 'guitar-nylon'] },
    // Tempo, light backbeat, uneven kick and shaker accents as in published guides; no one record checked.
    confidence: 'medium',
  },
  'jersey-club': {
    id: 'jersey-club', beat: 'lil-uzi-vert', since: 3, label: 'Jersey club rap',
    references: ['Lil Uzi Vert', 'Bandmanrill'],
    bpm: [134, 146], swing: 0,
    kicksA: [0, 4, 8, 11, 14], kicksB: [0, 4, 8, 11, 14], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'eighths', hatAccent: [0.7, 0.4, 1, 0.4], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'kick808', glideMs: 50,
    scale: MINOR, progressions: [[5, 6, 0, 2], [0, 2, 5, 6]], barsPerChord: 2, extensions: [],
    compWeights: { stabs: 0.5, sustain: 0.5 },
    melody: { riffBars: 2, notesPerBar: [4, 6], octave: 5, placement: 'eighths', voice: 'bright pluck' },
    band: { lead: ['harp', 'vibraphone', 'flute'], bass: ['bass-synth'], chord: ['piano', 'strings'] },
    // Five kicks on 0, 4, 8, 11, 14 as published by native-instruments.com.
    confidence: 'medium',
  },
  'reggaeton': {
    id: 'reggaeton', beat: 'bad-bunny', since: 3, label: 'Reggaeton',
    references: ['Bad Bunny', 'Tainy'],
    bpm: [88, 100], swing: 0.02,
    kicksA: [0, 4, 8, 12], kicksB: [0, 4, 8, 12], snares: [3, 6, 11, 14], ghostSnares: [],
    clapLayer: false, hats: 'eighths', hatAccent: [1, 0.45, 0.75, 0.45], openHatSlots: [],
    pocketMs: { kick: 0, snare: 0, hat: 0, bass: 0, keys: 0 }, jitterMs: 0,
    bass: 'kick808', glideMs: 0,
    scale: MINOR, progressions: [[0, 5, 2, 6], [0, 6, 5, 4]], barsPerChord: 2, extensions: [],
    compWeights: { sustain: 0.5, stabs: 0.5 },
    melody: { riffBars: 2, notesPerBar: [3, 5], octave: 5, placement: 'eighths', voice: 'nylon guitar / airy pluck' },
    band: { lead: ['guitar-nylon', 'flute', 'harp'], bass: ['bass-synth'], chord: ['rhodes', 'strings'] },
    // Kick on the four and snares 3, 6, 11, 14 as published by musicradar.com and audio.com.
    confidence: 'medium',
  },
  'chill': {
    id: 'chill', beat: 'drake', since: 3, label: 'Toronto',
    references: ['Drake', '40', 'PARTYNEXTDOOR'],
    bpm: [74, 88], swing: 0.08,
    kicksA: [0, 10], kicksB: [0, 6, 10], snares: [4, 12], ghostSnares: [],
    clapLayer: true, hats: 'eighths', hatAccent: [1, 0.4, 0.7, 0.4], openHatSlots: [],
    pocketMs: { kick: 0, snare: 4, hat: 2, bass: 0, keys: 8 }, jitterMs: 2,
    bass: 'kick808', glideMs: 60,
    scale: MINOR, progressions: [[5, 0], [0, 2, 5, 3]], barsPerChord: 2, extensions: [7, 9],
    compWeights: { sustain: 0.8, roll: 0.2 },
    melody: { riffBars: 2, notesPerBar: [2, 4], octave: 5, placement: 'gaps', voice: 'underwater keys', maxHold: 8 },
    band: { lead: ['rhodes', 'piano'], bass: ['bass-synth'], chord: ['rhodes', 'choir'] },
    confidence: 'low',
  },
}

/** The loud snares of bar 0, 1, 2... */
export const snaresIn = (style: RapStyle, bar: number): number[] => (bar % 2 === 1 && style.snaresB ? style.snaresB : style.snares)

/** Every slot a loud snare can land on: the other parts keep out of its way. */
export const snareSlots = (style: RapStyle): Set<number> => new Set([...style.snares, ...(style.snaresB ?? [])])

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
  const style = activeStyle?.id === subGenre ? activeStyle : RAP_STYLES[subGenre]
  if (!style || set < (style.since ?? 1)) return null
  return take === null ? style : styleForTake(style, take)
}

/** The type beat a sub-genre is being played as, while one is. */
export const activeTypeBeat = (subGenre: string): string | null =>
  (activeStyle?.id === subGenre ? activeStyle.beat : null)

// ── What changes from beat to beat ───────────────────────────────────
//
// A style used to be ONE kick pattern and two or three chord loops, so every
// beat in it was mostly the last one (the user, 2026-12-26: "I have heard most
// of it more than once"). Each beat now picks from these. The style's own
// pattern is always the first choice, so its approved sound is still there.
//
// Set 1 is frozen: beats saved before 2026-12-30 point into it by number, so one
// more entry would change what they play. Set 2 is a book per artist
// (beatBooks.ts). Set 3 adds an artist's own ringing hats, and rules for the six
// styles that had none. Set 4 puts each book's own bars, hats and chord moves
// together in every way that fits (beatGrowth.ts), and gives the lead and the
// bass more shapes. Set 5 gives held and background chords rhythms of their own
// (freeplay/rapComp.ts) and the lead five more shapes and more places to come in.
// Set 6 gives the chords and lead four more ways of playing together (see WAYS).
// Set 7 moves inside the beat: a second riff for the hook (writeSecond in rapTune.ts)
// and chords that change a little every four bars (changeComp in rapComp.ts).
// A new set is a new number here, never an edit.
export type BeatSet = 1 | 2 | 3 | 4 | 5 | 6 | 7
export const BEAT_SET: BeatSet = 7

const MORE_KICKS: Record<string, readonly KickPair[]> = {
  'boom-bap': [[[0, 2, 10], [0, 2, 7, 10]], [[0, 8, 10], [0, 7, 10]], [[0, 10, 11], [0, 3, 10]], [[0, 6, 10], [0, 7, 10, 14]]],
  'aftermath': [[[0, 8, 10], [0, 6, 8]], [[0, 3, 10], [0, 3, 8, 10]], [[0, 6, 10], [0, 10, 14]], [[0, 2, 10], [0, 2, 6, 10]]],
  'west-coast': [[[0, 10], [0, 6, 10, 14]], [[0, 3, 10], [0, 3, 7, 10]], [[0, 6, 8], [0, 6, 10]], [[0, 8, 10], [0, 3, 8, 14]]],
  'trap': [[[0, 6, 10], [0, 6, 11, 14]], [[0, 3, 10], [0, 3, 10, 14]], [[0, 6, 14], [0, 3, 6, 10]], [[0, 10], [0, 6, 10, 14]], [[0, 3, 6], [0, 3, 11, 14]]],
  'dirty-south': [[[0, 6, 10], [0, 3, 6, 10, 14]], [[0, 3, 8, 10], [0, 3, 10]], [[0, 3, 6, 8], [0, 6, 8, 14]], [[0, 7, 10], [0, 3, 7, 10]]],
  'drill': [[[0, 3, 10], [0, 6, 10]], [[0, 6, 11], [0, 3, 11, 14]], [[0, 10], [0, 6, 14]], [[0, 3, 6], [0, 10, 13]]],
  'detroit': [[[0, 2, 6, 10, 14], [0, 3, 6, 10, 13]], [[0, 3, 7, 10, 12], [0, 3, 6, 11, 14]], [[0, 3, 6, 11], [0, 3, 6, 9, 12]], [[0, 4, 6, 10, 14], [0, 3, 6, 10, 14]]],
  'lo-fi': [[[0, 10], [0, 7, 10]], [[0, 3, 10], [0, 10, 14]], [[0, 6, 10], [0, 7, 10]], [[0, 2, 10], [0, 10, 11]]],
}

/** By scale, because the same step is a home chord in one and a clash in another. */
const MORE_CHORDS: ReadonlyArray<readonly [scale: number[], loops: number[][]]> = [
  [MINOR, [[0, 5], [0, 3], [0, 6], [0, 2], [0, 4], [0, 5, 6, 0], [0, 6, 5, 6], [0, 3, 5, 6], [0, 5, 2, 6]]],
  [HARM_MINOR, [[0, 5], [0, 3], [0, 4], [0, 3, 4, 0], [0, 5, 3, 4], [0, 3, 0, 5]]],
  [DORIAN, [[0, 3], [0, 6], [0, 1], [0, 4], [0, 6, 3, 0], [0, 2, 3, 0], [0, 3, 6, 3]]],
  [PHRYGIAN, [[0, 1], [0, 6], [0, 5], [0, 3], [0, 1, 6, 0], [0, 1, 0, 6]]],
]

const uniqueBy = <T>(items: T[]): T[] => [...new Map(items.map((x) => [JSON.stringify(x), x])).values()]

/** From set 4 a book is more than it writes out. Worked out once per style. */
const grownLists = new WeakMap<object, Map<string, unknown>>()
function grown<T>(part: string, style: RapStyle, grow: (written: T[]) => T[], written: T[]): T[] {
  if (set < 4) return written
  const lists = grownLists.get(style.progressions) ?? new Map<string, unknown>()
  grownLists.set(style.progressions, lists)
  const key = `${part}:${style.beat}:${style.kicksA}:${style.kicksB}`
  if (!lists.has(key)) lists.set(key, grow(written))
  return lists.get(key) as T[]
}

/** Every kick pattern this style can play; its own comes first. */
export function kicksFor(style: RapStyle): KickPair[] {
  const more = set === 1 ? MORE_KICKS[style.id] : bookOf(style.beat)?.kicks
  return grown('kicks', style, growKicks, uniqueBy<KickPair>([[style.kicksA, style.kicksB], ...(more ?? [])]))
}

/** Every chord loop this style can play; its own come first. */
export function chordsFor(style: RapStyle): number[][] {
  const more = set === 1
    ? MORE_CHORDS.find(([scale]) => String(scale) === String(style.scale))?.[1]
    : bookOf(style.beat)?.chords
  return grown('chords', style, growChords, uniqueBy([...style.progressions, ...(more ?? [])]))
}

const NO_FEELS: DrumFeel[] = [{}]
/** Every way this style plays its hats and ghost notes. */
export function feelsFor(style: RapStyle): DrumFeel[] {
  return grown('feels', style, growFeels, (set === 1 ? null : bookOf(style.beat)?.feels) ?? NO_FEELS)
}

/** These numbers land seed 404, the trap beat the user approved, on its own kicks, chords and chord rhythm. */
const KICK_PART = 8
const CHORD_PART = 4
const COMP_PART = 18
const FEEL_PART = 32
const pickIndex = (count: number, part: number, seed: number): number =>
  Math.floor(mulberry32(hashString(`take:${part}:${seed}`))() * count)

export const kickIndex = (count: number, seed: number): number => pickIndex(count, KICK_PART, seed)
export const chordIndex = (count: number, seed: number): number => pickIndex(count, CHORD_PART, seed)
export const feelIndex = (count: number, seed: number): number => pickIndex(count, FEEL_PART, seed)
export const kicksForTake = (style: RapStyle, seed: number): KickPair => {
  const all = kicksFor(style)
  return all[kickIndex(all.length, seed)]
}
export const chordsForTake = (style: RapStyle, seed: number): number[] => {
  const all = chordsFor(style)
  return all[chordIndex(all.length, seed)]
}

/** How the chords are hit: each turn moves every section on to another rhythm. 0 = as first written. */
export const COMP_TURNS = 8
export const compTurns = (): number => (set < 4 ? COMP_TURNS : set < 5 ? 24 : 240)
export const compTurnFor = (seed: number): number => pickIndex(compTurns(), COMP_PART, seed)
export const getCompTurn = (): number => (take === null ? 0 : compTurnFor(take))

/** How the lead is phrased over its two bars. Before set 4 every lead was the first;
 *  set 4 has the first seven. */
export const TUNE_SHAPES = [
  'askAnswer', 'oneBar', 'sequence', 'callRest', 'newAnswer', 'longNotes', 'run',
  'pickup', 'across', 'pedal', 'chordTones', 'echo',
] as const
export const tuneShapes = (): readonly TuneShape[] => (set < 5 ? TUNE_SHAPES.slice(0, 7) : TUNE_SHAPES)
export type TuneShape = (typeof TUNE_SHAPES)[number]
const TUNE_PART = 61
export const tuneShapeFor = (seed: number): TuneShape => tuneShapes()[pickIndex(tuneShapes().length, TUNE_PART, seed)]
/** Null = the lead is written the way it was before set 4. */
export const getTuneShape = (): TuneShape | null => (take === null || set < 4 ? null : tuneShapeFor(take))

/**
 * How the chords and the lead share a beat. Up to set 5 every beat was a short tune
 * over struck chords, so new notes still sounded like the same beat. One part is
 * busy at a time; that is what keeps each of these one idea.
 *   riff     a short tune over struck or held chords
 *   loop     the lead turns over on the eighths, the chords hold
 *   broken   the chords are played a note at a time under a slow lead
 *   pulse    the chords repeat on a steady count
 *   lowHigh  the root, then the rest of the chord answering it
 */
export const WAYS = ['riff', 'loop', 'broken', 'pulse', 'lowHigh'] as const
export type Way = (typeof WAYS)[number]
/** How often each comes up, in the order above. */
const WAY_WEIGHTS: Record<string, readonly number[]> = {
  'trap': [3, 4, 3, 1, 1],
  'drill': [3, 3, 3, 1, 2],
  'phonk': [2, 4, 2, 2, 1],
  'dirty-south': [3, 3, 2, 3, 1],
  'aftermath': [2, 2, 1, 4, 2],
  'west-coast': [3, 1, 2, 3, 3],
  'boom-bap': [4, 2, 3, 1, 3],
  'lo-fi': [4, 1, 4, 1, 3],
  'chill': [3, 1, 4, 1, 2],
}
const WAY_PART = 97
export function wayFor(seed: number, style: RapStyle): Way {
  const weights = WAY_WEIGHTS[style.id] ?? [3, 2, 2, 2, 2]
  const bag = WAYS.flatMap((way, i) => Array<Way>(weights[i]).fill(way))
  return bag[pickIndex(bag.length, WAY_PART, seed)]
}
/** Before set 6 every beat was a riff. */
export const getWay = (style: RapStyle): Way => (take === null || set < 6 ? 'riff' : wayFor(take, style))

/** Where the bass leaves the root. 0 = only where it always did. */
export const BASS_MOVES = 6
const BASS_PART = 73
export const getBassMove = (): number => (take === null || set < 4 ? 0 : pickIndex(BASS_MOVES, BASS_PART, take))

/** The beat being played, as its seed. Null = the plain style, as written above. */
let take: number | null = null
/** Which set of patterns its seed points into. */
let set: BeatSet = BEAT_SET
let made: { style: RapStyle; take: number; set: BeatSet; result: RapStyle } | null = null

export const getStyleTake = (): number | null => take
export const getBeatSet = (): BeatSet => set
/** A new beat plays from the newest set; only a saved one asks for an older one. */
export function setStyleTake(seed: number | null, from: BeatSet = BEAT_SET): void {
  take = seed
  set = from
}

function styleForTake(style: RapStyle, seed: number): RapStyle {
  if (made?.style === style && made.take === seed && made.set === set) return made.result
  const [kicksA, kicksB] = kicksForTake(style, seed)
  const feels = feelsFor(style)
  const result = { ...style, kicksA, kicksB, progressions: [chordsForTake(style, seed)], ...feels[feelIndex(feels.length, seed)] }
  made = { style, take: seed, set, result }
  return made.result
}
