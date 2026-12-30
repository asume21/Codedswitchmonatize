// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_TAKES, dropTakes, eraseOtherTakes, keepTake, readTakes, setTakeOwner, swapTakeRowsForTest, takeOwner, takeTicket, ticketIsMine, type TakeRow,
} from '../takeVault';
import { GUEST_CLIENT_STATE_OWNER as GUEST, bindClientStateToUser, clearStateOnSignOut } from '../clientStateOwner';
import { addBoothTake, clearBoothTakes, readSession, readVocalTake, useBoothTakes } from '@/components/studio/boothTakesStore';
import { subscribeRecording, startRecording, stopRecording, type RecordingTake } from '../recordingEngine';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../audioContext', () => ({ getAudioContext: () => ({ sampleRate: 48000 }), resumeAudioContext: async () => {} }));
const micStop = vi.hoisted(() => vi.fn());
vi.mock('../micLeak', () => ({ openLiveMic: async () => ({ getTracks: () => [{ stop: micStop }] }) }));

let table: Map<string, TakeRow>;
const everything = () => JSON.stringify([...table.values()]);

beforeEach(() => {
  table = new Map();
  swapTakeRowsForTest({
    all: async () => [...table.values()],
    put: async (row) => { table.set(row.id, row); },
    remove: async (ids) => { ids.forEach((id) => table.delete(id)); },
  });
  localStorage.clear();
});

describe('recordings kept in the browser', () => {
  it('come back in the order they were made, and can be deleted', async () => {
    setTakeOwner('ann');
    await keepTake('booth', '1', { id: '1' });
    await keepTake('booth', '2', { id: '2' });
    await keepTake('other', '3', { id: '3' });
    expect(await readTakes('booth')).toEqual([{ id: '1' }, { id: '2' }]);
    dropTakes('booth', ['1']);
    expect(await readTakes('booth')).toEqual([{ id: '2' }]);
  });

  it('are never read by another account, and are erased when it signs in', async () => {
    bindClientStateToUser('ann');
    await keepTake('booth', '1', { voice: 'ann-secret' });
    bindClientStateToUser(null); // her login expired
    expect(await readTakes('booth')).toEqual([]);
    expect(everything()).toContain('ann-secret');
    bindClientStateToUser('ann');
    expect(await readTakes('booth')).toEqual([{ voice: 'ann-secret' }]);
    bindClientStateToUser('bob');
    expect(await readTakes('booth')).toEqual([]);
    expect(everything()).not.toContain('ann-secret');
  });

  it('are erased by Sign out, even one still being saved', async () => {
    bindClientStateToUser('ann');
    const saving = keepTake('booth', '1', { voice: 'ann-secret' });
    clearStateOnSignOut();
    await saving;
    bindClientStateToUser(null);
    await readTakes('booth');
    expect(table.size).toBe(0);
  });

  it("a guest's take goes with them into their account, and can still be deleted", async () => {
    bindClientStateToUser(null);
    expect(takeOwner()).toBe(GUEST);
    await keepTake('booth', '1', { id: '1' });
    bindClientStateToUser('bob');
    expect(await readTakes('booth')).toEqual([{ id: '1' }]);
    dropTakes('booth', ['1']);
    await eraseOtherTakes('bob');
    expect(table.size).toBe(0);
  });

  it('are limited in number, oldest out first', async () => {
    setTakeOwner('ann');
    for (let i = 0; i < MAX_TAKES + 3; i++) {
      await keepTake('booth', String(i), i);
      [...table.values()].at(-1)!.savedAt = i;
    }
    expect((await readTakes('booth')).length).toBe(MAX_TAKES);
    expect(await readTakes('booth')).not.toContain(0);
  });

  it('say so when the browser cannot keep one', async () => {
    swapTakeRowsForTest({ all: async () => [], put: () => Promise.reject(new Error('full')), remove: async () => {} });
    setTakeOwner('ann');
    expect(await keepTake('booth', '1', {})).toBe(false);
    expect(await readTakes('booth')).toEqual([]);
  });

  it('damaged rows are skipped', () => {
    for (const bad of [null, 'x', {}, { id: 1, blob: 'no' }, { id: 'a', blob: { size: 9 } }]) expect(readVocalTake(bad)).toBeNull();
    for (const bad of [null, {}, { sessionId: 's', beatBlob: '<script>' }]) expect(readSession(bad)).toBeNull();
    expect(readSession({ sessionId: 's', beatBlob: new Blob(['b']), vocalBlob: 7 })?.vocalBlob).toBeNull();
  });
});

