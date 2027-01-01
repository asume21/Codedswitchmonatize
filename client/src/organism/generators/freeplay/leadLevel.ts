// The Lead slider. Every level is the same riff: less of it, all of it, or more made of it.
// It never writes a new tune, so moving it back gives back what was there.
import { LEAD_DEEP, LEAD_FULL, LEAD_OFF, LEAD_TOUCHES } from '../../../../../shared/leadLevel'
import { placeOf, PULSE } from './utils'

interface LeadNote { time: string; dur: string; note: string; vel: number; art?: string; flourish?: boolean }
/** `under` is the lead note a harmony note was written for. */
export type Harmonised<T> = T & { under?: string }

const TOUCH_BARS = 2
const HARMONY_LEVEL = 0.55
/** A note this long (in 16ths) is held: it gets the slide and the harmony. */
const HELD = 3
const LONGEST_HOLD = 8
/** Let go just before the next strike. In 16ths. */
const LIFT = 0.25

const atOf = (time: string) => { const { bar, slot } = placeOf(time); return bar * 16 + slot }

/** How often the riff changes (see riffForm). Mutation at 0 still means: never. */
export function riffLoopsFor(level: number, loops: number): number {
  if (level < LEAD_FULL) return 0
  return level === LEAD_DEEP && loops > 0 ? Math.min(loops, 2) : loops
}

/** Off plays nothing. Touches keeps the strongest note and the last one of every two bars. */
export function thinLead<T extends LeadNote>(notes: readonly T[], level: number): T[] {
  if (level === LEAD_OFF) return []
  if (level !== LEAD_TOUCHES) return [...notes]
  const keep = new Set<number>()
  const places = [...new Set(notes.map((n) => atOf(n.time)))].sort((a, b) => a - b)
  const spans = new Set(places.map((at) => Math.floor(at / (16 * TOUCH_BARS))))
  for (const span of spans) {
    const inSpan = places.filter((at) => Math.floor(at / (16 * TOUCH_BARS)) === span)
    keep.add([...inSpan].sort((a, b) => PULSE.indexOf(a % 16) - PULSE.indexOf(b % 16) || a - b)[0])
    keep.add(inSpan[inSpan.length - 1])
  }
  return notes.filter((n) => keep.has(atOf(n.time))) // octave layers share a place and stay together
}

/** Deep: a note with room after it rings on, and is slid into; the last bar climbs once more. */
export function deepenLead<T extends LeadNote>(
  notes: readonly T[], lengthOf: (dur: string) => number, loopBars: number,
  options: { slides: boolean; climb: ((pitch: string) => string) | null },
): T[] {
  const places = notes.map((n) => atOf(n.time))
  return notes.map((n, i) => {
    const room = Math.min(loopBars * 16, ...places.filter((at) => at > places[i])) - LIFT - places[i]
    const written = lengthOf(n.dur)
    const lasts = Math.max(written, Math.min(room, LONGEST_HOLD))
    const held = lasts >= HELD
    const climbs = options.climb !== null && placeOf(n.time).bar === loopBars - 1
    return {
      ...n,
      ...(lasts > written ? { dur: `0:0:${Number(lasts.toFixed(2))}` } : {}),
      ...(climbs ? { note: options.climb!(n.note) } : {}),
      ...(held && options.slides ? { art: 'grace-flick' } : {}),
    }
  })
}

/** Deep: a quieter second voice below the held notes. */
export function harmoniseLead<T extends LeadNote>(
  notes: readonly T[], lengthOf: (dur: string) => number, below: (pitch: string) => string,
): Harmonised<T>[] {
  return notes.flatMap((n): Harmonised<T>[] => {
    if (lengthOf(n.dur) < HELD) return [n]
    const note = below(n.note)
    if (note === n.note) return [n]
    return [n, { ...n, note, vel: n.vel * HARMONY_LEVEL, art: 'none', flourish: false, under: n.note }]
  })
}
