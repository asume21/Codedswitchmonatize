// What each type beat may play: its own kicks, chords, hats and drum sounds.
//
// These used to belong to the FAMILY, so three artists shared most of their
// kicks, all their hats and the same few drum recordings, and their beats came
// out close to each other (the user, 2026-12-30: "I've heard some that sound
// close to others"). Now a family only shares its rules (rapStyles.ts).
//
// First drafts by the rules of each style: calibrate by ear. The order matters:
// it is what a beat's number points at, so add to the end of the shelf only
// together with a new BEAT_SET (see rapStyles.ts), or saved beats change.

export type KickPair = readonly [number[], number[]]

/** One way to play the hats and ghost notes under the same backbeat. */
export interface DrumFeel {
  /** Bar A and B, a letter per 16th (drill: per 8th-triplet): x = closed, o = open, . = rest. */
  hatBars?: readonly [string, string]
  ghostSnares?: number[]
  /** Backbeat of every second bar, when it moves (drill). */
  snaresB?: number[]
  /** Where a trap hat roll may start. */
  rollStarts?: number[]
  /** Bass of bar A and B, where it has a line of its own and does not follow the kick. */
  bassBars?: KickPair
  /** Percussion of every bar: x = hit. */
  percBar?: string
}

/** Recordings by name; '/...' is a bundled file. One of each is cast per beat. */
export interface DrumPool { kick: string[]; snare: string[]; hatClosed: string[]; hatOpen: string[]; perc: string[] }

export interface BeatBook {
  /** On top of the style's own pair, which always comes first. */
  kicks: KickPair[]
  /** On top of the style's own loops, which always come first. */
  chords: number[][]
  feels: DrumFeel[]
  drums: DrumPool
}

const bar = (text: string): number[] => text.trim().split(' ').map(Number)
/** '0 10 | 0 3 10' = kicks of bar A and bar B. */
const kicks = (...pairs: string[]): KickPair[] => pairs.map((p) => {
  const [a, b] = p.split('|')
  return [bar(a), bar(b)]
})
/** '0564' = scale steps 0, 5, 6, 4. */
const loops = (text: string): number[][] => text.split(' ').map((l) => [...l].map(Number))
const feel = (a: string, b = a, more: Omit<DrumFeel, 'hatBars'> = {}): DrumFeel => ({ hatBars: [a, b], ...more })
const ghosts = (pattern: string, ...ghostSnares: number[]) => feel(pattern, pattern, { ghostSnares })
/** Hats, the bass line under them, and percussion. */
const groove = (pattern: string, bass: string, percBar?: string) =>
  feel(pattern, pattern, { bassBars: kicks(bass)[0], ...(percBar ? { percBar } : {}) })
const belled = (pattern: string, percBar: string) => feel(pattern, pattern, { percBar })
const rolls = (pattern: string, ...rollStarts: number[]) => feel(pattern, pattern, { rollStarts })
/** The style's own hats, as written in rapStyles.ts. */
const OWN: DrumFeel = {}

const CYM = '/assets/drums/cymatics'
const named = (kind: string, text: string) =>
  text.split(', ').map((n) => (n.startsWith('/') ? `${CYM}${n}.wav` : `${kind} - ${n}.wav`))
/** Hats that ring. From the sample library, only ones as loud as the two in
 *  `cymatics` (within 3 dB, 2026-12-30), so none jumps out of the kit. */
const ringing = (text: string) => text.split(', ').map((n) => (n.startsWith('/') ? `${CYM}${n}.wav`
  : `/api/samples/${n.startsWith('oh-') ? 'other_e808_' : /^open/.test(n) ? 'hihat_' : 'hihat_cycdh_'}${n}.wav`))
const drums = (kick: string, snare: string, hat: string, perc: string, open: string): DrumPool => ({
  kick: named('Kick', kick),
  snare: named('Snare', snare),
  hatClosed: named('Hat', hat),
  hatOpen: ringing(open),
  // Under the snare in most styles, so mostly claps. 'Perc:' marks the others,
  // 'Lib:' one from the sample library.
  perc: perc.split(', ').map((n) => (n.startsWith('Lib:') ? `/api/samples/${n.slice(4)}.wav` : n.startsWith('Perc:') ? `Perc - ${n.slice(5)}.wav` : named('Clap', n)[0])),
})

