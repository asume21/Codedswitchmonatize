// The lead of a rap beat from set 4: one two-bar tune, in one of the TUNE_SHAPES.
//
// Until now every lead was the same sentence (a bar, its copy, a new last note on
// the fifth) with other words in it, so beats with different notes still sounded
// alike (counted 2026-12-31). The shape is what changes here. What makes a lead
// easy to hum and to rap over does not: few notes, on the eighths, mostly by
// step, off the backbeat, with air in every bar, and home at the end.
import { pocketSlot, snareSlots, type RapStyle, type TuneShape } from '../rap/rapStyles'

export interface TuneNote { bar: 0 | 1; slot: number; degree: number }

interface TuneBrief {
  shape: TuneShape
  style: RapStyle
  scale: readonly number[]
  /** Where the band's shared rhythm lands. */
  accents: ReadonlySet<number>
  /** From set 5: two leads in three used to come in on one of the same two slots. */
  entersAnywhere: boolean
  rng: () => number
}

const MAX_PER_BAR = 5
/** Degrees over the home chord, from the fifth below to the octave. */
const LOW = -3, HIGH = 7

const LOOP_STEPS = [
  [0, 2, 4, 6, 8, 10, 12, 14], [0, 2, 4, 6, 8, 10, 12], [0, 2, 4, 6, 8, 10], [0, 4, 6, 8, 12, 14], [0, 2, 6, 8, 10, 14],
  [2, 4, 6, 8, 10, 12], [0, 2, 4, 8, 10, 12], [0, 2, 6, 8, 12, 14], [0, 4, 6, 10, 12, 14], [2, 4, 6, 10, 12, 14],
]
/** Three or four notes that turn over. Degrees over the home chord; each has a home note to lean on. */
const LOOP_CELLS = [
  [4, 2, 0, 2], [0, 2, 4, 2], [7, 4, 2, 4], [0, 4, 2, 4], [4, 3, 2, 0], [0, 1, 2, 4], [7, 6, 4, 2], [2, 1, 0, -3], [4, 5, 4, 2],
  [0, 4, 7], [7, 4, 2], [4, 2, 0], [0, 2, 3], [4, 5, 7], [0, 0, 2, 4], [7, 7, 6, 4], [4, 0, 2, 0], [0, 7, 4, 7],
]

/** A lead that keeps turning over on the eighths, bells or keys, for chords that hold.
 *  It goes through the snare: what the ear follows is the count, not one hit. */
export function writeLoop(size: number, rng: () => number): TuneNote[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const steps = pick(LOOP_STEPS), cell = pick(LOOP_CELLS)
  const bar = (at: 0 | 1, slots: number[], move: number): TuneNote[] =>
    slots.map((slot, i) => ({ bar: at, slot, degree: cell[i % cell.length] + move }))
  const first = bar(0, steps, 0)
  // The second bar is the first one again, moved a step, or cut short to breathe.
  const reply = pick(['same', 'moved', 'short'] as const)
  if (reply === 'same') return first.concat(bar(1, steps, 0))
  if (reply === 'moved') return first.concat(bar(1, steps, pick(Math.max(...cell) >= HIGH ? [-1, -2] : Math.min(...cell) <= LOW ? [1, 2] : [-1, 1])))
  const second = bar(1, steps.filter((s) => s <= 8), 0)
  const home = [0, 2, 4].map((d) => d % size)
  return first.concat(second.slice(0, -1), { ...second[second.length - 1], degree: pick(home) })
}

/** One or two long notes a bar, for chords that are already moving. */
export function writeSlow(style: RapStyle, size: number, rng: () => number): TuneNote[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const snares = snareSlots(style)
  const starts = [[0], [2], [0, 8], [0, 10], [2, 10], [6], [0, 6], [6, 14], [8], [2, 8], [0, 14]].filter((s) => s.every((x) => !snares.has(x)))
  const ends = [-3, 0, 2, 4, 7]
  const line = [pick([0, 2, 4, 4, 7])]
  const [a, b] = [pick(starts), pick(starts)]
  while (line.length < a.length + b.length - 1) {
    const last = line[line.length - 1]
    line.push(Math.max(LOW, Math.min(HIGH, last + pick([-3, -2, -1, -1, 1, 1, 2, 3]))))
  }
  const last = line[line.length - 1]
  if (line.length < a.length + b.length) line.push(pick(ends.filter((d) => d !== last && Math.abs(d - last) <= 5)))
  return [...a.map((slot, i): TuneNote => ({ bar: 0, slot, degree: line[i] })), ...b.map((slot, i): TuneNote => ({ bar: 1, slot, degree: line[a.length + i] }))]
    .map((n) => ({ ...n, degree: size < 5 ? n.degree % size : n.degree }))
}

