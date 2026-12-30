// The style menu: type beats, named the way producers and rappers name them.
//
// A type beat is a family from RAP_STYLES plus what sets that artist's beats
// apart. The FIRST one of each family changes nothing, so the family's tuned
// sound keeps an exact home (metro-boomin IS the trap the user approved).
// The rest are first drafts from general knowledge, not yet checked against
// real reference beats or the user's ear.
import type { HipHopSubGenre } from '../../state/MusicalState'
import { DORIAN, HARM_MINOR, MINOR, PHRYGIAN, RAP_STYLES, type RapStyle } from './rapStyles'

export interface TypeBeat {
  id: string
  label: string
  /** The engine family it plays in: drums, song cells and kit targets key off it. */
  family: HipHopSubGenre
  /** Complete rules, or null for families RAP_STYLES does not cover. */
  style: RapStyle | null
}

type Overrides = Partial<Omit<RapStyle, 'id' | 'beat' | 'label' | 'melody'>> & { melody?: Partial<RapStyle['melody']> }

function beat(id: string, artist: string, family: HipHopSubGenre, changes: Overrides = {}): TypeBeat {
  const base = RAP_STYLES[family]
  const label = `${artist} type beat`
  if (!base) return { id, label, family, style: null }
  return {
    id, label, family,
    style: { ...base, ...changes, id: family, beat: id, label, references: [artist], melody: { ...base.melody, ...changes.melody } },
  }
}

