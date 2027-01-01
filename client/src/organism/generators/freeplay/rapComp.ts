// The chord rhythm of a rap beat from set 5: two bars, the same every time round.
//
// Counted 2027-01-01 over 360 new beats: behind a lead, two beats in three held one
// chord from the 1, and as the hook three rhythms made up a third of them. The
// figures were there, but holding the chord ignored them and dodging the kick
// folded many into one. Here a beat only draws figures that already fit its kicks,
// and a held chord has figures of its own.
import { compFigures } from '../rap/beatGrowth'
import { snareSlots, type RapStyle } from '../rap/rapStyles'
import type { CompGesture } from './types'
import { hashString, mulberry32 } from './utils'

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
