// Where a held riff changes (loop brief, spec 2026-07-02 section 12.5).
//
// The riff stays the tune for the whole beat, but played bare it ran the same
// two bars ~38 times in a song (measured live 2026-12-25). Bars count from the
// start of the 16: a new ending at 4 and 12, the answer drops out at 8, and it
// climbs at 16. The plan is fixed, so the ear learns where the change comes.
import type { ScheduledNote } from '../types'

export const RIFF_BARS = 2
type Pass = 'plain' | 'newEnding' | 'dropOut' | 'climb'
const FORM: readonly Pass[] = [
  'plain', 'newEnding', 'plain', 'dropOut',
  'plain', 'newEnding', 'plain', 'climb',
]
const BUSY_FORM: readonly Pass[] = [
  'plain', 'newEnding', 'climb', 'dropOut',
  'plain', 'newEnding', 'dropOut', 'climb',
]
export const RIFF_FORM_BARS = FORM.length * RIFF_BARS

/** The Mutation slider picks how many of the changes happen; where they land never moves.
 *  `loops` is the melody evolver's own count: 0 = locked, 4 = the default, 1 = busiest. */
function formFor(loops: number): readonly Pass[] {
  if (loops <= 0) return FORM.map(() => 'plain')
  if (loops <= 2) return BUSY_FORM
  if (loops <= 4) return FORM
  const every = loops <= 7 ? 4 : 8 // passes: bars 8 and 16, or bar 16 alone
  return FORM.map((pass, i) => ((i + 1) % every === 0 ? pass : 'plain'))
}

const barOf = (time: string) => Number(time.split(':')[0])
const slotOf = (time: string) => {
  const [bar, beat, sub] = time.split(':').map(Number)
  return bar * 16 + beat * 4 + sub
}

/** Play a two-bar riff through the 16-bar form. `up` moves a pitch a third up in key. */
export function developRiff<T extends ScheduledNote>(
  riff: readonly T[],
  up: (pitch: string) => string,
  loops = 4,
): T[] {
  if (riff.length === 0) return []
  const answer = riff.filter((n) => barOf(n.time) === 1)
  const lastSlot = Math.max(...riff.map((n) => slotOf(n.time)))
  const isLast = (n: T) => slotOf(n.time) === lastSlot

  return formFor(loops).flatMap((pass, i) => {
    // A riff with no answer has nothing to spare: dropping it would be silence.
    const kept = pass === 'dropOut' && answer.length < riff.length
      ? riff.filter((n) => barOf(n.time) === 0)
      : riff
    return kept.map((n) => {
      const [bar, ...rest] = n.time.split(':')
      const moved = (pass === 'newEnding' && isLast(n)) || (pass === 'climb' && barOf(n.time) === 1)
      return {
        ...n,
        time: [Number(bar) + i * RIFF_BARS, ...rest].join(':'),
        pitch: moved ? up(n.pitch) : n.pitch,
      }
    })
  })
}