/**
 * The hook's own riff, made out of the beat's riff so the ear knows whose it is.
 * Each way keeps something whole (the rhythm, the opening or the answer) and changes
 * the rest. It comes home at the end.
 */
export function writeSecond(tune: readonly TuneNote[], size: number, rng: () => number): TuneNote[] {
  const first = tune.filter((n) => n.bar === 0), second = tune.filter((n) => n.bar === 1)
  if (!first.length || !second.length) return [...tune]
  const end = tune[tune.length - 1]
  const inReach = (d: number) => Math.max(LOW, Math.min(HIGH, d))
  const moved = (notes: readonly TuneNote[], by: number) => notes.map((n) => ({ ...n, degree: inReach(n.degree + by) }))
  const inBar = (notes: readonly TuneNote[], bar: 0 | 1) => notes.map((n) => ({ ...n, bar }))
  /** The last note lands on a home note near the one before, not where the riff itself ends. */
  const home = (line: TuneNote[]): TuneNote[] => {
    const last = line[line.length - 1], before = line[line.length - 2] ?? last
    const near = [LOW, 0, 2, 4, 7].filter((d) => size >= 5 || d < size).filter((d) => d !== end.degree)
      .sort((a, b) => Math.abs(a - before.degree) - Math.abs(b - before.degree))
    return [...line.slice(0, -1), { ...last, degree: near[0] }]
  }
  const top = Math.max(...tune.map((n) => n.degree))
  const up = top + 2 <= HIGH ? 2 : top + 1 <= HIGH ? 1 : -2
  const opening = first.slice(0, 3)
  const ways: Array<() => TuneNote[]> = [
    // Lifted: the same rhythm, higher.
    () => home(moved(tune, up)),
    // Chanted: its opening, said twice, the second time a step away.
    () => home([...opening, ...inBar(moved(opening, rng() < 0.5 ? 1 : -1), 1)]),
    // Turned round: the answer first, then the question, lifted.
    () => home([...inBar(second, 0), ...inBar(moved(first, up), 1)]),
    // Mirrored: the same rhythm, falling where it rose.
    () => home(tune.map((n) => ({ ...n, degree: inReach(2 * first[0].degree - n.degree) }))),
  ]
  const said = (line: readonly TuneNote[]) => line.map((n) => `${n.bar}:${n.slot}:${n.degree}`)
  const own = new Set(said(tune))
  const isNew = (line: TuneNote[]) => {
    const kept = said(line).filter((n) => own.has(n)).length
    return kept <= line.length * 0.6 && new Set(line.map((n) => n.degree)).size >= Math.min(3, new Set(tune.map((n) => n.degree)).size)
  }
  const from = Math.floor(rng() * ways.length)
  const tries = ways.map((_, i) => ways[(from + i) % ways.length]())
  return tries.find(isNew) ?? tries[0]
}

/** In range, something in both bars, and a beat and a quarter of air somewhere. */
function breathes(tune: TuneNote[]): boolean {
  const at = tune.map((n) => n.bar * 16 + n.slot).sort((a, b) => a - b)
  return tune.every((n) => n.degree >= LOW && n.degree <= HIGH)
    && tune.some((n) => n.bar === 0) && tune.some((n) => n.bar === 1)
    && Math.max(...at.map((t, i) => (at[i + 1] ?? at[0] + 32) - t)) >= 5
}