export const BEAT_BOOKS: Record<string, BeatBook> = {
  // ── Trap: backbeat on 8, rolls ─────────────────────────────────────
  'metro-boomin': {
    kicks: kicks('0 6 10|0 6 11 14', '0 3 10|0 3 10 14', '0 10|0 6 10 14', '0 3 6|0 3 11 14', '0 6 14|0 3 6 10', '0 7 11|0 3 7 11', '0 11 14|0 6 11', '0 2 11|0 2 6 11'),
    chords: loops('0056 0063 0506 0053 0550 0065'),
    feels: [OWN, feel('x.x.xxx.x.x.xxx.'), feel('x.xxx.x.x.xxx.x.'), feel('x.x.x.xxx.x.x.xx'), feel('x.x.x.x.x.x.x.o.')],
    // Hard, OG, Micro and Analog 1 are the drums of the approved beat (seed 404).
    drums: drums('Tight, Hard, Thumpster, Grandmaster', 'Tight, Vinyl, Analog, OG', 'Massamolla, Noise, Metal, Micro', 'Vinyl 2, Neat, Perc:Analog 1', 'oh-01, eleck05-op02, open808'),
  },
  'zaytoven': {
    kicks: kicks('0 4 10|0 4 7 10', '0 3 6 12|0 3 6 14', '0 7 10|0 7 10 14', '0 6 9|0 6 9 14', '0 5 11|0 5 11 14', '0 2 6 10|0 2 10 14', '0 6 12|0 3 6 12', '0 4 7 11|0 4 11 14'),
    chords: loops('0354 0365 0534 0346 0504 0564 0653'),
    feels: [rolls('x.xxxxx.x.xxxxx.', 6, 12), rolls('x.x.x.x.x.x.x.xx', 10, 2), rolls('xxx.xxx.xxx.xxx.', 14, 6), rolls('x..x..x.x..x..x.', 12, 4), rolls('x.x.x.o.x.x.x.x.', 10, 14)],
    drums: drums('Juno, Chipsynth, Juicy, Neato', 'Eight Oh Eight!, Smoochie, Nu Disco, Urban', 'Salty, Pedal, Zippo, Sweet', 'Giannis, /clap-2, Flange', 'oh-04, opentight, eleck01-op02'),
  },
  'southside': {
    kicks: kicks('0 3 7|0 3 7 14', '0 13|0 3 10 13', '0 3 11 13|0 3 13', '0 10 11|0 3 10 11', '0 2 3 11|0 3 11 15', '0 14|0 10 14', '0 3 9|0 3 9 13', '0 1 11|0 6 11 13'),
    chords: loops('0040 0043 0434 5540 4500 0454 0055'),
    feels: [rolls('x.x.x.x.x.x.x.x.', 2, 6, 10, 14), rolls('xxxxxxxxx.x.xxxx', 4, 12), rolls('x.xxx.xxx.xxx.xx', 10, 6), rolls('x..x..x..x..x.x.', 14, 6), rolls('x.x.xxxxx.x.xxxx', 6, 13)],
    drums: drums('Devastate, Low Rez, Rummmmble, Quake', 'Trapped, Blackout, Crushed, Suction', 'Stutter, Springwater, Wonky, Sizzle', 'Liquid, Tape, /clap-3', 'oh-08, k6-op02, k1close_op05'),
  },

  // ── Boom bap: 4 and 12, swung, ghost notes ─────────────────────────
  'nas': {
    kicks: kicks('0 2 10|0 2 7 10', '0 8 10|0 7 10', '0 10 11|0 3 10', '0 6 10|0 7 10 14', '0 7 9|0 7 10 15', '0 3 8|0 3 8 10', '0 2 8 11|0 2 10', '0 7 8 10|0 7 10 11'),
    chords: loops('0364 0623 0326 0536 0463 0632'),
    feels: [OWN, ghosts('x.x.x.o.x.x.x.x.', 9), ghosts('x.x.x.x.x.o.x.x.', 15), ghosts('x.xxx.x.x.xxx.x.', 7, 9), ghosts('x...x...x...x.o.', 7, 9, 15)],
    drums: drums('Coffee Shop, Duster, 1985, Boiler', 'Vinyl, Cassette, Retro, 1982 Drive', 'Sizzle, Pedal, Sweet, Massamolla', 'Perc:Retrostick, Perc:Tambo, Perc:Box', '/hat-open, sab_hf03, k5-op01'),
  },
  'mobb-deep': {
    kicks: kicks('0 8|0 8 10', '0 11|0 3 11', '0 7|0 7 10', '0 9 10|0 10 15', '0 3 10 11|0 10', '0 2 7|0 2 10 11', '0 8 11|0 3 8', '0 10 14|0 7 14'),
    chords: loops('0050 0030 0005 0040 0045 0003 0305'),
    feels: [ghosts('x.x.x.x.x.x.x.x.', 7), ghosts('x.x.x.x.x.x.x.xx', 9), ghosts('x...x.x.x...x.x.', 15), ghosts('x...x...x...x...', 7, 15), ghosts('x.x.x.x.x.x.x.o.', 3)],
    drums: drums('Pots, Roundabout, It, Retro', 'Datasette, VHS, Tight, Offgrid', 'Noise, Salty, Metal, Wonky', 'Perc:Old Computer, Perc:Analog 2, Perc:Transit', 'k3op01, vinylk1-op, sab_op04'),
  },
  'joey-badass': {
    kicks: kicks('0 5 10|0 5 7 10', '0 3 7 10|0 3 10 15', '0 6 9|0 6 10 15', '0 2 5 10|0 2 10 13', '0 7 11|0 7 9 14', '0 1 10|0 7 10 13', '0 6 7 10|0 6 10 11', '0 3 9 10|0 9 14'),
    chords: loops('0236 6230 0163 0613 0432 2130'),
    feels: [ghosts('x.xxx.xxx.xxx.xx', 7), ghosts('x.xxx.x.x.xxx.o.', 15), ghosts('x.x.x.xxx.x.x.xx', 9), ghosts('x..xx..xx..xx..x', 10), ghosts('x.x.x.x.x.xxx.x.', 7, 15)],
    drums: drums('Sonya, Ocean Breeze, ASAC Schrader, Swooshy', 'LoFi, Piccolo, Verbotron, Breathe', 'Micro, Springwater, Zippo, Stutter', 'Perc:Tomtom, Perc:Kung Fu, Perc:Skipper', 'sab_hf04, kurz06-op, k5-op02'),
  },

  // ── Aftermath: 4 and 12, straight and dry ──────────────────────────
  'dr-dre': {
    kicks: kicks('0 8 10|0 6 8', '0 2 10|0 2 8 14', '0 7 10|0 10', '0 8|0 8 14', '0 10 11|0 8 10 11', '0 6 8|0 6 8 10', '0 2 8|0 2 10', '0 7 8|0 7 14'),
    chords: loops('04 0504 0354 0053 0034 5040'),
    feels: [OWN, feel('x.x.x.x.x.x.x.x.'), feel('xxx.xxx.xxx.xxx.'), feel('x.x.x.x.x.x.x.o.'), feel('x...x...x...x...')],
    drums: drums('Tight, Pots, Neato, Mecha', 'OG, Snapper, Nine Oh Nine!, Clappers Delight', 'Pedal, Micro, Noise, Zippo', 'Neat, /clap, Crackle 2', '/hat-open-2, kurz02-op, k1close_op06'),
  },
  'eminem': {
    kicks: kicks('0 3 8|0 3 8 14', '0 3 6 10|0 3 10', '0 9 10|0 6 9', '0 5 10|0 5 8', '0 3 7|0 3 7 10', '0 11|0 8 11', '0 2 3 10|0 3 10 14', '0 6 11|0 3 6 11'),
    chords: loops('0562 0265 5604 0256 5640 0526'),
    feels: [feel('xxxxxxxxxxxxxxxx'), feel('x.xxx.xxx.xxx.xx'), feel('x.x.x.xxx.x.x.xx'), feel('xxxxxxxxxxxxxxo.'), feel('x.x.x.o.x.x.x.x.')],
    drums: drums('Hard, Edgy, Fistpump, Showstopper', 'Slammer, Jet, Papercut, Analog', 'Sizzle, Massamolla, Metal, Sweet', 'Tape, Vinyl 1, Crackle 1', 'k1close_op04, kurz07-op02, sab_hf03'),
  },
  '50-cent': {
    kicks: kicks('0 6 9|0 6 14', '0 2 6 10|0 2 6', '0 6 7 10|0 7 10', '0 10 14|0 6 10 14', '0 3 6 8|0 6 8 11', '0 6 10 11|0 6 10 15', '0 2 7 10|0 7 10 14', '0 3 9|0 3 9 14'),
    chords: loops('0010 0100 0061 0160 0051 0601'),
    feels: [feel('..x...x...x...x.'), feel('x.xxx.x.x.xxx.x.'), feel('xxxxxxo.xxxxxxx.'), feel('x.xxx.xxx.xxx.o.'), feel('xxxxx.xxxxxxx.xx')],
    drums: drums('Grandmaster, Borefest 2021, Tron, Quake', 'Crushed, Tapestop, Suction, Lastbar', 'Salty, Stutter, Wonky, Springwater', 'Giannis, Liquid, /clap-3', 'eleck03-op, kurz08-op, k5-op02'),
  },

  // ── West Coast: 4 and 12, bounce, ringing hats ─────────────────────
  'snoop-dogg': {
    kicks: kicks('0 3 7 10|0 3 10', '0 6 8|0 6 10', '0 8 10|0 3 8 14', '0 7 8 10|0 7 10 15', '0 2 7 10|0 2 10', '0 7 11|0 3 7 11', '0 3 8 11|0 8 11', '0 7 9 10|0 3 10 14'),
    chords: loops('01 0330 0313 0063 3060 0130'),
    feels: [OWN, feel('x.x.x.o.x.x.x.o.'), feel('xxxxxxo.xxxxxxx.'), feel('x.xxx.o.x.xxx.o.'), feel('xxx.xxx.xxx.xxo.')],
    drums: drums('Thumpster, Juno, Low Rez, Boiler', 'Eight Oh Eight!, Nu Disco, Breathe, Tight', 'Sweet, Springwater, Pedal, Metal', 'Flange, /clap, Neat', 'oh-03, sab_op09, kurz05-op'),
  },
  '2pac': {
    kicks: kicks('0 3 10|0 3 7 10', '0 6 8 10|0 6 8', '0 2 10|0 2 6 10', '0 6 10 14|0 6 14', '0 3 6 10|0 3 6 8', '0 10 11|0 6 10 11', '0 2 8|0 2 8 10', '0 6 9|0 3 9 10'),
    chords: loops('0362 5630 3640 0543 5034 0635'),
    feels: [feel('xxxxxxxxxxxxxxo.'), feel('x.x.x.x.x.x.x.o.'), feel('x.xxx.xxx.xxx.xx'), feel('x.x.x.xxx.x.x.xx'), feel('xxx.xxx.xxx.xxx.')],
    drums: drums('Hard, ASAC Schrader, Retro, Swooshy', 'Smoochie, USSR, 1982 Drive, Clappers Delight', 'Micro, Zippo, Salty, Sizzle', 'Tape, Crackle 4, /clap-2', '/hat-open, oh-06, k1close_op05'),
  },
  'warren-g': {
    kicks: kicks('0 8|0 7 8', '0 7|0 7 10 14', '0 9 10|0 7 9', '0 10 15|0 10 11', '0 5 10|0 5 8 10', '0 3 8|0 3 8 10 15', '0 11|0 7 11 14', '0 1 10|0 8 10 15'),
    chords: loops('0314 1403 0134 0143 3100 0104'),
    feels: [feel('xxxxxxxxxxxxxxxx'), feel('x.x.x.x.x.o.x.x.'), feel('..o...o...o...o.'), feel('x.xxx.x.x.xxx.o.'), feel('x..xx.x.x..xx.o.')],
    drums: drums('Coffee Shop, Juicy, Ocean Breeze, Tron', 'Piccolo, Duotone, Urban, Verbotron', 'Massamolla, Noise, Stutter, Wonky', 'Giannis, Crackle 3, Liquid', 'oh-07, kurz03-hf, sab_hf04'),
  },

  // ── Dirty South: 4 and 12, busy kicks ──────────────────────────────
  'lil-jon': {
    kicks: kicks('0 3 8 10|0 3 10', '0 3 6 8|0 6 8 14', '0 7 10|0 3 7 10', '0 3 6 11|0 3 6 14', '0 2 6 10|0 2 10 14', '0 3 10 11|0 6 10 11', '0 6 8 10|0 6 10', '0 3 7 8|0 3 8 14'),
    chords: loops('0011 0001 06 0110 0600 0005'),
    feels: [OWN, feel('x...x...x...x...'), feel('x.x.x.x.x.x.x.xx'), feel('xxxxxxxxxxxxxxxx'), feel('..x...x...x...x.')],
    drums: drums('Low Rez, Lorida, Fistpump, Nailgun', 'Nine Oh Nine!, Slammer, Trapped, Snapper', 'Metal, Zippo, Stutter, Noise', 'Flange, Giannis, /clap', 'oh-06, eleck05-op01, opentight'),
  },
  'ludacris': {
    kicks: kicks('0 3 7 10|0 3 7 14', '0 2 3 10|0 2 8 10', '0 3 5 10|0 5 10 14', '0 3 6 9|0 3 9 14', '0 1 6 10|0 6 10 13', '0 3 8 11|0 3 11 14', '0 6 7 10|0 7 10 15', '0 3 6 8 11|0 3 8 11'),
    chords: loops('0006 0060 0604 0460 0640 0602'),
    feels: [feel('x.xxx.xxx.xxx.xx'), feel('x.x.x.o.x.x.x.o.'), feel('x..xx.x.x..xx.x.'), feel('xxx.xxx.xxx.xxx.'), feel('x.x.xxx.x.x.xxx.')],
    drums: drums('Glitcher, Chipsynth, Showstopper, Thumpster', 'Blackout, Tapestop, OG, Offgrid', 'Sweet, Pedal, Micro, Springwater', 'Liquid, Neat, Vinyl 1', 'oh-01, kurz08-op, eleck03-op'),
  },
  'ti': {
    kicks: kicks('0 6 8|0 6 8 10', '0 10 14|0 6 14', '0 8 10|0 3 8', '0 6 11|0 6 11 14', '0 2 10|0 2 6 14', '0 6 10 15|0 10 15', '0 8 14|0 3 8 10 14', '0 6 9|0 6 9 10'),
    chords: loops('0656 5660 0650 5606 0566 5650'),
    feels: [feel('x.xxx.x.x.xxx.x.'), feel('x.x.x.x.x.x.x.o.'), feel('xxxxxxxxxxxxxxo.'), feel('x..x..x.x..x..x.'), feel('x.x.x.xxx.x.x.xx')],
    drums: drums('Grandmaster, Mecha, Devastate, Tight', 'Analog, Jet, Eight Oh Eight!, Lastbar', 'Salty, Sizzle, Massamolla, Wonky', 'Tape, /clap-3, Vinyl 2', 'oh-03, k6-op02, /hat-open-2'),
  },

  // ── Drill: 8, then often 12 in the second bar; hats in 8th-triplets ─
  'pop-smoke': {
    kicks: kicks('0 6 11|0 3 11 14', '0 3 6|0 10 13', '0 3 11|0 3 6 11', '0 10 13|0 3 13', '0 7 10|0 7 13', '0 3 14|0 6 10 14', '0 10 11|0 3 10 14', '0 6 13|0 3 6 10'),
    chords: loops('0304 0345 0534 5304 0543 5034 3050'),
    feels: [OWN, feel('x.xx.xx.x.xx', 'x.xx.xx.xx.x', { snaresB: [12] }), feel('x.xx.x..x.xx', 'x.xx.x.xx.x.'), feel('x..x.xx.x..x', 'x.xx.xx.x.xx', { snaresB: [12] }), feel('xxxx.x.xxx.x')],
    drums: drums('Rummmmble, Lorida, Quake, Hard', 'Trapped, Eight Oh Eight!, Slammer, 1982 Drive', 'Micro, Metal, Zippo, Pedal', 'Perc:Analog 1, Perc:Wobble, Perc:Digital Noise', 'eleck05-op01, oh-07, kurz02-op'),
  },
  'central-cee': {
    kicks: kicks('0 6 14|0 6 10 14', '0 4 10|0 4 10 14', '0 6 9|0 3 9', '0 2 10|0 2 6 13', '0 6 7 10|0 7 10', '0 3 6 10|0 6 10 15', '0 4 7|0 4 7 14', '0 6 10 13|0 3 6 13'),
    chords: loops('5263 0263 2605 0325 5260 2506'),
    feels: [feel('x.x.xx.x.xx.', 'x.x.xx.xx.xx'), feel('xx.x.x.x.x.x', 'x.xx.x.x.xxx', { snaresB: [12] }), feel('x.xxxx.x.xxx', 'x.xx.x.xxxx.'), feel('x..x..x..x.x', 'x..x.xx..x.x', { snaresB: [12] }), feel('xxx.xx.xx.xx', 'x.xxx.x.xx.x')],
    drums: drums('Devastate, Tight, Neato, Juno', 'Urban, Smoochie, Breathe, Frogger', 'Sweet, Noise, Sizzle, Salty', 'Perc:Retrostick, Perc:Transit, Perc:Tambo', 'oh-08, k1close_op06, kurz05-op'),
  },
  'headie-one': {
    kicks: kicks('0 3|0 3 14', '0 11|0 11 14', '0 3 9|0 9 14', '0 14|0 3 10 15', '0 3 13|0 10 15', '0 7|0 7 14', '0 5 10|0 5 14', '0 9 10|0 3 9 10'),
    chords: loops('0150 0310 0016 0510 5010 0610'),
    feels: [feel('x.x..x.x.x..', 'x.x..x.xx..x', { snaresB: [12] }), feel('x...x..x...x', 'x..x.x.x..x.'), feel('x.xx.xx.....', 'x.xx.xx.x..x', { snaresB: [12] }), feel('..x..x.x..x.', 'x.x..x..x.xx'), feel('x..xx..x.xx.', 'x..xx.xx.x.x', { snaresB: [12] })],
    drums: drums('Low Rez, Pots, Boiler, Borefest 2021', 'Datasette, Suction, VHS, USSR', 'Massamolla, Stutter, Springwater, Wonky', 'Perc:Box, Perc:Old Computer, Perc:Analog 2', 'eleck01-op02, open808, k5-op01'),
  },

  // ── Detroit: busy kicks, 8 ─────────────────────────────────────────
  '42-dugg': {
    kicks: kicks('0 2 6 10 14|0 3 6 10 13', '0 3 7 10 12|0 3 6 11 14', '0 3 6 11 14|0 3 6 9 12', '0 4 6 10 14|0 3 6 10 14', '0 3 5 10 13|0 3 7 10 14', '0 2 5 7 10|0 2 5 10 13', '0 3 6 7 10 14|0 3 6 10 12', '0 3 4 7 11|0 3 7 11 14'),
    chords: loops('5500 6500 5060 0500 6050 0560'),
    feels: [OWN, feel('x.x.x.x.x.x.x.xx'), feel('x...x...x...x.x.'), feel('x.x.x.o.x.x.x.x.'), feel('..x...x...x...x.')],
    drums: drums('Thumpster, Glitcher, Edgy, Retro', 'Snapper, Tight, Papercut, Nu Disco', 'Noise, Salty, Sweet, Zippo', 'Vinyl 1, Neat, /clap', 'opentight, oh-04, kurz07-op02'),
  },
  'tee-grizzley': {
    kicks: kicks('0 3 6 11|0 3 6 9 14', '0 3 7 10|0 3 7 14', '0 2 6 10|0 2 6 14', '0 3 6 12|0 3 10 12', '0 4 7 10|0 4 10 13', '0 3 9 12|0 3 6 13', '0 6 10 13|0 3 6 10', '0 1 6 10|0 6 10 15'),
    chords: loops('0550 5400 5450 3540 0440 0340'),
    feels: [feel('x.xxx.xxx.xxx.xx'), feel('x.x.x.x.x.x.x.o.'), feel('x..x..x.x..x..x.'), feel('xxx.xxx.xxx.xxx.'), feel('x.xxx.x.x.xxx.x.')],
    drums: drums('Hard, Mecha, Tron, Roundabout', 'Clappers Delight, Analog, Slammer, Retro', 'Pedal, Metal, Stutter, Springwater', 'Tape, Crackle 2, Giannis', 'eleck05-op02, /hat-open, k1close_op04'),
  },
  'babyface-ray': {
    kicks: kicks('0 3 9|0 3 9 14', '0 6 10|0 6 10 13', '0 7 10|0 7 12', '0 3 11|0 6 11', '0 10 14|0 3 14', '0 5 10|0 5 9', '0 3 6|0 6 13', '0 9 12|0 3 9 12'),
    chords: loops('3500 0035 5303 0300 5300 0350'),
    feels: [feel('x...x...x...x...'), feel('x.x.x.xxx.x.x.xx'), feel('x..xx..xx..xx..x'), feel('x.x.xxx.x.x.xxx.'), feel('x.....x.x.....x.')],
    drums: drums('Coffee Shop, Juicy, Shower, Swooshy', 'Breathe, Duotone, Offgrid, Eight Oh Eight!', 'Micro, Sizzle, Massamolla, Wonky', 'Liquid, Crackle 3, /clap-2', 'open808, kurz06-op, oh-01'),
  },

  // ── Lo-fi: 4 and 12, loose, ghost notes ────────────────────────────
  'j-dilla': {
    kicks: kicks('0 10|0 7 10', '0 2 10|0 10 15', '0 7 9|0 7 11', '0 6 10|0 6 11', '0 1 10|0 7 10 11', '0 5 10|0 5 11', '0 9 10|0 3 9', '0 2 7 10|0 2 7'),
    chords: loops('1436 0146 1460 2140 0412 1023'),
    feels: [OWN, ghosts('x.x.x.x.x.x.x.xx', 7, 15), ghosts('x.xxx.x.x.x.x.xx', 9), ghosts('x...x...x...x...', 7, 10), ghosts('x.x.x.x.x.x.x.o.', 3, 15)],
    drums: drums('Duster, 1985, Sonya, Pots', 'LoFi, Vinyl, Frogger, Datasette', 'Pedal, Wonky, Sizzle, Salty', 'Perc:Tomtom, Perc:Box, Perc:Skipper', 'vinylk1-op, kurz03-hf, sab_op09'),
  },
  'nujabes': {
    kicks: kicks('0 8 10|0 3 8', '0 3 7 10|0 3 7', '0 6 8|0 6 8 14', '0 8|0 8 10 15', '0 2 8|0 2 8 10', '0 10 14|0 6 10', '0 7 8 10|0 7 8', '0 3 6 10|0 3 10 14'),
    chords: loops('2360 0136 2310 0623 6231 3620'),
    feels: [ghosts('x.xxx.xxx.xxx.xx', 7), ghosts('x..xx..xx..xx..x', 15), ghosts('xxxxxxxxxxxxxxxx'), ghosts('x.x.x.o.x.x.x.x.', 9), ghosts('x.xxx.x.x.xxx.o.', 10)],
    drums: drums('Ocean Breeze, Coffee Shop, Juno, It', 'Cassette, Piccolo, Verbotron, Tight', 'Sweet, Micro, Springwater, Noise', 'Perc:Tambo, Perc:Retrostick, Perc:Kung Fu', 'sab_op04, sab_hf03, kurz02-op'),
  },
  'madlib': {
    kicks: kicks('0 3 8|0 3 11', '0 11|0 3 10', '0 7|0 10 13', '0 3 9|0 9 11', '0 1 7|0 1 10', '0 5 9|0 5 10', '0 10 11|0 3 7 11', '0 3 7|0 7 14'),
    chords: loops('0 0033 01 0004 0600 0300'),
    feels: [ghosts('x.x.x.x.x...x.x.', 15), ghosts('..x...x...x...x.', 7), ghosts('x.x...x.x.x...x.', 9, 15), ghosts('x..x..x.x..x..x.'), ghosts('x.x.o.x.x.x.x.x.', 7, 9)],
    drums: drums('Roundabout, Retro, Boiler, ASAC Schrader', 'VHS, Retro, 1982 Drive, Breathe', 'Metal, Stutter, Massamolla, Zippo', 'Perc:Old Computer, Perc:Wobble, Perc:Transit', 'k3op01, k5-op02, sab_hf04'),
  },

  // ── Styles that are not trap or boom bap at heart ──────────────────
  'three-6-mafia': {
    // Memphis: half time, a rolling 808, two dark chords, and the cowbell on top.
    kicks: kicks('0 2 6 11|0 2 6 10 14', '0 3 5 11|0 3 5 10', '0 6 7 14|0 3 6 7', '0 3 10 12|0 3 10 14 15', '0 4 6 11|0 4 6 14', '0 3 7 10|0 3 7 12', '0 2 5 11|0 5 10 14', '0 6 11 12|0 3 6 12 14'),
    chords: loops('0060 0106 1000 0016 6100 0510'),
    feels: [
      belled('x.x.x.x.x.x.x.x.', 'x..x..x...x..x..'),
      belled('xxxxxxxxxxxxxxxx', 'x.x..x.x..x.x...'),
      belled('x.xxx.xxx.xxx.o.', '..x..x....x..x..'),
      belled('x.x.x.o.x.x.x.o.', 'x...x..x..x...x.'),
      belled('xxx.x.x.xxx.x.xx', 'x.xx..x...x.x...'),
    ],
    drums: drums('Low Rez, Devastate, Chipsynth, Lorida', 'Eight Oh Eight!, VHS, Crushed, Tapestop', 'Micro, Wonky, Metal, Sizzle', 'Lib:percussion_cowbell-808', 'oh-07, k3op01, eleck03-op'),
  },
  'juvenile': {
    // New Orleans: 4 and 12 over a kick that never sits still.
    kicks: kicks('0 3 6 8 10|0 3 8 10 14', '0 3 7 11|0 3 6 11 14', '0 2 6 8|0 2 6 10 14', '0 6 8 11|0 6 10 11 14', '0 3 5 8|0 3 5 10 14', '0 6 7 11|0 6 7 10 14', '0 2 3 8 11|0 3 8 11 14', '0 3 9 11|0 3 9 10 14'),
    chords: loops('0445 0034 5344 0433 3400 0544 0350'),
    feels: [feel('x.xxx.xxx.xxx.xx'), feel('xxxxxxxxxxxxxxo.'), feel('x.x.xxxxx.x.xxxx'), feel('x.xxx.o.x.xxx.o.'), feel('xxx.xxx.xxx.xxo.')],
    drums: drums('Thumpster, Showstopper, Quake, Edgy', 'Nine Oh Nine!, Suction, Jet, OG', 'Zippo, Salty, Stutter, Sweet', 'Giannis, Flange, Perc:Tambo', 'oh-04, kurz08-op, eleck05-op01'),
  },
  'burna-boy': {
    // Afrobeats: a light kick; the bass and the percussion carry the 3-2 figure.
    kicks: kicks('0 7|0 7 14', '0 3 6|0 3 6 14', '0 10|0 6 14', '0 6 8|0 6 10 14', '0 8 14|0 6 8 14', '0 3 11|0 3 10 14', '0 7 10|0 7 8 14', '0 8|0 8 10 14'),
    chords: loops('0362 2650 5062 0265 3560 0236'),
    feels: [
      groove('x.xxx.xxx.xxx.xx', '0 3 6 10|0 3 6 10 14', 'x..x..x...x.x...'),
      groove('xxxxxxxxxxxxxxxx', '0 6 10|0 6 10 14', '...x..x....x..x.'),
      groove('x.x.x.o.x.x.x.o.', '0 3 8 11|0 3 8 14', 'x..x..x.x..x..x.'),
      groove('..x...x...x...o.', '0 6 8 14|0 6 8 11', '..x..x..x..x..x.'),
      groove('x.xxx.o.x.xxx.x.', '0 3 6 14|0 3 8 10', 'x.....x...x.....'),
    ],
    drums: drums('Juno, Swooshy, Sonya, Mecha', 'Clappers Delight, Frogger, Piccolo, Verbotron', 'Springwater, Pedal, Noise, Massamolla', 'Perc:Tomtom, Perc:Skipper, Perc:Tambo', 'sab_op09, kurz06-op, sab_op04'),
  },
  'lil-uzi-vert': {
    // Jersey club: the kick is the genre, one figure in every bar, claps on top of it.
    kicks: kicks('0 8 11 14|0 8 11 14', '0 6 8 11 14|0 6 8 11 14', '0 3 8 11 14|0 3 8 11 14', '0 4 8 10 14|0 4 8 10 14', '0 4 6 10 14|0 4 6 10 14', '0 4 8 11 13|0 4 8 11 13', '0 6 10 13|0 6 10 13', '0 4 8 11|0 4 8 11 14'),
    chords: loops('5620 2560 0520 5063 3562 0625'),
    feels: [feel('x.x.x.x.x.x.x.x.'), feel('..o...o...o...o.'), feel('x.xxx.xxx.xxx.xx'), feel('..x...x...x...x.'), feel('xxx.xxx.xxx.xxo.')],
    drums: drums('Fistpump, Nailgun, Hard, Borefest 2021', 'Jet, Trapped, Tapestop, Papercut', 'Metal, Micro, Zippo, Sizzle', 'Neat, Liquid, Perc:Wobble', 'k6-op02, eleck05-op02, k1close_op05'),
  },
  'bad-bunny': {
    // Dembow: the snares are the genre, the kick only moves around the four.
    kicks: kicks('0 8|0 8', '0 8|0 4 8 12', '0 8 12|0 8 12', '0 4 8 12|0 4 8 10 12', '0 8 10|0 8 12', '0 8|0 8 10 12', '0 7 8|0 8 12', '0 4 8|0 4 8 12'),
    chords: loops('0364 5260 0352 0465 3026 0653'),
    feels: [
      groove('x.x.x.x.x.x.x.x.', '0 6 8 14|0 6 8 12'),
      groove('x.xxx.xxx.xxx.xx', '0 3 8 11|0 3 8 14'),
      groove('..x...x...x...o.', '0 8 14|0 6 8 14'),
      groove('x.x.x.o.x.x.x.o.', '0 6 8|0 6 8 11 14'),
      groove('xxxxxxxxxxxxxxxx', '0 3 6 8|0 6 8 12 14'),
    ],
    drums: drums('Grandmaster, Tight, Tron, Neato', 'Blackout, Smoochie, Tight, Duotone', 'Noise, Sweet, Pedal, Springwater', 'Crackle 4, Vinyl 2, Perc:Digital Noise', '/hat-open-2, kurz07-op02, k1close_op06'),
  },
  'drake': {
    // Slow and open: few kicks, long 808s, room for the voice.
    kicks: kicks('0 7|0 10 11', '0 8 11|0 8', '0 3|0 3 10', '0 9|0 9 14', '0 10|0 10', '0 7 8|0 10', '0 14|0 8 14', '0 6|0 6 14'),
    chords: loops('5300 0322 5243 0253 3205 2035 0035'),
    feels: [feel('x...x...x...x...'), feel('x.x.x.x.x.x.x.o.'), feel('x.x.xxx.x.x.x.xx'), feel('x.....x.x.....o.'), feel('x..x..x.x..x..x.')],
    drums: drums('Juicy, Rummmmble, Roundabout, Shower', 'Cassette, Lastbar, Analog, Offgrid', 'Massamolla, Stutter, Salty, Wonky', 'Perc:Retrostick, /clap-3, Perc:Box', 'eleck01-op02, vinylk1-op, oh-08'),
  },
}

