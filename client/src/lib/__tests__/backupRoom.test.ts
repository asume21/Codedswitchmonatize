import { beforeEach, describe, expect, it } from 'vitest';
import { saveAutosave, saveCheckpoints, saveUndoTimeline, studioBackupKeys } from '../studioBackupStorage';

/** A browser with room for `limit` characters. */
class SmallStorage {
  map = new Map<string, string>();
  constructor(private limit: number) {}
  get length() { return this.map.size; }
  key(i: number) { return [...this.map.keys()][i] ?? null; }
  getItem(k: string) { return this.map.get(k) ?? null; }
  removeItem(k: string) { this.map.delete(k); }
  clear() { this.map.clear(); }
  setItem(k: string, v: string) {
    const others = [...this.map].reduce((sum, [key, value]) => sum + (key === k ? 0 : value.length), 0);
    if (others + v.length > this.limit) throw new DOMException('full', 'QuotaExceededError');
    this.map.set(k, v);
  }
}

const keys = studioBackupKeys('ann');
const version = (n: number) => ({ createdAt: n, notes: 'x'.repeat(200) });
let storage: SmallStorage;
beforeEach(() => { storage = new SmallStorage(1000); });
const versions = () => (JSON.parse(storage.getItem(keys.checkpoints) ?? '[]') as { createdAt: number }[]).map((v) => v.createdAt);

describe('a browser that is running out of room', () => {
  it('gives up undo steps, then the oldest versions, to keep the project as it is now', () => {
    storage.setItem(keys.undoTimeline, 'u'.repeat(200));
    storage.setItem(keys.checkpoints, JSON.stringify([version(3), version(2), version(1)]));
    expect(saveAutosave(keys, 'a'.repeat(250), storage)).toBe(true);
    expect(storage.getItem(keys.undoTimeline)).toBeNull();
    expect(versions()).toEqual([3, 2, 1]);
    expect(saveAutosave(keys, 'a'.repeat(600), storage)).toBe(true);
    expect(versions()).toEqual([3]);
  });

  it('gives nothing up for a project that would not fit anyway', () => {
    storage.setItem(keys.autosave, 'last good copy');
    storage.setItem(keys.undoTimeline, 'undo');
    storage.setItem(keys.checkpoints, JSON.stringify([version(2), version(1)]));
    expect(saveAutosave(keys, 'a'.repeat(5000), storage)).toBe(false);
    expect(storage.getItem(keys.autosave)).toBe('last good copy');
    expect(storage.getItem(keys.undoTimeline)).toBe('undo');
    expect(versions()).toEqual([2, 1]);
  });

  it('keeps the newest versions that fit, and never touches another key', () => {
    storage.setItem('someone-elses', 'y'.repeat(300));
    saveCheckpoints(keys, [version(4), version(3), version(2), version(1)], storage);
    expect(versions()).toEqual([4, 3, 2]);
    expect(storage.getItem('someone-elses')).toHaveLength(300);
  });

  it('keeps the latest undo steps rather than none', () => {
    saveUndoTimeline(keys, ['a', 'b', 'c', 'd'].map((c) => c.repeat(300)), [], storage);
    const { history } = JSON.parse(storage.getItem(keys.undoTimeline)!);
    expect(history.map((h: string) => h[0])).toEqual(['c', 'd']);
  });
});
