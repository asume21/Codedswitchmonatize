import { expect, it } from 'vitest';
import { canvasWidthFor, MAX_CANVAS_WIDTH } from '../canvasWidth';

it('never asks the browser for a canvas it would refuse', () => {
  expect(canvasWidthFor(900.4)).toBe(900);
  expect(canvasWidthFor(170 * 112 * 6)).toBe(MAX_CANVAS_WIDTH); // 170 bars, fully zoomed in
  for (const odd of [0, -5, NaN]) expect(canvasWidthFor(odd)).toBe(1);
});
