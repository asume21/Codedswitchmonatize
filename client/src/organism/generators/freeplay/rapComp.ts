// The chord rhythm of a rap beat from set 5: two bars, the same every time round.
//
// Counted 2027-01-01 over 360 new beats: behind a lead, two beats in three held one
// chord from the 1, and as the hook three rhythms made up a third of them. The
// figures were there, but holding the chord ignored them and dodging the kick
// folded many into one. Here a beat only draws figures that already fit its kicks,
// and a held chord has figures of its own.
import { compFigures } from '../rap/beatGrowth'
import { pocketSlot, snareSlots, type RapStyle, type Way } from '../rap/rapStyles'
import type { CompGesture } from './types'
import { hashString, mulberry32, placeOf } from './utils'

export type TwoBars = readonly [number[], number[]]

/** Held chords: one to three long notes a bar. */
const BEDS: TwoBars[] = [
  [[0], [0]], [[0], [0, 10]], [[0, 10], [0]], [[0, 6], [0]], [[0], [0, 6]], [[0, 10], [0, 10]],
  [[0, 6], [0, 6]], [[0, 6], [0, 10]], [[0, 10], [0, 6]], [[0], [0, 14]], [[0, 14], [0, 14]], [[0, 8], [0]],
  [[0, 8], [0, 8]], [[0], [0, 8]], [[0, 8], [0, 14]], [[2], [0]], [[2], [2]], [[2, 10], [2]],
  [[2, 10], [2, 10]], [[0, 6, 10], [0]], [[0], [0, 6, 10]], [[0, 10], [2]], [[0], [6]], [[0, 6], [2, 10]],
]

interface CompBrief {
  style: RapStyle
  gesture: CompGesture
  /** Belongs to the beat: the first bar hangs on this alone. */
  turn: number
  /** Belongs to the section: only the answer in the second bar may hang on it. */
  seed: number
}

/** Every one-bar figure this beat can use, hitting between its written kicks. Not the
 *  ones sounding now: a section that thins the drums must not change the chords. */
function figuresBetween(style: RapStyle, gesture: CompGesture): number[][] {
  const all = compFigures([...snareSlots(style)])
  const off = (kicks: readonly number[]) => all.filter((f) => f.every((s) => s === 0 || !kicks.includes(s)))
  // Kicks on most eighths leave little between them: then keep off the first bar's, or off none.
  const fits = [off([...style.kicksA, ...style.kicksB]), off(style.kicksA)].find((f) => f.length >= 8) ?? all
  const late = fits.filter((f) => f[0] === 0 && f.slice(1).every((s) => s >= 8))
  return gesture === 'call-response' && late.length >= 2 ? late : fits
}

/** What sounds on a hit: the chord, the chord without its root, or one of its notes (0 = the root). */
export type Tones = 'all' | 'upper' | number
export interface CompHit { slot: number; tones: Tones }

// These two count steadily through the bar, backbeat included: the ear follows the
// count, so a hit under the snare is not the stumble a single stab there would be.
const BROKEN_STEPS = [
  [0, 2, 4, 6, 8, 10, 12, 14], [0, 2, 4, 6, 8, 10, 12], [0, 2, 4, 6, 10, 12, 14], [0, 4, 6, 8, 12, 14], [0, 2, 6, 8, 10, 14],
  [0, 2, 4, 8, 10, 12], [0, 6, 8, 10, 12, 14], [0, 4, 8, 12], [0, 2, 4, 6, 8], [0, 2, 4, 6],
]
const BROKEN_ORDERS = [
  [0, 1, 2, 3], [0, 2, 1, 2], [0, 2, 3, 2], [0, 3, 2, 1], [0, 1, 2, 3, 2, 1], [0, 1, 3], [0, 2, 3], [0, 1, 2, 1, 3, 1], [3, 2, 1], [0, 3, 1, 2],
]
const PULSES = [
  [0, 4, 8, 12], [0, 2, 4, 6, 8, 10, 12, 14], [0, 4, 6, 8, 12, 14], [0, 2, 4, 8, 10, 12], [0, 4, 8, 10, 12], [0, 4, 8, 12, 14],
  [0, 2, 4, 6, 8, 12], [2, 6, 10, 14], [0, 4, 6, 12], [0, 2, 4, 6, 8, 10],
]