export const TYPE_BEATS: readonly TypeBeat[] = [
  beat('metro-boomin', 'Metro Boomin', 'trap'),
  beat('zaytoven', 'Zaytoven', 'trap', {
    bpm: [126, 144], kicksA: [0, 6, 11], kicksB: [0, 3, 11, 14],
    progressions: [[0, 5], [0, 3], [0, 6]], extensions: [7],
    compWeights: { stabs: 0.5, sustain: 0.5 },
    melody: { notesPerBar: [5, 8], placement: 'eighths', voice: 'church piano / organ runs' },
    band: { lead: ['piano', 'organ'], bass: ['bass-synth'], chord: ['organ', 'piano'] },
  }),
  beat('southside', 'Southside', 'trap', {
    bpm: [136, 156], kicksA: [0, 3, 11], kicksB: [0, 6, 11, 14], scale: HARM_MINOR,
    progressions: [[0], [0, 5]],
    melody: { notesPerBar: [2, 4], voice: 'dark flute / choir' },
    band: { lead: ['flute', 'cello'], bass: ['bass-synth'], chord: ['choir', 'strings'] },
  }),

  beat('nas', 'Nas', 'boom-bap'),
  beat('mobb-deep', 'Mobb Deep', 'boom-bap', {
    bpm: [88, 96], swing: 0.22, kicksA: [0, 10], kicksB: [0, 3, 10], ghostSnares: [15],
    progressions: [[0], [0, 5]], extensions: [7],
    compWeights: { sustain: 0.8, 'phrase-end': 0.2 },
    melody: { notesPerBar: [2, 4], octave: 4, voice: 'cold low piano / strings' },
    band: { lead: ['piano', 'cello'], bass: ['bass-upright', 'bass-electric'], chord: ['strings', 'piano'] },
  }),
  beat('joey-badass', 'Joey Bada$$', 'boom-bap', {
    bpm: [84, 92], swing: 0.3, kicksB: [0, 7, 10, 11], scale: DORIAN,
    progressions: [[0, 3], [0, 6, 3, 0]],
    melody: { notesPerBar: [2, 4], voice: 'jazz horn / vibes' },
    band: { lead: ['vibraphone', 'sax', 'trumpet'], bass: ['bass-upright'], chord: ['rhodes'] },
  }),

  beat('dr-dre', 'Dr. Dre', 'aftermath'),
  beat('eminem', 'Eminem', 'aftermath', {
    bpm: [90, 104], kicksA: [0, 3, 10], kicksB: [0, 6, 10], scale: MINOR,
    progressions: [[0, 5], [0, 5, 6, 0]],
    band: { lead: ['guitar-clean', 'violin', 'piano'], bass: ['bass-electric'], chord: ['strings', 'piano'] },
  }),
  beat('50-cent', '50 Cent', 'aftermath', {
    bpm: [88, 98], swing: 0.1, kicksA: [0, 6, 10], kicksB: [0, 3, 6, 10], scale: PHRYGIAN,
    progressions: [[0], [0, 1]],
    melody: { notesPerBar: [3, 6], voice: 'orchestra hits / strings' },
    band: { lead: ['cello', 'trumpet'], bass: ['bass-synth'], chord: ['strings'] },
  }),

  beat('snoop-dogg', 'Snoop Dogg', 'west-coast'),
  beat('2pac', '2Pac', 'west-coast', {
    bpm: [86, 96], swing: 0.14, kicksA: [0, 6, 10], kicksB: [0, 3, 10], openHatSlots: [14], scale: MINOR,
    progressions: [[0, 5], [0, 3, 4]], extensions: [7],
    melody: { notesPerBar: [2, 5], octave: 5, voice: 'piano / clean guitar' },
    band: { lead: ['piano', 'guitar-clean'], bass: ['bass-electric', 'bass-synth'], chord: ['strings', 'piano'] },
  }),
  beat('warren-g', 'Warren G', 'west-coast', {
    bpm: [90, 98], swing: 0.24, kicksA: [0, 10], kicksB: [0, 7, 10],
    progressions: [[0, 3], [1, 4, 0, 0]], compWeights: { sustain: 0.8, roll: 0.2 },
    band: { lead: ['flute', 'rhodes'], bass: ['bass-electric'], chord: ['rhodes'] },
  }),

  beat('lil-jon', 'Lil Jon', 'dirty-south'),
  beat('ludacris', 'Ludacris', 'dirty-south', {
    kicksA: [0, 3, 6, 10], kicksB: [0, 3, 8, 10], scale: MINOR, progressions: [[0], [0, 6]],
    melody: { notesPerBar: [4, 6], voice: 'bouncy horn riff' },
    band: { lead: ['trumpet', 'guitar-clean'], bass: ['bass-synth'], chord: ['organ'] },
  }),
  beat('ti', 'T.I.', 'dirty-south', {
    bpm: [74, 86], kicksA: [0, 6, 10], kicksB: [0, 3, 10, 14], scale: MINOR,
    progressions: [[0, 5, 6, 0], [0, 5]], compWeights: { sustain: 0.6, stabs: 0.4 },
    melody: { notesPerBar: [3, 5], voice: 'big brass' },
    band: { lead: ['french-horn', 'trumpet'], bass: ['bass-synth'], chord: ['strings', 'organ'] },
  }),

  beat('pop-smoke', 'Pop Smoke', 'drill'),
  beat('central-cee', 'Central Cee', 'drill', {
    kicksA: [0, 6, 10], scale: MINOR, progressions: [[0, 5, 2, 6], [0, 5]],
    melody: { notesPerBar: [4, 6], voice: 'soft guitar / piano' },
    band: { lead: ['guitar-nylon', 'piano'], bass: ['bass-synth'], chord: ['strings', 'piano'] },
  }),
  beat('headie-one', 'Headie One', 'drill', {
    kicksA: [0, 3, 10], kicksB: [0, 10, 14], scale: PHRYGIAN, progressions: [[0, 0, 1, 0], [0]],
    melody: { notesPerBar: [2, 4], octave: 4, voice: 'low, cold and sparse' },
    band: { lead: ['cello', 'piano'], bass: ['bass-synth'], chord: ['choir'] },
  }),

  beat('42-dugg', '42 Dugg', 'detroit'),
  beat('tee-grizzley', 'Tee Grizzley', 'detroit', {
    bpm: [96, 110], kicksA: [0, 3, 6, 10], kicksB: [0, 3, 10, 14], scale: HARM_MINOR,
    progressions: [[0, 5], [0, 0, 5, 4]],
    band: { lead: ['piano'], bass: ['bass-synth'], chord: ['strings', 'piano'] },
  }),
  beat('babyface-ray', 'Babyface Ray', 'detroit', {
    bpm: [94, 108], kicksA: [0, 3, 10], kicksB: [0, 6, 9, 14], compWeights: { sustain: 0.8, stabs: 0.2 },
    melody: { notesPerBar: [2, 4], octave: 5, voice: 'airy flute / keys' },
    band: { lead: ['flute', 'rhodes'], bass: ['bass-synth'], chord: ['rhodes', 'strings'] },
  }),

  beat('j-dilla', 'J Dilla', 'lo-fi'),
  beat('nujabes', 'Nujabes', 'lo-fi', {
    bpm: [80, 92], swing: 0.22, jitterMs: 5, kicksB: [0, 7, 10, 14],
    pocketMs: { kick: 0, snare: 8, hat: 4, bass: 0, keys: 6 },
    progressions: [[0, 3, 6, 2], [0, 3]],
    melody: { notesPerBar: [3, 6], voice: 'jazz piano / flute' },
    band: { lead: ['piano', 'flute', 'sax'], bass: ['bass-upright'], chord: ['piano', 'rhodes'] },
  }),
  beat('madlib', 'Madlib', 'lo-fi', {
    bpm: [80, 92], swing: 0.33, kicksA: [0, 3, 10], kicksB: [0, 7, 11],
    melody: { notesPerBar: [1, 3], voice: 'chopped guitar / horn' },
    band: { lead: ['guitar-clean', 'trumpet'], bass: ['bass-electric'], chord: ['rhodes'] },
  }),

  // No RAP_STYLES family yet: these play the old generic rules under a new name.
  beat('three-6-mafia', 'Three 6 Mafia', 'phonk'),
  beat('juvenile', 'Juvenile', 'bounce'),
  beat('burna-boy', 'Burna Boy', 'afrobeat'),
  beat('lil-uzi-vert', 'Lil Uzi Vert', 'jersey-club'),
  beat('bad-bunny', 'Bad Bunny', 'reggaeton'),
  beat('drake', 'Drake', 'chill'),
]

export function getTypeBeat(id: unknown): TypeBeat | null {
  return TYPE_BEATS.find((t) => t.id === id) ?? null
}

/** A type beat id as is; an old saved style name ('trap') becomes its family's first type beat. */
export function toTypeBeatId(raw: unknown): string | null {
  return (getTypeBeat(raw) ?? TYPE_BEATS.find((t) => t.family === raw))?.id ?? null
}
