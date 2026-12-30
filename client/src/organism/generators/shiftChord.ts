/** Below this, notes a third apart blur into a rumble under the bass. */
const CHORD_FLOOR = 36

/** Moves a chord by whole octaves. A note that would fall under the floor is
 *  dropped (the bass has it) while three are left; otherwise it folds back in,
 *  as does one above the instrument. */
export function shiftChord(midis: readonly number[], octaves: number, range: readonly [number, number] | null): number[] {
  if (octaves === 0) return [...midis]
  const floor = Math.max(CHORD_FLOOR, range?.[0] ?? 0)
  const ceiling = Math.max(floor + 11, range?.[1] ?? 127)
  const moved = midis.map((m) => m + octaves * 12)
  const clear = moved.filter((m) => m >= floor)
  const kept = (clear.length >= 3 ? clear : moved).map((m) => {
    let midi = m
    while (midi < floor) midi += 12
    while (midi > ceiling) midi -= 12
    return midi
  })
  return [...new Set(kept)].sort((a, b) => a - b)
}
