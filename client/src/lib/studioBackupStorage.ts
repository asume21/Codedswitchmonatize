import { readAutosave } from './projectRecovery';

export const STUDIO_AUTOSAVE_BASE_KEY = 'unifiedStudioAutosave';
export const STUDIO_CHECKPOINTS_BASE_KEY = 'unifiedStudioCheckpoints';
export const STUDIO_UNDO_TIMELINE_BASE_KEY = 'unifiedStudioUndoTimeline';

export const STUDIO_SESSION_BASE_KEY = 'studioSession';
export const STUDIO_SESSION_BACKUPS_BASE_KEY = 'studioSession_backups';

export const STUDIO_BACKUP_BASE_KEYS = [
  STUDIO_SESSION_BASE_KEY, // lyrics: small, so moved first
  STUDIO_SESSION_BACKUPS_BASE_KEY,
  STUDIO_AUTOSAVE_BASE_KEY,
  STUDIO_CHECKPOINTS_BASE_KEY,
  STUDIO_UNDO_TIMELINE_BASE_KEY,
] as const;

export interface StudioBackupKeys {
  autosave: string;
  checkpoints: string;
  undoTimeline: string;
  session: string;
  sessionBackups: string;
}

export function scopedStudioBackupKey(baseKey: string, userId: string): string {
  return `${baseKey}:user:${encodeURIComponent(userId)}`;
}

export function studioBackupKeys(userId: string): StudioBackupKeys {
  return {
    autosave: scopedStudioBackupKey(STUDIO_AUTOSAVE_BASE_KEY, userId),
    checkpoints: scopedStudioBackupKey(STUDIO_CHECKPOINTS_BASE_KEY, userId),
    undoTimeline: scopedStudioBackupKey(STUDIO_UNDO_TIMELINE_BASE_KEY, userId),
    session: scopedStudioBackupKey(STUDIO_SESSION_BASE_KEY, userId),
    sessionBackups: scopedStudioBackupKey(STUDIO_SESSION_BACKUPS_BASE_KEY, userId),
  };
}

function put(storage: Storage, key: string, value: string): boolean {
  try { storage.setItem(key, value); return true; } catch { return false; }
}

function readList(storage: Storage, key: string): unknown[] {
  try {
    const list: unknown = JSON.parse(storage.getItem(key) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

/**
 * Save the project as it is now. A browser gives a site about 5 MB and a long
 * beat takes a good part of that, so when it is full the older copies make room:
 * undo steps first, then earlier versions from the oldest. False = it still does
 * not fit, and then nothing that was kept is given up.
 */
export function saveAutosave(keys: StudioBackupKeys, value: string, storage: Storage = localStorage): boolean {
  if (put(storage, keys.autosave, value)) return true;
  const kept = [keys.undoTimeline, keys.checkpoints].map((key) => [key, storage.getItem(key)] as const);
  storage.removeItem(keys.undoTimeline);
  if (put(storage, keys.autosave, value)) return true;
  for (let versions = readList(storage, keys.checkpoints); versions.length > 0;) {
    versions = versions.slice(0, -1);
    if (versions.length === 0) storage.removeItem(keys.checkpoints);
    else put(storage, keys.checkpoints, JSON.stringify(versions));
    if (put(storage, keys.autosave, value)) return true;
  }
  for (const [key, old] of kept) if (old !== null) put(storage, key, old);
  return false;
}

/** Lyrics, takes and settings share the same 5 MB. */
const MAX_CHECKPOINT_CHARS = 2_000_000;

/** Keep as many earlier versions (newest first) as fit; the ones there stay if not even one does. */
export function saveCheckpoints(keys: StudioBackupKeys, versions: unknown[], storage: Storage = localStorage): void {
  const sizes = versions.map((v) => JSON.stringify(v).length);
  let fits = 1;
  for (let total = sizes[0] ?? 0; fits < versions.length && total + sizes[fits] <= MAX_CHECKPOINT_CHARS; fits++) total += sizes[fits];
  if (put(storage, keys.checkpoints, JSON.stringify(versions.slice(0, fits)))) return;
  storage.removeItem(keys.undoTimeline);
  for (let n = fits; n > 0; n--) {
    if (put(storage, keys.checkpoints, JSON.stringify(versions.slice(0, n)))) return;
  }
}

/** Undo steps are the least of it: past this they would crowd out the project itself. */
const MAX_UNDO_CHARS = 1_000_000;

export function saveUndoTimeline<T>(keys: StudioBackupKeys, history: T[], future: T[], storage: Storage = localStorage): void {
  for (let n = Math.max(history.length, future.length); n > 0; n = Math.floor(n / 2)) {
    const value = JSON.stringify({ history: history.slice(-n), future: future.slice(0, n) });
    if (value.length <= MAX_UNDO_CHARS && put(storage, keys.undoTimeline, value)) return;
  }
  storage.removeItem(keys.undoTimeline);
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
    // Out before in: a nearly full browser has no room for both copies.
    storage.removeItem(baseKey);
    if (legacyValue !== null && storage.getItem(scopedKey) === null) {
      storage.setItem(scopedKey, legacyValue);
    }
  }
}

function readObject(storage: Storage, key: string): any {
  try { return JSON.parse(storage.getItem(key) ?? 'null'); } catch { return null; }
}

/**
 * A guest made an account, or signed in to one: their work becomes that account's.
 * What the account already had here is not lost, it moves to its earlier versions.
 */
export function adoptStudioBackupState(from: string, to: string, storage: Storage = localStorage): void {
  const guest = studioBackupKeys(from);
  const mine = studioBackupKeys(to);

  const theirs = readAutosave(storage.getItem(guest.autosave));
  if (theirs) {
    const old = readAutosave(storage.getItem(mine.autosave));
    const { savedAt: createdAt, ...rest } = old ?? { savedAt: 0 };
    const versions = [
      ...readList(storage, guest.checkpoints),
      ...(old ? [{ createdAt, reason: 'replaced', ...rest }] : []),
      ...readList(storage, mine.checkpoints),
    ];
    const project = JSON.stringify(theirs);
    // Out before in: a nearly full browser has no room for both copies.
    for (const key of [guest.autosave, guest.checkpoints, guest.undoTimeline, mine.undoTimeline]) storage.removeItem(key);
    if (versions.length) saveCheckpoints(mine, versions.slice(0, 20), storage);
    saveAutosave(mine, project, storage);
  }

  const words = readObject(storage, guest.session);
  if (typeof words?.lyrics === 'string' && words.lyrics.trim()) {
    const before = readObject(storage, mine.session);
    const drafts = (s: any) => (Array.isArray(s?.lyricsVersions) ? s.lyricsVersions : []);
    storage.removeItem(guest.session);
    put(storage, mine.session, JSON.stringify({ ...words, lyricsVersions: [...drafts(words), ...drafts(before)] }));
  }
  for (const key of Object.values(guest)) storage.removeItem(key);
}