/** The beat's two bars of chords, whichever way it is played. */
export function rapCompHits({ way, ...brief }: CompBrief & { way: Way }): readonly [CompHit[], CompHit[]] {
  const { style, turn } = brief
  const rng = mulberry32(hashString(`way:${turn}`))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const twice = (bar: () => CompHit[]): readonly [CompHit[], CompHit[]] => {
    const first = bar()
    return [first, rng() < 0.5 ? first : bar()]
  }
  switch (way) {
    case 'broken': {
      const order = pick(BROKEN_ORDERS)
      return twice(() => pick(BROKEN_STEPS).map((slot, i) => ({ slot, tones: order[i % order.length] })))
    }
    case 'pulse': {
      const light = rng() < 0.5
      const steps = pick(PULSES)
      // The second bar may stop early, and leave room before the count starts again.
      const reply = rng() < 0.5 ? steps : steps.filter((s) => s < 10)
      const bar = (slots: number[]): CompHit[] => slots.map((slot, i) => ({ slot, tones: light && i > 0 ? 'upper' : 'all' }))
      return [bar(steps), bar(reply)]
    }
    case 'lowHigh': {
      const answers = figuresBetween(style, 'stabs').map((f) => f.filter((s) => s > 0)).filter((f) => f.length)
      return twice(() => [{ slot: 0, tones: 0 }, ...pick(answers).map((slot): CompHit => ({ slot, tones: 'upper' }))])
    }
    default: {
      const held = rapCompBars(way === 'loop' ? { ...brief, gesture: 'sustain' } : brief)
      const bar = (slots: number[]): CompHit[] => slots.map((slot) => ({ slot, tones: 'all' }))
      return [bar(held[0]), bar(held[1])]
    }
  }
}

/** What a bar does with the beat's chords. */
export type CompChange = 'none' | 'push' | 'turn' | 'breathe'

/** Every fourth bar is the one that changes, always the same way, so the ear learns when
 *  to expect it: a push, a new ending, a push, and a stop before the 16 comes round. */
export const changeAt = (sectionBar: number): CompChange =>
  sectionBar % 4 !== 3 ? 'none' : (['push', 'turn', 'push', 'breathe'] as const)[Math.floor(sectionBar / 4) % 4]

/** Where the chords stop in a bar that breathes. */
export const BREATH_AT = 12

/** One bar of the beat's chords, changed a little. The start of the bar always stays. */
export function changeComp(bar: readonly CompHit[], change: CompChange, { style, way, turn }: { style: RapStyle; way: Way; turn: number }): CompHit[] {
  if (change === 'none' || !bar.length) return [...bar]
  const late = bar.filter((h) => h.slot >= 8)
  const early = bar.filter((h) => h.slot < 8)
  if (change === 'breathe') {
    // A bar that already ends early stops one hit sooner, so the stop is still heard.
    return bar.slice(0, Math.max(1, late.length ? early.length : bar.length - 1))
  }
  if (way === 'broken') {
    // The same count, other notes: the end of the bar climbs, or comes back down.
    const ending = (order: number[]) => {
      const from = Math.max(1, bar.length - order.length)
      return bar.map((h, i) => (i < from ? h : { ...h, tones: order[i - from] }))
    }
    const same = (line: CompHit[]) => line.every((h, i) => h.tones === bar[i].tones)
    const orders = change === 'push' ? [[1, 2, 3, 3], [2, 1, 2, 3]] : [[3, 2, 1, 0], [2, 3, 1, 2]]
    return orders.map(ending).find((line) => !same(line)) ?? ending(orders[0])
  }
  const rng = mulberry32(hashString(`change:${change}:${turn}`))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const tones: Tones = way === 'lowHigh' ? 'upper' : bar[bar.length - 1].tones
  const snares = snareSlots(style)
  const kicks = new Set([...style.kicksA, ...style.kicksB])
  // Two steps can be pulled onto one kick. Judge a hit by where it sounds, or the change is lost.
  const sounds = (slot: number) => (way === 'pulse' ? slot : pocketSlot(style, slot))
  const open = [8, 10, 12, 14].filter((s) => way === 'pulse' || !snares.has(s))
    .filter((s, i, all) => all.findIndex((t) => sounds(t) === sounds(s)) === i)
  const clear = open.filter((s) => way === 'pulse' || !kicks.has(s))
  const free = clear.length >= 2 ? clear : open
  if (change === 'push') {
    // One more hit, leaning into the next bar. A bar already full there loses its last one.
    const room = free.filter((s) => s >= 10 && !bar.some((h) => sounds(h.slot) === sounds(s))).pop()
    return room === undefined ? [...bar.slice(0, -1)] : [...bar, { slot: room, tones }].sort((a, b) => a.slot - b.slot)
  }
  const now = [...new Set(late.map((h) => sounds(h.slot)))].join()
  const endings = [[], ...free.map((s) => [s]), ...free.flatMap((a) => free.filter((b) => b > a).map((b) => [a, b]))]
    .filter((slots) => slots.map(sounds).join() !== now && early.length + slots.length > 0)
  return [...early, ...pick(endings).map((slot): CompHit => ({ slot, tones }))]
}

