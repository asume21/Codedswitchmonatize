/**
 * Everything the site keeps in this browser that belongs to a person.
 *
 * The features use these plain keys as they always did. Ownership is handled
 * here, in one place: when a login expires the values are PARKED under the
 * account's own name, and put back when that account returns. Sign out, or a
 * different account signing in, erases them (see clientStateOwner.ts).
 *
 * Adding a key that holds someone's work or settings? Add it here. Things that
 * belong to the DEVICE (performance, MIDI mapping, panel positions, "seen the
 * tour") stay out. accountStorage.test.ts fails on a key nobody has sorted.
 */
export const PROJECT_INBOX_KEY = 'codedswitch-project-inbox';
export const STUDIO_STORE_KEY = 'codedswitch_studio_store';

export const ACCOUNT_LOCAL_KEYS: readonly string[] = [
  PROJECT_INBOX_KEY,
  STUDIO_STORE_KEY,
  'ai-loop-library',
  'ast-beat-pattern-pending',
  'astutely-generated',
  'astutelyChatbot',
  'audio_fix_context',
  'bass-generator-preset',
  'codedswitch-settings',
  'codedswitch_effect_presets',
  'codedswitch_projects',
  'elevenlabs:voiceId',
  'generatedMusicData',
  'lyricLabCurrentLyrics',
  'organism:beatHistory',
  'organism:liveScenes',
  'organism:recentBeats',
  'organism:savedSessions:meta',
  'pack-generator-favorites',
  'pack-generator-history',
  'piano-roll-patterns',
  'pro-audio-best-take-v1',
  'pro-audio-settings-v1',
  'probeat-pattern-state',
  'recentProjects',
];
/** One key per component: `audio_export_<componentId>`. */
const ACCOUNT_KEY_PREFIX = 'audio_export_';

export const ACCOUNT_SESSION_KEYS: readonly string[] = [
  'astutely_mixer_song',
  'astutely_stem_source',
  'astutely_stems',
  'codedswitch_work_sessions',
  'lastAnalysisRecommendations',
  'pending-tool-navigation',
  'separated_stems',
  'separated_stems_source',
  'stem_separator_name',
  'stem_separator_url',
];

const OWNER_MARK = ':user:';

function isAccountKey(key: string): boolean {
  return ACCOUNT_LOCAL_KEYS.includes(key) || ACCOUNT_SESSION_KEYS.includes(key) || key.startsWith(ACCOUNT_KEY_PREFIX);
}

function each(run: (storage: Storage, key: string, base: string, owner: string | null) => void): void {
  for (const open of [() => localStorage, () => sessionStorage]) {
    try {
      const storage = open();
      for (const key of Array.from({ length: storage.length }, (_, i) => storage.key(i))) {
        if (!key) continue;
        const at = key.lastIndexOf(OWNER_MARK);
        const base = at === -1 ? key : key.slice(0, at);
        if (isAccountKey(base)) run(storage, key, base, at === -1 ? null : key.slice(at + OWNER_MARK.length));
      }
    } catch { /* storage unavailable or full: never let it block signing in */ }
  }
}

function move(storage: Storage, from: string, to: string): void {
  const value = storage.getItem(from);
  storage.removeItem(from); // first: a nearly full browser has no room for both
  if (value !== null) storage.setItem(to, value);
}

/** Login expired: put this person's values aside under their name. */
export function parkAccountStorage(userId: string): void {
  each((storage, key, base, owner) => {
    if (owner === null) move(storage, key, `${base}${OWNER_MARK}${encodeURIComponent(userId)}`);
  });
}

/** They're back. Returns the plain keys that were put back. */
export function restoreAccountStorage(userId: string): string[] {
  const restored: string[] = [];
  each((storage, key, base, owner) => {
    if (owner !== encodeURIComponent(userId)) return;
    move(storage, key, base);
    restored.push(base);
  });
  return restored;
}

/** Erase the plain values. `except`: keys to leave alone. */
export function eraseAccountStorage(except: readonly string[] = []): void {
  each((storage, key, base, owner) => {
    if (owner === null && !except.includes(base)) storage.removeItem(key);
  });
}

/** Erase only what this TAB keeps, parked or not: another tab cannot reach it for us. */
export function eraseAccountTabStorage(): void {
  each((storage, key) => {
    if (storage === sessionStorage) storage.removeItem(key);
  });
}

/** Erase what is parked for everyone but `keepUserId` (null: for everyone). */
export function eraseParkedStorage(keepUserId: string | null): void {
  each((storage, key, _base, owner) => {
    if (owner !== null && (keepUserId === null || owner !== encodeURIComponent(keepUserId))) storage.removeItem(key);
  });
}
