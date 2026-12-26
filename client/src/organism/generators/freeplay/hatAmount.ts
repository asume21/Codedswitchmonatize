// The Density slider: how many hi-hats play. The beat as written sits at the
// slider's default, so opening the app never changes it. Hats leave and arrive
// in a fixed order, so the same slider spot always gives the same pattern.
import { DrumInstrument, type DrumHit } from '../types'
import { swungTime } from './utils'

export const DEFAULT_HAT_AMOUNT = 0.6

/** Slots of a bar by how much they hold the beat: quarters, 8ths, then 16ths. */
const PULSE = [0, 8, 4, 12, 2, 10, 6, 14, 3, 11, 7, 15, 1, 9, 5, 13]
/** Where hats double into a roll once every 16th is full: the ends of a phrase first. */
const ROLLS = [15, 7, 14, 6]
/** Quieter than the written hats, and under the level that reads as an open hat. */
const ADDED_LEVEL = 0.7
const ADDED_MAX = 0.4

const placeOf = (time: string) => {
  const [bar, beat, sub] = time.split(':').map(Number)
  return { bar: bar || 0, slot: Math.min(15, Math.floor((beat || 0) * 4 + (sub || 0))) }
}

/** Halfway from a slot to the next one, wherever swing has put them both. */
const rollTime = (bar: number, slot: number, swing: number) => {
  const sub = slot % 4
  return `${bar}:${Math.floor(slot / 4)}:${(sub + (1 + swing) / 2).toFixed(2)}`
}

export function setHatAmount(hits: readonly DrumHit[], amount: number, swing: number): DrumHit[] {
  const a = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : DEFAULT_HAT_AMOUNT
  if (Math.abs(a - DEFAULT_HAT_AMOUNT) < 0.005) return [...hits]

  const bars = new Map<number, Array<{ hit: DrumHit; rank: number }>>()
  const taken = new Set<string>()
  const doubled = new Set<string>()
  for (const hit of hits) {
    if (hit.instrument !== DrumInstrument.Hat) continue
    const { bar, slot } = placeOf(hit.time)
    const key = `${bar}:${slot}`
    // A second hat in one slot is part of a roll: decoration, so it goes first.
    if (taken.has(key)) doubled.add(key)
    const rank = PULSE.indexOf(slot) + (taken.has(key) ? 16 : 0)
    taken.add(key)
    bars.set(bar, [...(bars.get(bar) ?? []), { hit, rank }])
  }

  if (a < DEFAULT_HAT_AMOUNT) {
    const keep = new Set<DrumHit>()
    for (const hats of bars.values()) {
      const count = Math.ceil(hats.length * (a / DEFAULT_HAT_AMOUNT))
      for (const h of [...hats].sort((x, y) => x.rank - y.rank).slice(0, count)) keep.add(h.hit)
    }
    return hits.filter((h) => h.instrument !== DrumInstrument.Hat || keep.has(h))
  }

  // A bar written without hats is a drop-out, so it stays empty.
  const added: DrumHit[] = []
  for (const [bar, hats] of bars) {
    const free = PULSE.filter((slot) => !taken.has(`${bar}:${slot}`))
    const rolls = ROLLS.filter((slot) => !doubled.has(`${bar}:${slot}`))
    const places = [
      ...free.map((slot) => swungTime(bar, slot, swing)),
      ...rolls.map((slot) => rollTime(bar, slot, swing)),
    ]
    const count = Math.round(places.length * ((a - DEFAULT_HAT_AMOUNT) / (1 - DEFAULT_HAT_AMOUNT)))
    const written = hats.reduce((sum, h) => sum + h.hit.velocity, 0) / hats.length
    const velocity = Math.min(ADDED_MAX, written * ADDED_LEVEL)
    for (const time of places.slice(0, count)) {
      added.push({ instrument: DrumInstrument.Hat, time, velocity, open: false })
    }
  }
  return [...hits, ...added]
}