/** The notes of a hit, from the chord's own, low to high. */
export function tonesOf(chord: readonly number[], tones: Tones): number[] {
  if (tones === 'all' || chord.length < 2) return [...chord]
  const upper = chord.slice(1)
  if (tones === 'upper') return upper
  return [tones === 0 ? chord[0] : upper[(tones - 1) % upper.length]]
}

interface PartialHit { time: string; notes: string[]; partial?: boolean }

/**
 * Note length and Density take hits away. Where each hit is only some of the chord, that
 * would take notes out of the harmony, so a hit that stays picks up the notes of the ones
 * lost after it. With one hit left, it is the whole chord.
 * @param chord Every note of the chord, lowest first.
 */
export function keepWholeChord<T extends PartialHit>(written: readonly PartialHit[], left: readonly T[], chord: readonly string[]): T[] {
  const place = (hit: PartialHit) => { const { bar, slot } = placeOf(hit.time); return bar * 16 + slot }
  const stayed = new Set(left.map(place))
  const lost = written.filter((hit) => hit.partial && !stayed.has(place(hit)))
  const holders = left.filter((hit) => hit.partial).sort((a, b) => place(a) - place(b))
  if (!lost.length || !holders.length) return [...left]
  const held = new Map(holders.map((hit) => [hit, new Set(hit.notes)]))
  for (const hit of lost) {
    const holder = holders.filter((h) => place(h) < place(hit)).pop() ?? holders[0]
    hit.notes.forEach((note) => held.get(holder)!.add(note))
  }
  return left.map((hit) => held.has(hit) ? { ...hit, notes: chord.filter((note) => held.get(hit)!.has(note)) } : hit)
}

export const isHeld = (gesture: CompGesture): boolean => gesture === 'sustain' || gesture === 'phrase-end'

export function rapCompBars({ style, gesture, turn, seed }: CompBrief): TwoBars {
  const rng = mulberry32(hashString(`comp:${turn}`))
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(rng() * xs.length)]
  const snares = snareSlots(style)
  if (isHeld(gesture)) return pick(BEDS.filter((bars) => bars.flat().every((s) => !snares.has(s))))
  if (gesture === 'roll') {
    const into = [6, 8, 10, 14].filter((s) => !snares.has(s))
    return [[0, pick(into)], [0, pick(into)]]
  }
  const figures = figuresBetween(style, gesture)
  const first = pick(figures)
  if (rng() < 0.5) return [first, first]
  // An answer starts as the first bar did and ends another way.
  const answers = figures.filter((f) => f[0] === first[0] && f[1] === first[1] && f.join() !== first.join())
  if (!answers.length) return [first, first]
  return [first, answers[Math.floor(mulberry32(hashString(`answer:${turn}:${seed}`))() * answers.length)]]
}
