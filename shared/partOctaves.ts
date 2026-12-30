/** How far each part's octave slider goes from where the band puts it (0). The
 *  bass already sits at the bottom of what can be heard, so it only goes up.
 *  Drums play no notes. */
export const PART_OCTAVES = {
  bass: { min: 0, max: 2 },
  chord: { min: -1, max: 1 },
  melody: { min: -2, max: 1 },
  texture: { min: -1, max: 1 },
} as const;

export type OctavePart = keyof typeof PART_OCTAVES;
export type PartOctaves = Record<OctavePart, number>;
export const OCTAVE_PARTS = Object.keys(PART_OCTAVES) as OctavePart[];
export const NORMAL_OCTAVES: Readonly<PartOctaves> = { bass: 0, chord: 0, melody: 0, texture: 0 };

/** A usable whole octave for this part; anything else plays as normal. */
export function readOctave(part: OctavePart, value: unknown): number {
  const { min, max } = PART_OCTAVES[part];
  return Number.isInteger(value) && Number(value) >= min && Number(value) <= max ? Number(value) : 0;
}
