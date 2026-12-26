// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  STUDIO_AUTOSAVE_BASE_KEY,
  STUDIO_BACKUP_BASE_KEYS,
  STUDIO_CHECKPOINTS_BASE_KEY,
  STUDIO_UNDO_TIMELINE_BASE_KEY,
  migrateLegacyStudioBackupStateForUser,
  removeLegacyStudioBackupState,
  removeOtherStudioBackupState,
  studioBackupKeys,
} from '../studioBackupStorage';

describe('studio backup storage ownership', () => {
  beforeEach(() => localStorage.clear());

  it('uses different keys for different users', () => {
    const a = studioBackupKeys('user-a');
    const b = studioBackupKeys('user-b');
    expect(a.autosave).not.toBe(b.autosave);
    expect(a.checkpoints).not.toBe(b.checkpoints);
    expect(a.undoTimeline).not.toBe(b.undoTimeline);
    expect(a.autosave).toContain('user-a');
  });

  it('removes the backups of every account but the one kept', () => {
    const a = studioBackupKeys('user-a');
    const b = studioBackupKeys('user-b');
    localStorage.setItem(a.autosave, 'a-autosave');
    localStorage.setItem(a.checkpoints, 'a-checkpoints');
    localStorage.setItem(a.undoTimeline, 'a-undo');
    localStorage.setItem(b.autosave, 'b-autosave');
    localStorage.setItem('unrelated', 'x');

    removeOtherStudioBackupState('user-b');

    expect(localStorage.getItem(a.autosave)).toBeNull();
    expect(localStorage.getItem(a.checkpoints)).toBeNull();
    expect(localStorage.getItem(a.undoTimeline)).toBeNull();
    expect(localStorage.getItem(b.autosave)).toBe('b-autosave');
    expect(localStorage.getItem('unrelated')).toBe('x');
  });

  it('removes legacy unscoped backup keys without touching scoped keys', () => {
    for (const key of STUDIO_BACKUP_BASE_KEYS) localStorage.setItem(key, 'legacy');
    const scoped = studioBackupKeys('user-a');
    localStorage.setItem(scoped.autosave, 'scoped');

    removeLegacyStudioBackupState();

    expect(localStorage.getItem(STUDIO_AUTOSAVE_BASE_KEY)).toBeNull();
    for (const key of STUDIO_BACKUP_BASE_KEYS) expect(localStorage.getItem(key)).toBeNull();
    expect(localStorage.getItem(scoped.autosave)).toBe('scoped');
  });

  it('migrates legacy backup keys into the matching user scope without overwriting newer state', () => {
    for (const key of STUDIO_BACKUP_BASE_KEYS) localStorage.setItem(key, `legacy-${key}`);
    const scoped = studioBackupKeys('user-a');
    localStorage.setItem(scoped.autosave, 'newer-scoped-autosave');

    migrateLegacyStudioBackupStateForUser('user-a');

    expect(localStorage.getItem(scoped.autosave)).toBe('newer-scoped-autosave');
    expect(localStorage.getItem(scoped.checkpoints)).toBe(`legacy-${STUDIO_CHECKPOINTS_BASE_KEY}`);
    expect(localStorage.getItem(scoped.undoTimeline)).toBe(`legacy-${STUDIO_UNDO_TIMELINE_BASE_KEY}`);
    for (const key of STUDIO_BACKUP_BASE_KEYS) expect(localStorage.getItem(key)).toBeNull();
  });
});
