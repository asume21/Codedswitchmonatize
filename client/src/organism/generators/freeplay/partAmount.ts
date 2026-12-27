// The Density slider for the bass, chords and lead. Like the hats (hatAmount.ts), a part is
// exactly as written at the slider's default. Below it the weakest notes leave first; above
// it, notes already in the part are struck again in its gaps. It never invents a pitch.
import * as Tone from 'tone'
import { DEFAULT_HAT_AMOUNT } from './hatAmount'
import { placeOf, PULSE } from './utils'

/** Eighths that push toward the next beat, most useful first. Swing never moves an eighth. */
const PUSHES = [6, 14, 10, 2, 12, 4]
const ADDED_PER_BAR = 3
const ADDED_LEVEL = 0.7

/** How long a written duration is in 16ths, at any tempo. */
export function sixteenthsOf(dur: string): number {
  try {
    return Tone.Time(dur).toTicks() / (Tone.getTransport().PPQ / 4)
  } catch {
    return 1
  }
}

interface PartNote { time: string; dur: string; vel: number; slideSemitones?: number; flourish?: boolean }

/**
 * @param lengthOf How many 16ths a note lasts.
 * @param overHeld Whether a held note may be struck again. A sung lead only fills its rests.
 */
export function setPartAmount<T extends PartNote>(
  notes: readonly T[], amount: number, lengthOf: (dur: string) => number, overHeld: boolean,
): T[] {
  const a = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : DEFAULT_HAT_AMOUNT
  if (Math.abs(a - DEFAULT_HAT_AMOUNT) < 0.005) return [...notes]

  const placed = notes.map((note) => {
    const { bar, slot } = placeOf(note.time)
    return { note, bar, slot, at: bar * 16 + slot }
  })
  const bars = [...new Set(placed.map((p) => p.bar))]

  if (a < DEFAULT_HAT_AMOUNT) {
    const keep = new Set<T>()
    for (const bar of bars) {
      const inBar = placed.filter((p) => p.bar === bar).sort((x, y) => PULSE.indexOf(x.slot) - PULSE.indexOf(y.slot))
      // Never silent: a bar with notes keeps the one that holds it together.
      const count = Math.max(1, Math.ceil(inBar.length * (a / DEFAULT_HAT_AMOUNT)))
      for (const p of inBar.slice(0, count)) keep.add(p.note)
    }
    return notes.filter((n) => keep.has(n))
  }

  const taken = new Set(placed.map((p) => p.at))
  const free = (at: number) => !taken.has(at - 1) && !taken.has(at) && !taken.has(at + 1)
  const cut = new Map<T, number>()
  const added: T[] = []
  const wanted = Math.round(ADDED_PER_BAR * ((a - DEFAULT_HAT_AMOUNT) / (1 - DEFAULT_HAT_AMOUNT)))
  for (const bar of bars) {
    let count = 0
    for (const slot of PUSHES) {
      if (count === wanted) break
      const at = bar * 16 + slot
      if (!free(at)) continue
      const before = placed.filter((p) => p.at < at).sort((x, y) => y.at - x.at)[0]
      if (!before || before.note.slideSemitones) continue // a slide is one gesture
      const held = before.at + lengthOf(before.note.dur) > at + 0.01
      if (held && !overHeld) continue
      if (held) cut.set(before.note, Math.min(cut.get(before.note) ?? Infinity, at - before.at))
      added.push({
        ...before.note, time: `${bar}:${Math.floor(slot / 4)}:${slot % 4}`, dur: '0:0:2', vel: before.note.vel * ADDED_LEVEL,
        ...(before.note.flourish ? { flourish: false } : {}),
      })
      taken.add(at)
      count++
    }
  }
  return [...notes.map((n) => (cut.has(n) ? { ...n, dur: `0:0:${cut.get(n)}` } : n)), ...added]
}
