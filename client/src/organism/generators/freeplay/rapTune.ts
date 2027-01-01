// The lead of a rap beat from set 4: one two-bar tune, in one of seven shapes.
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
  rng: () => number
}

const MAX_PER_BAR = 5
/** Degrees over the home chord, from the fifth below to the octave. */
const LOW = -3, HIGH = 7

export function writeTune({ shape, style, scale, accents, rng }: TuneBrief): TuneNote[] {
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
  const rhythm = (bar: number, count: number): number[] => {
    const slots = open(bar)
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
      default: {
        const { slots, degrees } = ask()
        return resolve([...notes(0, slots, degrees), ...notes(1, slots, degrees)])
      }
    }
  }

  // Two notes going back and forth is not a tune: write another.
  for (let tries = 0; ; tries++) {
    const tune = write()
    if (new Set(tune.map((n) => n.degree)).size >= 3 || tries > 20) return tune
  }
}
