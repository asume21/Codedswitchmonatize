// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { measureMix } from '../measureMix';

const heard = (report: unknown, ok = true) => {
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok, json: async () => report })));
  (window as any).__audioDebug = { startCapture: vi.fn(async () => 'c1') };
};
afterEach(() => { vi.unstubAllGlobals(); delete (window as any).__audioDebug; });

describe('measureMix', () => {
  it('reports what was measured', async () => {
    heard({ peakDb: -2, rmsDb: -13, bandEnergy: { sub: 0.4, bass: 0.6, lowMid: 0.1, highMid: 0.1, high: 0 } });
    expect(await measureMix()).toEqual({ peakLevel: -2, rmsLevel: -13, frequencyData: { bass: 0, mids: expect.closeTo(-20), highs: -60 } });
  });
  it('never makes numbers up: silence, a failed upload and no audio are errors', async () => {
    heard({ peakDb: -90, rmsDb: -100 });
    await expect(measureMix()).rejects.toThrow('Nothing was playing');
    heard({}, false);
    await expect(measureMix()).rejects.toThrow('Could not listen');
    delete (window as any).__audioDebug;
    await expect(measureMix()).rejects.toThrow('Could not listen');
  });
});
