// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_TAKES, dropTakes, eraseOtherTakes, keepTake, readTakes, setTakeOwner, swapTakeRowsForTest, takeOwner, type TakeRow,
} from '../takeVault';
import { GUEST_CLIENT_STATE_OWNER as GUEST, bindClientStateToUser, clearStateOnSignOut } from '../clientStateOwner';
import { readVocalTake } from '@/components/studio/boothTakesStore';
import { readSession } from '@/features/organism/lastTake';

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