export function writeTune({ shape, style, scale, accents, entersAnywhere, rng }: TuneBrief): TuneNote[] {
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const size = scale.length
  const isHome = (d: number) => [0, 2, 4].includes(((d % size) + size) % size)
  const snares = snareSlots(style)

  const open = (bar: number): number[] => {
    const kicks = bar === 0 ? style.kicksA : style.kicksB
    const eighths = [0, 2, 4, 6, 8, 10, 12, 14].filter((s) => !snares.has(s))
    const clear = eighths.filter((s) => !kicks.includes(s))
    const free = style.melody.placement === 'gaps' && clear.length >= 4 ? clear : eighths
    return [...new Set(free.map((s) => pocketSlot(style, s)))].filter((s) => !snares.has(s)).sort((a, b) => a - b)
  }

  const [fewest, most] = style.melody.notesPerBar
  const countFor = () => {
    const low = Math.max(2, Math.min(3, fewest)), high = Math.max(low, Math.min(MAX_PER_BAR, most))
    return low + Math.floor(rng() * (high - low + 1))
  }

  /** `count` places in the bar, one of them the band's, with a breath somewhere. */
  const entry = entersAnywhere ? pick([0, 0, 2, 4, 6]) : 0
  const rhythm = (bar: number, count: number): number[] => {
    const late = bar === 0 ? open(bar).filter((s) => s >= entry) : []
    const slots = entry > 0 && late.length >= 4 ? late : open(bar)
    const shared = slots.filter((s) => s !== 0 && accents.has(s))
    for (let tries = 0; ; tries++) {
      const chosen = new Set<number>(shared.length && rng() < 0.6 ? [pick(shared)] : [])
      while (chosen.size < Math.min(count, slots.length - 1)) chosen.add(pick(slots))
      const bar16 = [...chosen].sort((a, b) => a - b)
      const breath = Math.max(...bar16.map((s, i) => (bar16[i + 1] ?? bar16[0] + 16) - s))
      if (breath >= 5 || tries > 12) return bar16
    }
  }

  /** Mostly steps; a leap lands on a home note and then turns back. */
  const walk = (from: number, count: number): number[] => {
    const line = [from]
    let turn = 0
    while (line.length < count) {
      const last = line[line.length - 1]
      const leap = turn === 0 && rng() < 0.35
      const way = turn || (rng() < 0.5 ? 1 : -1)
      let to = last + way * (leap ? 2 + Math.floor(rng() * 2) : rng() < 0.15 ? 0 : 1)
      if (leap && !isHome(to)) to += way
      if (to < LOW || to > HIGH) to = last - way
      turn = leap ? -way : 0
      line.push(to)
    }
    return line
  }

  const start = pick([0, 0, 2, 4, 4, 7])
  const notes = (bar: 0 | 1, slots: number[], degrees: number[]): TuneNote[] =>
    slots.map((slot, i) => ({ bar, slot, degree: degrees[i % degrees.length] }))
  /** A home note near `from` that is not `not`. */
  const landing = (from: number, not?: number) => pick([LOW, 0, 2, 4, 7].filter((d) => d !== not && Math.abs(d - from) <= 4))
  /** The last note comes home, somewhere the first half did not stop. */
  const resolve = (tune: TuneNote[]): TuneNote[] => {
    const asked = tune.filter((n) => n.bar === 0).pop()
    const end = tune[tune.length - 1]
    const before = tune[tune.length - 2] ?? end
    return [...tune.slice(0, -1), { ...end, degree: landing(before.degree, asked?.degree) }]
  }

  const ask = (count = countFor()) => {
    const slots = rhythm(0, count)
    return { slots, degrees: walk(start, slots.length) }
  }

  /** The second bar: the first one's rhythm, or as often one of its own. */
  const again = (slots: number[]) => (rng() < 0.5 ? slots : rhythm(1, countFor()))

  const write = (): TuneNote[] => {
    switch (shape) {
      case 'oneBar': {
        const { slots, degrees } = ask(Math.max(3, countFor()))
        return [...notes(0, slots, degrees), ...notes(1, slots, degrees)]
      }
      case 'sequence': {
        const { slots, degrees } = ask()
        const shift = pick(degrees.some((d) => d >= HIGH - 1) ? [-1, -2] : degrees.some((d) => d <= LOW + 1) ? [1, 2] : [-1, 1, 2, -2])
        return resolve([...notes(0, slots, degrees), ...notes(1, slots, degrees.map((d) => d + shift))])
      }
      case 'callRest': {
        const { slots, degrees } = ask(Math.max(3, countFor()))
        const late = open(1).filter((s) => s >= 10)
        const pickup = (late.length ? late : open(1).slice(-1)).slice(-(1 + Math.floor(rng() * 2)))
        return resolve([...notes(0, slots, degrees), ...notes(1, pickup, walk(landing(degrees[degrees.length - 1]), 2))])
      }
      case 'newAnswer': {
        const { slots, degrees } = ask()
        const reply = rhythm(1, countFor())
        return resolve([...notes(0, slots, degrees), ...notes(1, reply, [...degrees.slice(0, 2), ...walk(degrees[1] ?? start, reply.length)])])
      }
      case 'longNotes': {
        const wide = (bar: number) => {
          const slots = open(bar)
          const early = slots.filter((s) => s <= 4)
          const first = early.length ? pick(early) : slots[0]
          const later = slots.filter((s) => s >= first + 5)
          return later.length ? [first, pick(later)] : [first]
        }
        const [a, b] = [wide(0), wide(1)]
        const line = walk(start, a.length + b.length)
        return resolve([...notes(0, a, line), ...notes(1, b, line.slice(a.length))])
      }
      case 'run': {
        const slots = open(0)
        const from = Math.floor(rng() * Math.max(1, slots.length - 3))
        const fast = slots.slice(from, from + 4)
        const way = start >= 4 ? -1 : 1
        const up = fast.map((_, i) => start + way * i)
        const reply = rhythm(1, 2)
        return resolve([...notes(0, fast, up), ...notes(1, reply, walk(up[up.length - 1], reply.length))])
      }
      case 'pickup': {
        // Comes in at the end of the first bar and lands in the second.
        const late = open(0).filter((s) => s >= 8)
        const lead = (late.length ? late : open(0)).slice(-(rng() < 0.5 ? 2 : 3))
        const main = rhythm(1, Math.max(3, countFor()))
        const line = walk(start, lead.length + main.length)
        return resolve([...notes(0, lead, line), ...notes(1, main, line.slice(lead.length))])
      }
      case 'across': {
        // Evenly spaced by a beat and a half, so it leans against the bar.
        const offset = pick([0, 2, 4])
        const at = [0, 1, 2, 3, 4, 5].map((i) => offset + i * 6).filter((t) => t < 32 && open(t < 16 ? 0 : 1).includes(t % 16))
        const first = at.filter((t) => t < 16), second = at.filter((t) => t >= 16).map((t) => t - 16)
        const line = walk(start, at.length)
        return first.length && second.length
          ? resolve([...notes(0, first, line), ...notes(1, second, line.slice(first.length))])
          : []
      }
      case 'pedal': {
        // One home note keeps coming back under a moving one.
        const { slots } = ask(Math.max(4, countFor()))
        const low = pick([0, 0, 2, LOW])
        const over = walk(pick([2, 4, 5]), slots.length)
        const reply = again(slots)
        const line = (at: number[], from: number) => at.map((_, i) => (i % 2 === 0 ? low : over[(from + i) % over.length]))
        return resolve([...notes(0, slots, line(slots, 0)), ...notes(1, reply, line(reply, 2))])
      }
      case 'chordTones': {
        // A broken chord: up, down, or out from the middle.
        const { slots } = ask(Math.max(3, countFor()))
        const order = pick([[0, 2, 4, 7], [7, 4, 2, 0], [4, 7, 2, 0], [0, 4, 2, 7], [2, 0, 4, 2], [4, 2, 0, LOW]])
        return resolve([...notes(0, slots, order), ...notes(1, again(slots), order)])
      }
      case 'echo': {
        // Two notes, said again somewhere else, a little higher or lower each time.
        const starts = (bar: number) => open(bar).filter((s) => open(bar).includes(s + 2))
        const a = starts(0), b = starts(1)
        if (!a.length || !b.length) return []
        const one = pick(a), two = a.filter((s) => s >= one + 6)[0], three = pick(b)
        const step = pick([-1, 1]), move = pick([-2, -1, 1, 2])
        const pair = (bar: 0 | 1, slot: number, i: number) => notes(bar, [slot, slot + 2], [start + move * i, start + move * i + step])
        return resolve([...pair(0, one, 0), ...(two === undefined ? [] : pair(0, two, 1)), ...pair(1, three, 2)])
      }
      default: {
        const { slots, degrees } = ask()
        return resolve([...notes(0, slots, degrees), ...notes(1, slots, degrees)])
      }
    }
  }

  // Two notes going back and forth is not a tune: write another.
  for (let tries = 0; ; tries++) {
    const tune = write()
    if (new Set(tune.map((n) => n.degree)).size >= 3 && (!entersAnywhere || breathes(tune))) return tune
    if (tries > 20) return tune.length ? tune : writeTune({ shape: 'askAnswer', style, scale, accents, entersAnywhere, rng })
  }
}
