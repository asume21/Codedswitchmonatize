/** How the band's song sections are named and coloured on MIX's timeline. */
const COLORS: Array<[RegExp, string]> = [
  [/^intro/, '#06b6d4'],
  [/^verse/, '#8b5cf6'],
  [/^(build|pre)/, '#f59e0b'],
  [/^(drop|hook|chorus)/, '#ec4899'],
  [/^(break|bridge)/, '#22c55e'],
  [/^(outro|ending)/, '#f97316'],
];

/** "drop, verse, drop2" becomes "Drop 1, Verse, Drop 2": counted in the order they are heard. */
export function nameSections(names: string[]): Array<{ label: string; color: string }> {
  const kinds = names.map((n) => n.toLowerCase().replace(/[\s_-]*\d+$/, '').slice(0, 40) || 'section');
  const seen = new Map<string, number>();
  return kinds.map((kind) => {
    const nth = (seen.get(kind) ?? 0) + 1;
    seen.set(kind, nth);
    const word = kind[0].toUpperCase() + kind.slice(1);
    return {
      label: kinds.filter((k) => k === kind).length > 1 ? `${word} ${nth}` : word,
      color: COLORS.find(([is]) => is.test(kind))?.[1] ?? '#94a3b8',
    };
  });
}
