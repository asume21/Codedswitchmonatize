// @vitest-environment jsdom
/** What a guest makes is theirs to play, and theirs to keep once they have an account. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const vault = vi.hoisted(() => ({ rows: [] as any[] }));
vi.mock('../takeVault', () => ({
  keepTake: async (_shelf: string, _id: string, row: unknown) => { vault.rows.push(row); },
  readTakes: async () => vault.rows,
}));

import { closeAccountGate, needAccountTo, setHasAccount, useAccountGate } from '../accountGate';
import { giveFile } from '../giveFile';
import { loudness, masterSamples } from '../master';
import { adoptStudioBackupState, studioBackupKeys } from '../studioBackupStorage';
import { usePerson } from '../../hooks/usePerson';

describe('the free account', () => {
  const clicks: string[] = [];
  beforeEach(() => {
    clicks.length = 0;
    closeAccountGate();
    setHasAccount(false);
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push(this.download); });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => {};
  });

  it('holds every file of one press until there is an account, then hands them over', () => {
    expect(giveFile(new Blob(['a']), 'beat.wav')).toBe(false);
    expect(giveFile(new Blob(['b']), 'voice.wav')).toBe(false);
    expect(clicks).toEqual([]);
    const { wanted } = useAccountGate.getState();
    setHasAccount(true);
    wanted!.run.forEach((run) => run());
    expect(clicks).toEqual(['beat.wav', 'voice.wav']);
  });

  it('does not mix up two different wishes', () => {
    needAccountTo('download it', () => {});
    needAccountTo('save this project', () => {});
    expect(useAccountGate.getState().wanted).toMatchObject({ what: 'save this project', run: [expect.any(Function)] });
  });

  it('is asked for by every download in the app', () => {
    const root = join(process.cwd(), 'client/src');
    const files = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
      return /\.tsx?$/.test(name) ? [path] : [];
    });
    const around = files(root)
      .filter((path) => !path.endsWith('giveFile.ts'))
      .filter((path) => /\.download\s*=[^=]|setAttribute\(['"]download|<a\b[^>]*\sdownload[\s=>]/.test(readFileSync(path, 'utf8')));
    expect(around).toEqual([]);
  }, 30_000); // reads every file in the app
});

describe('a guest recording', () => {
  beforeEach(() => { vault.rows = []; vi.resetModules(); let n = 0; URL.createObjectURL = () => `blob:http://x/${++n}`; });

  it('plays again after a refresh, at its new address', async () => {
    const before = await import('../localAudio');
    const url = await before.keepLocalAudio(new Blob(['v']), 'voice');
    vi.resetModules();
    URL.createObjectURL = () => 'blob:http://x/after';
    const after = await import('../localAudio');
    await after.loadLocalAudio();
    const id = url.split('#')[1];
    expect(after.withLiveAudio({ tracks: [{ audioUrl: url }] })).toEqual({ tracks: [{ audioUrl: `blob:http://x/after#${id}` }] });
  });

  it('is uploaded once, only when used, and the project then points at the upload', async () => {
    const { keepLocalAudio, uploadLocalAudio, withLiveAudio } = await import('../localAudio');
    const used = await keepLocalAudio(new Blob(['v']), 'voice');
    await keepLocalAudio(new Blob(['w']), 'deleted take');
    const upload = vi.fn(async () => '/uploads/voice.wav');
    const project = { a: used, b: used };
    await uploadLocalAudio(project, upload);
    await uploadLocalAudio(project, upload);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(withLiveAudio(project)).toEqual({ a: '/uploads/voice.wav', b: '/uploads/voice.wav' });
  });

  it('is not swapped for a dead address when the upload fails', async () => {
    const { keepLocalAudio, uploadLocalAudio, withLiveAudio } = await import('../localAudio');
    const url = await keepLocalAudio(new Blob(['v']), 'voice');
    await expect(uploadLocalAudio({ url }, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
    expect(withLiveAudio({ url })).toEqual({ url });
  });
});

describe('who is here', () => {
  it('a guest who signs up is the same person; anybody after them is not', () => {
    const { result, rerender } = renderHook(({ id }: { id: string | null }) => usePerson(id), { initialProps: { id: null as string | null } });
    const guest = result.current;
    rerender({ id: 'a' });
    expect(result.current).toBe(guest);
    rerender({ id: 'b' });
    const other = result.current;
    expect(other).not.toBe(guest);
    rerender({ id: null });
    expect([guest, other]).not.toContain(result.current);
  });
});

describe('signing up with work on the table', () => {
  beforeEach(() => localStorage.clear());
  const save = (who: string, name: string) => localStorage.setItem(studioBackupKeys(who).autosave, JSON.stringify({ savedAt: Date.now(), projectData: { tracks: [{ name, notes: [{ step: 0 }] }] } }));

  it('moves it into the account and leaves no copy behind', () => {
    save('guest', 'my verse');
    adoptStudioBackupState('guest', 'a');
    expect(localStorage.getItem(studioBackupKeys('a').autosave)).toContain('my verse');
    expect(localStorage.getItem(studioBackupKeys('guest').autosave)).toBeNull();
  });

  it('keeps what the account already had, as an earlier version', () => {
    save('guest', 'my verse');
    save('a', 'older song');
    adoptStudioBackupState('guest', 'a');
    expect(localStorage.getItem(studioBackupKeys('a').autosave)).toContain('my verse');
    expect(localStorage.getItem(studioBackupKeys('a').checkpoints)).toContain('older song');
  });

  it('a guest with nothing changes nothing', () => {
    save('a', 'older song');
    adoptStudioBackupState('guest', 'a');
    expect(localStorage.getItem(studioBackupKeys('a').autosave)).toContain('older song');
  });
});

describe('mastering', () => {
  const rate = 48000;
  const tone = (level: number, seconds = 3) => Float32Array.from({ length: rate * seconds }, (_, i) => level * Math.sin((2 * Math.PI * 997 * i) / rate));

  it('measures loudness the standard way: a full-scale 997 Hz tone in one channel is -3.01 LUFS', () => {
    expect(loudness([tone(1)], rate)).toBeCloseTo(-3.01, 1);
  });

  it('brings a quiet mix up to streaming loudness and keeps every peak under -1 dB', () => {
    const quiet = tone(0.08);
    for (let i = rate; i < quiet.length; i += rate / 2) quiet[i] = 0.9; // sharp hits over it
    const { channels, after } = masterSamples([quiet, quiet], rate)!;
    expect(after).toBeGreaterThan(-15);
    expect(after).toBeLessThan(-13);
    expect(channels[0].reduce((peak, v) => Math.max(peak, Math.abs(v)), 0)).toBeLessThanOrEqual(10 ** (-1 / 20) + 1e-4);
  });

  it('has nothing to say about silence', () => {
    expect(masterSamples([new Float32Array(rate)], rate)).toBeNull();
  });
});
