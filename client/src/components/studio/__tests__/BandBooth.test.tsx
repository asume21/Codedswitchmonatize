// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  band: {
    isRunning: true, isRecording: false, recordingMic: null, sharedPostUrls: {} as Record<string, string>, stop: vi.fn(),
    startRecording: vi.fn(async () => {}), stopRecording: vi.fn(async () => null), downloadSession: vi.fn(), shareSession: vi.fn(async () => null),
  },
  startFix: vi.fn(), wake: vi.fn(async () => {}), send: vi.fn(async () => 'your voice'), toast: vi.fn(),
}));
vi.mock('@/features/organism/live/liveSession', () => ({ useLiveWake: () => h.wake, getLiveSettings: () => ({ mode: 'heat', style: 'x', bpm: 90 }) }));
vi.mock('@/features/organism/live/sendTakeToMix', () => ({ sendTakeToMix: h.send }));
vi.mock('@/features/organism/GlobalOrganismWrapper', () => ({ useOrganismSafe: () => h.band }));
vi.mock('@/lib/takeFix', async (real) => ({ ...(await real<typeof import('@/lib/takeFix')>()), startTakeFix: h.startFix }));
vi.mock('@/hooks/use-toast', () => ({ toast: h.toast, useToast: () => ({ toast: h.toast }) }));
vi.mock('@/lib/audioContext', () => ({ getAudioContext: () => ({ decodeAudioData: async () => { throw new Error('no audio here'); } }) }));
vi.mock('@/lib/micLeak', () => ({ openLiveMic: vi.fn(), hearsTheBeat: () => false, onMicLeak: () => () => {}, matchSound: vi.fn() }));
vi.mock('@/lib/micMonitor', () => ({ startMicMonitor: vi.fn(), stopMicMonitor: vi.fn() }));

import { BandBooth, useBoothTakes } from '../BandBooth';
import { keepBandTake } from '../boothTake';
import { clearBoothTakes } from '../boothTakesStore';
import { setHasAccount, useAccountGate } from '@/lib/accountGate';
import { handOverTakes, setTakeOwner, swapTakeRowsForTest, takeTicket } from '@/lib/takeVault';

const voice = new Blob(['voice']);
const beat = new Blob(['beat']);
const keep = (r: { vocalBlob?: Blob; beatBlob?: Blob; voiceHasBeat?: boolean }, ticket = takeTicket()) =>
  act(() => keepBandTake({ vocalBlob: null, beatBlob: null, durationMs: 1000, sessionId: 's1', ...r } as any, ticket));

