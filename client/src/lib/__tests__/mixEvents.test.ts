import { afterEach, expect, it, vi } from 'vitest';
import { holdForMix, replayForMix } from '../mixEvents';

afterEach(() => vi.unstubAllGlobals());

it('replays the latest request of each kind once', () => {
  const dispatchEvent = vi.fn();
  vi.stubGlobal('window', { dispatchEvent });
  holdForMix(new CustomEvent('navigateToTab', { detail: 'lyrics' }));
  holdForMix(new CustomEvent('navigateToTab', { detail: 'mixer' }));
  holdForMix(new CustomEvent('studio:focusTrack', { detail: { trackId: 'a' } }));
  replayForMix();
  replayForMix();
  expect(dispatchEvent.mock.calls.map(([e]) => [e.type, e.detail])).toEqual([
    ['navigateToTab', 'mixer'], ['studio:focusTrack', { trackId: 'a' }],
  ]);
});