describe('a band take', () => {
  const voice = new Blob(['voice']);
  const beat = new Blob(['beat!']);
  const session = { sessionId: 's1', createdAt: 1, durationMs: 9, dna: null, midiBlob: null, lyrics: null, vocalBlob: voice, beatBlob: beat };
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    clearBoothTakes();
    setTakeOwner('ann');
  });
  afterEach(() => { clearBoothTakes(); vi.unstubAllGlobals(); });

  it('is kept with its beat, the voice stored once, and comes back whole', async () => {
    addBoothTake('t', { id: '1', name: 'T', blob: voice, url: 'blob:x', durationMs: 9, createdAt: 1, waveformPoints: [], latencyOffsetMs: 0, peakDb: 0, session }, takeTicket());
    const [row] = await readTakes('booth:t');
    expect(row).not.toHaveProperty('blob');
    expect([...table.values()][0].bytes).toBe(voice.size + beat.size);
    const back = readVocalTake(row)!;
    expect(back.blob).toBe(voice);
    expect(back.session?.beatBlob).toBe(beat);
  });

  it("from before 12-30 gets its beat back from the old shelf, once", async () => {
    await keepTake('booth:make-vocal-booth', 'a', { id: 'a', name: 'A', blob: voice, sessionId: 's1', waveformPoints: [1] });
    await keepTake('last-take', 's1', session);
    const { result } = renderHook(() => useBoothTakes('make-vocal-booth'));
    await waitFor(() => expect(result.current[0]).toHaveLength(1));
    expect(result.current[0][0]).toMatchObject({ id: 'a', waveformPoints: [1], session: { sessionId: 's1' } });
    expect(await readTakes('last-take')).toEqual([]);
  });
});

describe('a recording still finishing when the account changes', () => {
  const take = (id: string) => ({ id, name: id, blob: new Blob(['ann-secret']), url: 'blob:x', durationMs: 1, createdAt: 1, waveformPoints: [] }) as unknown as Parameters<typeof addBoothTake>[1];
  beforeEach(() => {
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:x', revokeObjectURL: () => {} }));
    clearBoothTakes();
  });
  afterEach(() => { clearBoothTakes(); vi.unstubAllGlobals(); });

  it('is never shown to or saved for the next person', async () => {
    bindClientStateToUser('ann');
    const ticket = takeTicket();
    bindClientStateToUser('bob');
    expect(addBoothTake('t', take('1'), ticket)).toBeNull();
    await readTakes('booth:t');
    expect(table.size).toBe(0);
    expect(addBoothTake('t', take('2'), takeTicket())?.map((t) => t.id)).toEqual(['2']);
  });

  it('is dropped after Sign out, even if the same person signs back in', async () => {
    bindClientStateToUser('ann');
    const ticket = takeTicket();
    clearStateOnSignOut();
    bindClientStateToUser(null);
    expect(addBoothTake('t', take('1'), ticket)).toBeNull();
    bindClientStateToUser('ann');
    expect(ticketIsMine(ticket)).toBe(false);
    await readTakes('booth:t');
    expect(table.size).toBe(0);
  });

  it('waits for its owner when the login only expired', async () => {
    bindClientStateToUser('ann');
    const ticket = takeTicket();
    bindClientStateToUser(null);
    expect(addBoothTake('t', take('1'), ticket)).toBeNull();
    expect(await readTakes('booth:t')).toEqual([]);
    bindClientStateToUser('ann');
    expect(await readTakes('booth:t')).toHaveLength(1);
  });

  it("follows a guest into the account they sign in to, and nobody else's", async () => {
    bindClientStateToUser(null);
    const ticket = takeTicket();
    bindClientStateToUser('bob');
    expect(addBoothTake('t', take('1'), ticket)).toHaveLength(1);
    expect(await readTakes('booth:t')).toHaveLength(1);
    bindClientStateToUser('cat');
    expect(ticketIsMine(ticket)).toBe(false);
  });

  it('in the MIX recording window is dropped too, with every earlier take', async () => {
    const recorders: { onstop?: () => void; ondataavailable?: (e: { data: Blob }) => void }[] = [];
    vi.stubGlobal('MediaRecorder', class {
      static isTypeSupported = () => true;
      state = 'recording'; mimeType = 'audio/webm';
      constructor() { recorders.push(this as never); }
      start() {}
      stop() { this.state = 'inactive'; } // the browser reports the end later
    });
    let seen: RecordingTake[] = [];
    const off = subscribeRecording((s) => { seen = s.takes; });
    const finish = (n: number) => { recorders[n].ondataavailable?.({ data: new Blob([`take ${n}`]) }); recorders[n].onstop?.(); };
    bindClientStateToUser('ann');
    await startRecording('t', 0);
    stopRecording();
    await startRecording('t', 0); // pressed again before the first one reported its end
    finish(0);
    expect(seen).toHaveLength(1);
    expect(seen[0].audioBlob.size).toBe(6);
    micStop.mockClear();
    bindClientStateToUser('bob');
    expect(seen).toEqual([]);
    expect(micStop).toHaveBeenCalled();
    finish(1);
    expect(seen).toEqual([]);
    off();
  });
});
