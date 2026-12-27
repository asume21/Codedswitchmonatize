// @vitest-environment jsdom
import { expect, it, vi } from 'vitest';

const { node, speakers } = vi.hoisted(() => ({ node: { connect: vi.fn(), disconnect: vi.fn() }, speakers: {} }));
vi.mock('soundfont-player', () => ({ default: { instrument: vi.fn(async () => ({ play: () => node, stop: vi.fn(), buffers: {} })) } }));
vi.mock('../audioContext', () => ({
  getAudioContext: () => ({ state: 'running', currentTime: 0, destination: speakers, createGain: () => ({ gain: {}, connect: vi.fn() }), createBuffer: () => ({ getChannelData: () => new Float32Array(1) }), sampleRate: 1, resume: vi.fn() }),
}));
vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('offline'))));
import { realisticAudio } from '../realisticAudio';

it('a basic instrument plays into the channel it was given, not past the mixer', async () => {
  const channel = { id: 'channel' } as unknown as AudioNode;
  await realisticAudio.playNote('C', 4, 0.5, 'piano', 0.7, true, channel, 0.1);
  expect(node.disconnect).toHaveBeenCalled();
  expect(node.connect).toHaveBeenCalledWith(channel);
});
