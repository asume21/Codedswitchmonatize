// The Note length sliders, one for the chords and one for the melody. The middle is the part exactly as written.
// Below it notes are cut short. Above it they ring into the space after them, up to the next
// note but never past the chord they belong to. Chords already fill their gaps, so theirs
// grow by striking less often.
import { placeOf, PULSE } from './utils'

export const DEFAULT_NOTE_LENGTH = 0.5
export const LENGTH_PARTS = ['chord', 'melody'] as const
export type LengthPart = (typeof LENGTH_PARTS)[number]
export type PartLengths = Record<LengthPart, number>
export const AS_WRITTEN: Readonly<PartLengths> = { chord: DEFAULT_NOTE_LENGTH, melody: DEFAULT_NOTE_LENGTH }

/** Saved lengths, each part's own. `both` is the one value kept while they shared a slider. */
export function readLengths(raw: unknown, both?: unknown): PartLengths {
  const given = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const usable = (v: unknown): v is number => typeof v === 'number' && v >= 0 && v <= 1
  const read = (part: LengthPart) => [given[part], both].find(usable) ?? DEFAULT_NOTE_LENGTH
  return { chord: read('chord'), melody: read('melody') }
}

const SHORTEST = 0.3
/** Let go just before the next strike, so the same key can be struck again. In 16ths. */
const LIFT = 0.25

/**
 * @param lengthOf How many 16ths a note lasts.
 * @param barsPerChord Bars before the harmony moves on.
 * @param fewerHits Whether longer also means struck less often.
 */
export function setNoteLength<T extends { time: string; dur: string }>(
  notes: readonly T[], amount: number, lengthOf: (dur: string) => number, barsPerChord: number, fewerHits: boolean,
): T[] {
  const a = Number.isFinite(amount) ? Math.max(0, Math.min(1, amount)) : DEFAULT_NOTE_LENGTH
  if (Math.abs(a - DEFAULT_NOTE_LENGTH) < 0.005) return [...notes]
  const lasting = (note: T, sixteenths: number): T => ({ ...note, dur: `0:0:${Number(sixteenths.toFixed(2))}` })

  if (a < DEFAULT_NOTE_LENGTH) {
    const scale = SHORTEST + (1 - SHORTEST) * (a / DEFAULT_NOTE_LENGTH)
    return notes.map((n) => lasting(n, Math.max(0.5, lengthOf(n.dur) * scale)))
  }

  const more = (a - DEFAULT_NOTE_LENGTH) / (1 - DEFAULT_NOTE_LENGTH)
  const span = 16 * Math.max(1, Math.round(barsPerChord) || 1)
  let placed = notes.map((note) => {
    const { bar, slot } = placeOf(note.time)
    const at = bar * 16 + slot
    return { note, at, slot, chord: Math.floor(at / span) }
  })
  if (fewerHits) {
    const keep = new Set<T>()
    for (const chord of new Set(placed.map((p) => p.chord))) {
      const hits = placed.filter((p) => p.chord === chord)
        .sort((x, y) => PULSE.indexOf(x.slot) - PULSE.indexOf(y.slot) || x.at - y.at)
      for (const p of hits.slice(0, Math.max(1, Math.ceil(hits.length * (1 - more))))) keep.add(p.note)
    }
    placed = placed.filter((p) => keep.has(p.note))
  }
  return placed.map(({ note, at, chord }) => {
    const next = Math.min((chord + 1) * span, ...placed.filter((p) => p.at > at).map((p) => p.at))
    const written = lengthOf(note.dur)
    return lasting(note, written + more * Math.max(0, next - LIFT - at - written))
  })
}
