/** The studio's master volume. Starting the band restores it, so it must have one home. */
import * as Tone from 'tone';

let level = 1;

/** Put the output at the volume the player chose; nothing else may leave it silent. */
export function restoreOutputLevel(): void {
  // Ask each time: Tone's `Destination` constant belongs to the context we replaced.
  Tone.getDestination().volume.value = level === 0 ? -Infinity : 20 * Math.log10(level);
}

/** 1 is full level, 0 is silence. */
export function setOutputLevel(level01: number): void {
  if (!Number.isFinite(level01)) return;
  level = Math.max(0, Math.min(1, level01));
  restoreOutputLevel();
}

export const getOutputLevel = (): number => level;
