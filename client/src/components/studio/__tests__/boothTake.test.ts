// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const decode = vi.hoisted(() => vi.fn());
vi.mock('@/lib/audioContext', () => ({ getAudioContext: () => ({ decodeAudioData: decode }), resumeAudioContext: async () => {} }));

import { setTakeOwner, swapTakeRowsForTest, type TakeRow } from '@/lib/takeVault';
import { makeVocalTake, peakLabel } from '../boothTake';
import { clearBoothTakes, useBoothTakes } from '../boothTakesStore';

const sound = (...channels: number[]) => ({
  duration: 2,
  numberOfChannels: channels.length,
  getChannelData: (c: number) => new Float32Array(4000).fill(channels[c]),
});
const recording = () => Object.assign(new Blob(['x']), { arrayBuffer: async () => new ArrayBuffer(1) });

beforeEach(() => { decode.mockReset(); URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {}; });

describe("a take's peak", () => {
  it('is its loudest side: a voice only on the right is not silence', async () => {
    decode.mockResolvedValue(sound(0, 0.5));
    const take = await makeVocalTake(recording(), 2000);
    expect(take.peakDb).toBeCloseTo(-6.02, 1);
    expect(Math.max(...take.waveformPoints)).toBeCloseTo(0.5);
    expect(peakLabel(take)).toBe('-6 dB');
  });

  it('says silence in words, and never calls an unread recording silent', async () => {
    decode.mockResolvedValue(sound(0));
    expect(peakLabel(await makeVocalTake(recording(), 2000))).toBe('No sound');
    decode.mockRejectedValue(new Error('cannot read'));
    expect(peakLabel(await makeVocalTake(recording(), 2000))).toBe('--');
  });

  it('is measured when a kept take never was', async () => {
    decode.mockResolvedValue(sound(0.5));
    const row: TakeRow = {
      id: 'ann/booth:t/1', owner: 'ann', shelf: 'booth:t', savedAt: 1, bytes: 1,
      value: { id: '1', name: 'Take', blob: recording(), durationMs: 2000, waveformPoints: [], peakDb: -Infinity },
    };
    swapTakeRowsForTest({ all: async () => [row], put: async () => {}, remove: async () => {} });
    clearBoothTakes();
    setTakeOwner('ann');
    const { result } = renderHook(() => useBoothTakes('t'));
    await waitFor(() => expect(result.current[0][0]?.peakDb).toBeCloseTo(-6.02, 1));
    expect(result.current[0][0].waveformPoints).toHaveLength(400);
  });
});
