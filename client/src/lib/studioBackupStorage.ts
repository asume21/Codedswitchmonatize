export const STUDIO_AUTOSAVE_BASE_KEY = 'unifiedStudioAutosave';
export const STUDIO_CHECKPOINTS_BASE_KEY = 'unifiedStudioCheckpoints';
export const STUDIO_UNDO_TIMELINE_BASE_KEY = 'unifiedStudioUndoTimeline';

export const STUDIO_BACKUP_BASE_KEYS = [
  STUDIO_AUTOSAVE_BASE_KEY,
  STUDIO_CHECKPOINTS_BASE_KEY,
  STUDIO_UNDO_TIMELINE_BASE_KEY,
] as const;

export interface StudioBackupKeys {
  autosave: string;
  checkpoints: string;
  undoTimeline: string;
}

export function scopedStudioBackupKey(baseKey: string, userId: string): string {
  return `${baseKey}:user:${encodeURIComponent(userId)}`;
}

export function studioBackupKeys(userId: string): StudioBackupKeys {
  return {
    autosave: scopedStudioBackupKey(STUDIO_AUTOSAVE_BASE_KEY, userId),
    checkpoints: scopedStudioBackupKey(STUDIO_CHECKPOINTS_BASE_KEY, userId),
    undoTimeline: scopedStudioBackupKey(STUDIO_UNDO_TIMELINE_BASE_KEY, userId),
  };
}

/** Drop every account's backups on this browser except `keepUserId`'s (null: all). */
export function removeOtherStudioBackupState(keepUserId: string | null, storage: Storage = localStorage): void {
  const keep = keepUserId === null ? [] : Object.values(studioBackupKeys(keepUserId));
  const keys = Array.from({ length: storage.length }, (_, i) => storage.key(i));
  for (const key of keys) {
    if (key && !keep.includes(key) && STUDIO_BACKUP_BASE_KEYS.some((base) => key.startsWith(`${base}:user:`))) {
      storage.removeItem(key);
    }
  }
}

export function removeLegacyStudioBackupState(storage: Storage = localStorage): void {
  for (const baseKey of STUDIO_BACKUP_BASE_KEYS) {
    storage.removeItem(baseKey);
  }
}

export function migrateLegacyStudioBackupStateForUser(userId: string, storage: Storage = localStorage): void {
  for (const baseKey of STUDIO_BACKUP_BASE_KEYS) {
    const legacyValue = storage.getItem(baseKey);
    const scopedKey = scopedStudioBackupKey(baseKey, userId);
    if (legacyValue !== null && storage.getItem(scopedKey) === null) {
      storage.setItem(scopedKey, legacyValue);
    }
    storage.removeItem(baseKey);
  }
}
