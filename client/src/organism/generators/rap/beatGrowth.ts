// Many more beats out of each artist's own book (set 4).
//
// The user, 2026-12-31: "those numbers need to come up a lot". Patterns made by
// dice sound like dice, so nothing here is new material: a beat is the artist's
// own bars, hats and chord moves put together in ways the book did not write out.
import type { DrumFeel, KickPair } from './beatBooks'

const uniqueBy = <T>(items: T[]): T[] => [...new Map(items.map((x) => [JSON.stringify(x), x])).values()]

/** Any first bar with any second bar that answers it: it keeps the 1 and one more hit. */
export function growKicks(written: KickPair[]): KickPair[] {
  const answers = (a: number[], b: number[]) =>
    b.filter((k) => a.includes(k)).length >= 2 && Math.abs(a.length - b.length) <= 2
  // A style whose two bars are always one figure (Jersey club) stays one figure.
  const oneFigure = written.filter(([a, b]) => String(a) === String(b)).length > written.length / 2
  if (oneFigure) return uniqueBy([...written, ...written.flatMap(([a, b]): KickPair[] => [[a, a], [b, b]])])
  return uniqueBy([...written, ...written.flatMap(([a]) => written.filter(([, b]) => answers(a, b)).map(([, b]): KickPair => [a, b]))])
}

const hits = (line: string) => line.length - line.split('.').length + 1
/** The hat before the next bar rings, unless a line already rings somewhere. */
const ringAtTheEnd = (line: string) => (line.length === 16 && !line.includes('o') ? `${line.slice(0, 14)}o.` : line)

/** Hats of two feels, one per bar when they are as busy as each other; then any of
 *  the book's ghost notes, rolls, bass figures and percussion under them. */
export function growFeels(written: DrumFeel[]): DrumFeel[] {
  const own = written.filter((f) => !f.hatBars)
  const lines = written.flatMap((f) => (f.hatBars ? [f] : []))
  const hats: DrumFeel[] = lines.flatMap((a) => lines.flatMap((b) => {
    const [first, second] = [a.hatBars![0], b.hatBars![1]]
    if (Math.abs(hits(first) - hits(second)) > 3) return []
    // The moved backbeat belongs to the second bar it was written for.
    const moved = b.snaresB ? { snaresB: b.snaresB } : {}
    return [{ hatBars: [first, second] as const, ...moved }, { hatBars: [first, ringAtTheEnd(second)] as const, ...moved }]
  }))
  const under = <K extends 'ghostSnares' | 'rollStarts' | 'bassBars' | 'percBar'>(key: K) => {
    const all = uniqueBy(written.flatMap((f) => (f[key] === undefined ? [] : [{ [key]: f[key] } as DrumFeel])))
    return all.length ? all : [{}]
  }
  let grown = [...own, ...hats]
  for (const key of ['ghostSnares', 'rollStarts', 'bassBars', 'percBar'] as const) {
    grown = grown.flatMap((f) => under(key).map((u) => ({ ...f, ...u })))
  }
  return uniqueBy([...written, ...grown])
}

/** Every four-chord loop that only makes moves the artist already makes, the move
 *  back to the top included, and starts where the artist starts. */
export function growChords(written: number[][]): number[][] {
  const next = new Map<number, Set<number>>()
  for (const loop of written) loop.forEach((from, i) => {
    const to = loop[(i + 1) % loop.length]
    next.set(from, (next.get(from) ?? new Set()).add(to))
  })
  const grown: number[][] = []
  const walk = (loop: number[]) => {
    if (loop.length === 4) {
      const [a, b, c, d] = loop
      const isLoop = next.get(d)?.has(a)
      const stands = a === b && b === c && c === d
      const isTwoBars = a === c && b === d // the two-chord loop, written twice
      if (isLoop && !stands && !isTwoBars && loop.includes(0)) grown.push(loop)
      return
    }
    for (const to of next.get(loop[loop.length - 1]) ?? []) walk([...loop, to])
  }
  for (const start of new Set(written.map((l) => l[0]))) walk([start])
  return uniqueBy([...written, ...grown])
}

/** Chord rhythms on the eighths: two to four hits that stay off the backbeat,
 *  come in by the second eighth, and leave half a bar's worth of air somewhere. */
export function compFigures(backbeat: readonly number[]): number[][] {
  const free = [0, 2, 4, 6, 8, 10, 12, 14].filter((s) => !backbeat.includes(s))
  const all: number[][] = [[]]
  for (const s of free) all.push(...all.map((f) => [...f, s]))
  return all.filter((f) => f.length >= 2 && f.length <= 4 && f[0] <= 2
    && Math.max(...f.map((s, i) => (f[i + 1] ?? f[0] + 16) - s)) >= 6)
}