let play: ReturnType<typeof vi.spyOn>;
let pause: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  swapTakeRowsForTest({ all: async () => [], put: async () => {}, remove: async () => {} });
  setTakeOwner('ann');
  clearBoothTakes();
  useBoothTakes.setState({ beatOnly: false });
  setHasAccount(true);
  Object.assign(h.band, { isRunning: true, isRecording: false });
  vi.clearAllMocks();
  URL.createObjectURL = vi.fn((b: Blob) => (b === voice ? 'blob:voice' : 'blob:beat'));
  URL.revokeObjectURL = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => null) as any;
  play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined) as any;
  pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {}) as any;
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the booth plays every recording of the band', () => {
  it.each([
    ['a voice', { vocalBlob: voice, beatBlob: beat }, 'Voice only', 'blob:voice'],
    ['a mixer with both', { vocalBlob: voice, beatBlob: beat, voiceHasBeat: true }, 'Voice and beat', 'blob:voice'],
    ['a beat with no voice', { beatBlob: beat }, 'Beat only', 'blob:beat'],
  ])('%s, one sound at a time, and says what it holds', async (_name, recording, label, url) => {
    await keep(recording); // before the booth is even on screen
    render(<BandBooth bpm={90} />);
    expect(screen.getByText(new RegExp(`${label} ·`))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Play take 1' }));
    expect(h.band.stop).toHaveBeenCalledTimes(1);
    expect(play).toHaveBeenCalledTimes(1);
    expect((play.mock.contexts[0] as HTMLAudioElement).src).toBe(url);
    fireEvent.click(screen.getByRole('button', { name: 'Pause take 1' }));
    expect(h.band.stop).toHaveBeenCalledTimes(1); // pausing a take leaves the band alone
    expect(screen.getByRole('button', { name: 'Play take 1' })).toBeTruthy();
  });

  it('Record wakes the band before it records, and the same button stops it', async () => {
    const { rerender } = render(<BandBooth bpm={90} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record' })); });
    expect(h.wake.mock.invocationCallOrder[0]).toBeLessThan(h.band.startRecording.mock.invocationCallOrder[0]);
    h.band.isRecording = true;
    rerender(<BandBooth bpm={90} />);
    expect(screen.getByText('0:00')).toBeTruthy();
    expect(screen.getByText('Mic off. Only the beat is being recorded.')).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Stop recording' })); });
    expect(h.band.stopRecording).toHaveBeenCalledTimes(1);
    expect(h.band.startRecording).toHaveBeenCalledTimes(1);
  });

  it('Beat only leaves the mic off, also when the booth is rebuilt before Record', async () => {
    const { unmount } = render(<BandBooth bpm={90} />);
    fireEvent.click(screen.getByRole('radio', { name: 'Beat only, mic off' }));
    unmount();
    render(<BandBooth bpm={90} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record' })); });
    expect(h.band.startRecording).toHaveBeenLastCalledWith(null);
    fireEvent.click(screen.getByRole('radio', { name: 'Voice and beat' }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Record' })); });
    expect(h.band.startRecording).toHaveBeenLastCalledWith(undefined);
  });

  it('every take sends, downloads and shares its own beat, voice and MIDI, not the newest one', async () => {
    const first = { durationMs: 1000, sessionId: 's1', vocalBlob: voice, beatBlob: beat, midiBlob: new Blob(['midi']), lyrics: 'bars', band: { title: 'HEAT' } };
    await keep(first as any);
    await keep({ ...first, sessionId: 's2' } as any);
    h.band.sharedPostUrls = { s1: '/p/1' };
    render(<BandBooth bpm={90} />);
    const oldest = <T extends HTMLElement>(all: T[]) => all[all.length - 1];
    await act(async () => { fireEvent.click(oldest(screen.getAllByRole('button', { name: '+ MIX' }))); });
    expect(h.send).toHaveBeenCalledWith(first);
    fireEvent.click(screen.getByRole('button', { name: 'Download take 1' }));
    expect(h.band.downloadSession).toHaveBeenLastCalledWith(first);
    fireEvent.click(oldest(screen.getAllByRole('button', { name: 'Export MIDI' })));
    expect(h.band.downloadSession).toHaveBeenLastCalledWith({ ...first, beatBlob: null, vocalBlob: null, lyrics: null });
    fireEvent.click(oldest(screen.getAllByRole('button', { name: 'Share' })));
    expect(h.band.shareSession).toHaveBeenCalledWith('HEAT', first);
    expect(screen.getAllByRole('link', { name: 'Shared link' })).toHaveLength(1);
  });

  it('a guest who shares is asked for the free account, and nothing is sent', async () => {
    setHasAccount(false);
    await keep({ vocalBlob: voice, beatBlob: beat });
    render(<BandBooth bpm={90} />);
    fireEvent.click(screen.getByRole('button', { name: 'Share' }));
    expect(useAccountGate.getState().wanted).toBeTruthy();
    expect(h.band.shareSession).not.toHaveBeenCalled();
  });

  it('Fix from here starts at the playhead, Record ends it, and both takes are kept', async () => {
    await keep({ vocalBlob: voice, beatBlob: beat });
    let settle!: (s: unknown) => void;
    const fix = { mic: null, startsIn: () => 3, finish: vi.fn(), cancel: vi.fn(), done: new Promise((r) => { settle = r; }) };
    h.startFix.mockResolvedValue(fix);
    render(<BandBooth bpm={90} />);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Place in take 1' }), { key: 'End' });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Fix from here' })); });
    expect(h.startFix).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's1' }), 1);
    expect(h.band.stop).toHaveBeenCalled();
    expect(screen.getByText('Listen. You start in 3')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(fix.finish).toHaveBeenCalledTimes(1);
    expect(h.band.startRecording).not.toHaveBeenCalled();
    await act(async () => { settle({ sessionId: 's2', vocalBlob: voice, beatBlob: beat, durationMs: 1000, fixedAtMs: 500 }); });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Play take 2' })).toBeTruthy());
    expect(screen.getByRole('button', { name: 'Play take 1' })).toBeTruthy();
    expect(screen.getByText(/Fixed from 0:00.50/)).toBeTruthy();
  });

  it('a fix is not offered without a voice and its beat, and is dropped when someone else signs in', async () => {
    await keep({ beatBlob: beat });
    render(<BandBooth bpm={90} />);
    expect(screen.queryByRole('button', { name: 'Fix from here' })).toBeNull();
    await keep({ vocalBlob: voice, beatBlob: beat });
    const fix = { mic: null, startsIn: () => 3, finish: vi.fn(), cancel: vi.fn(), done: new Promise(() => {}) };
    h.startFix.mockResolvedValue(fix);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Fix from here' })); });
    act(() => { handOverTakes('bob'); setTakeOwner('bob'); });
    expect(fix.cancel).toHaveBeenCalled();
  });

  it('goes quiet when Record is pressed, and cannot be started into the recording', async () => {
    await keep({ vocalBlob: voice });
    const { rerender } = render(<BandBooth bpm={90} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play take 1' }));
    h.band.isRecording = true;
    rerender(<BandBooth bpm={90} />);
    expect(pause).toHaveBeenCalled();
    expect((screen.getByRole('button', { name: 'Play take 1' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a press on the waveform moves the playhead, and Play goes on from there', async () => {
    await keep({ vocalBlob: voice });
    render(<BandBooth bpm={90} />);
    const place = screen.getByRole('slider', { name: 'Place in take 1' });
    place.getBoundingClientRect = () => ({ left: 100, width: 200 }) as DOMRect;
    const press = new MouseEvent('pointerdown', { bubbles: true, clientX: 200 });
    fireEvent(place, press);
    expect(place.getAttribute('aria-valuetext')).toBe('0:00.5 of 0:01.0');
    expect(screen.getByTestId('playhead').style.left).toBe('50%');
    fireEvent.click(screen.getByRole('button', { name: 'Play take 1' }));
    const audio = play.mock.contexts[0] as HTMLAudioElement;
    expect(audio.currentTime).toBeCloseTo(0.5);
    fireEvent.keyDown(place, { key: 'Home' });
    expect(audio.currentTime).toBe(0);
  });

  it('says so when a take will not play', async () => {
    play.mockRejectedValue(new Error('broken') as never);
    await keep({ vocalBlob: voice });
    render(<BandBooth bpm={90} />);
    fireEvent.click(screen.getByRole('button', { name: 'Play take 1' }));
    await waitFor(() => expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'This take would not play' })));
    expect(screen.getByRole('button', { name: 'Play take 1' })).toBeTruthy();
  });

  it("nothing recorded is no take, and another person's recording never shows", async () => {
    await keep({});
    expect(h.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Nothing was recorded' }));
    const anns = takeTicket();
    handOverTakes('bob');
    setTakeOwner('bob');
    await keep({ vocalBlob: voice }, anns);
    render(<BandBooth bpm={90} />);
    expect(screen.queryByRole('button', { name: /^Play take/ })).toBeNull();
  });
});
