/**
 * Browsers refuse a canvas past a certain width and show a white box instead:
 * 65,535 px in Chrome and Edge, less in Safari and on phones. Draw at this width
 * and let CSS stretch it to the size on screen.
 */
export const MAX_CANVAS_WIDTH = 16_384;

export function canvasWidthFor(shownWidth: number): number {
  return Math.max(1, Math.min(MAX_CANVAS_WIDTH, Math.round(shownWidth) || 1));
}