/** What the styles above played in set 2, before they had rules: kicks only. Frozen. */
export const SET_2_KICKS: Record<string, KickPair[]> = {
  'three-6-mafia': kicks('0 3 10|0 3 10 14', '0 6 10|0 6 14', '0 7 10|0 3 7 11', '0 3 6 10|0 3 6 14', '0 10 11|0 7 10', '0 3 11|0 7 11 14'),
  'juvenile': kicks('0 3 6 10|0 6 10 14', '0 3 7 10|0 3 10 14', '0 6 7 10|0 3 6 10', '0 3 8 11|0 3 8 14', '0 2 7 10|0 2 10 14', '0 7 11|0 3 7 14'),
  'burna-boy': kicks('0 6|0 6 10', '0 3 10|0 7 10', '0 7 14|0 7 11', '0 10|0 3 7', '0 6 11|0 6 14', '0 3 6|0 7 14'),
  'lil-uzi-vert': kicks('0 4 8 11 14|0 4 8 11 14', '0 8 11 14|0 8 11 14', '0 6 8 11 14|0 6 8 11 14', '0 3 8 11 14|0 3 8 11 14', '0 6 11 14|0 6 11 14', '0 3 6 10 13|0 3 6 10 13'),
  'bad-bunny': kicks('0 8|0 8', '0 8|0 8 12', '0 4 8 12|0 4 8 10 12', '0 8 12|0 4 8 12', '0 6 8|0 8 12', '0 8 10|0 8 14'),
  'drake': kicks('0 10|0 7 10', '0 7|0 10', '0 6 8|0 8 14', '0 3 10|0 10', '0 8 10|0 6 8', '0 10 14|0 7 10'),
}

/** Own properties only: the id can come from saved settings. */
export const bookOf = (typeBeat: string | null | undefined): BeatBook | null =>
  (typeBeat && Object.prototype.hasOwnProperty.call(BEAT_BOOKS, typeBeat) ? BEAT_BOOKS[typeBeat] : null)

/** Until set 3 every artist shared these two. */
const FIRST_OPEN_HATS = [`${CYM}/hat-open.wav`, `${CYM}/hat-open-2.wav`]
/** And this one clapped, before the cowbell. */
const FIRST_PERC: Record<string, string[]> = { 'three-6-mafia': ['Clap - Tape.wav', 'Clap - Vinyl 1.wav', 'Perc - Analog 2.wav'] }

/** An artist's drum sounds, as a beat of this set was heard on them. */
export function drumsOf(typeBeat: string | null | undefined, set: number): DrumPool | null {
  const drums = bookOf(typeBeat)?.drums
  if (!typeBeat || !drums) return null
  return set < 3 ? { ...drums, hatOpen: FIRST_OPEN_HATS, perc: FIRST_PERC[typeBeat] ?? drums.perc } : drums
}
