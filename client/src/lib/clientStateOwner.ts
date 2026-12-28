/**
 * Ties browser-persisted studio state to the account that created it.
 *
 * Browser storage is per-browser, not per-user. On a shared computer, user B
 * signing in after user A would otherwise import A's queued takes (uploaded
 * vocal URLs included), read A's lyrics and chat, and keep A's project "open".
 * AuthProvider calls this whenever auth settles, and shows no account page
 * until it has run.
 *
 *   Sign out, or a different account signs in → A's state is erased.
 *   A's login merely expired                  → it is kept, out of sight, for A:
 *                                               it may be the only copy.
 *   A guest signs in                          → what they made comes along.
 *
 * What counts as A's: accountStorage.ts (plain keys, parked while A is away)
 * studioBackupStorage.ts (backups) and takeVault.ts (recordings), both always
 * stored under A's name.
 */
import { useProjectInbox } from '@/lib/projectInbox';
import { useStudioStore } from '@/stores/useStudioStore';
import { clearBoothTakes } from '@/components/studio/boothTakesStore';
import { forgetRecordings } from '@/lib/recordingEngine';
import { setCopiedClip } from '@/lib/copiedClip';
import { loadMixMaster } from '@/lib/mixMaster';
import { setPlayingBeat } from '@/organism/generators/playingBeat';
import { forgetPlayedBeats } from '@/features/organism/live/playedBeats';
import { eraseOtherTakes, handOverTakes, setTakeOwner } from '@/lib/takeVault';
import {
  adoptStudioBackupState,
  migrateLegacyStudioBackupStateForUser,
  removeLegacyStudioBackupState,
  removeOtherStudioBackupState,
} from '@/lib/studioBackupStorage';
import {
  PROJECT_INBOX_KEY,
  STUDIO_STORE_KEY,
  eraseAccountStorage,
  eraseAccountTabStorage,
  eraseParkedStorage,
  parkAccountStorage,
  restoreAccountStorage,
} from '@/lib/accountStorage';

const OWNER_KEY = 'codedswitch-client-state-owner';
/** Set once the plain keys are known to belong to the recorded owner. */
const SORTED_KEY = 'codedswitch-client-state-sorted';
export const GUEST_CLIENT_STATE_OWNER = '__codedswitch_guest__';

function attempt(run: () => void): void {
  try { run(); } catch { /* storage unavailable or full */ }
}

export function readClientStateOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

/** The stores hold their own copy and write it back on the next change. */
function clearMemory(): void {
  useProjectInbox.setState({ items: [] });
  useStudioStore.getState().resetUserContent();
  clearBoothTakes();
  forgetRecordings();
  setCopiedClip(null);
  loadMixMaster(null);
  setPlayingBeat(null); // or the next save would write it into the new account
  forgetPlayedBeats();
}

function eraseEverything(): void {
  clearMemory();
  eraseAccountStorage();
  eraseParkedStorage(null);
  setTakeOwner(null); // nothing more is saved as theirs, then what was goes
  void eraseOtherTakes(null);
  attempt(() => removeOtherStudioBackupState(null));
  attempt(() => removeLegacyStudioBackupState());
}

/** Bring back what was parked, behind anything made while signed out. */
function restore(userId: string): void {
  const queued = useProjectInbox.getState().items;
  const { organismSnapshots, activeSnapshotId, bpm, key, keyMode, timeSignature } = useStudioStore.getState();
  const restored = restoreAccountStorage(userId);
  if (restored.includes(PROJECT_INBOX_KEY)) {
    void useProjectInbox.persist.rehydrate();
    useProjectInbox.setState((s) => ({ items: [...s.items, ...queued.filter((q) => !s.items.some((i) => i.inboxId === q.inboxId))] }));
  }
  if (restored.includes(STUDIO_STORE_KEY)) {
    void useStudioStore.persist.rehydrate();
    useStudioStore.setState((s) => ({
      bpm, key, keyMode, timeSignature, // what is playing now keeps its tempo and key
      organismSnapshots: [...organismSnapshots, ...s.organismSnapshots.filter((o) => !organismSnapshots.some((q) => q.id === o.id))].slice(0, 20),
      activeSnapshotId: activeSnapshotId ?? s.activeSnapshotId,
    }));
  }
}

function recordedUser(): string | null {
  const recorded = readClientStateOwner();
  return recorded === GUEST_CLIENT_STATE_OWNER ? null : recorded;
}

/** Whose work this TAB holds. The recorded owner is shared by every tab, so it can move on without us. */
let memoryOwner: string | null = recordedUser(); // the stores fill themselves from storage as the page loads

/** Another tab already handed the storage over: take what is there now, and write nothing of ours to it. */
function followStorage(owner: string | null): void {
  if (memoryOwner !== null && memoryOwner !== owner) eraseAccountTabStorage();
  attempt(() => {
    const kept = [PROJECT_INBOX_KEY, STUDIO_STORE_KEY].map((key) => [key, localStorage.getItem(key)] as const);
    if (memoryOwner !== null) clearMemory(); // the stores write their blanks through...
    for (const [key, value] of kept) {
      if (value === null) localStorage.removeItem(key); // ...so put back what was there
      else localStorage.setItem(key, value);
    }
    void useProjectInbox.persist.rehydrate();
    void useStudioStore.persist.rehydrate();
  });
  // That tab dealt with the saved ones; this is for a recording still running here.
  handOverTakes(owner, memoryOwner === null ? GUEST_CLIENT_STATE_OWNER : null);
  memoryOwner = owner;
  setTakeOwner(owner ?? GUEST_CLIENT_STATE_OWNER);
}

/** Calls back after another tab signed in, out or over. Returns the unsubscribe. */
export function onOwnerChangedElsewhere(callback: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key !== OWNER_KEY) return;
    const owner = recordedUser();
    if (owner === memoryOwner) return;
    followStorage(owner);
    callback();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

let signedOutOnPurpose = false;

/** Call when the person presses Sign out (not when a login expires). */
export function clearStateOnSignOut(): void {
  signedOutOnPurpose = true;
  eraseEverything();
}

export function bindClientStateToUser(userId: string | null): void {
  let previous = readClientStateOwner();
  let sorted = false;
  attempt(() => {
    sorted = localStorage.getItem(SORTED_KEY) !== null;
    // Before this existed an expired login forgot the owner but left authUserId.
    if (!sorted && userId === null && (previous === null || previous === GUEST_CLIENT_STATE_OWNER)) {
      previous = localStorage.getItem('authUserId') ?? previous;
    }
  });
  const previousUser = previous === GUEST_CLIENT_STATE_OWNER ? null : previous;
  if (memoryOwner !== null && memoryOwner !== userId && memoryOwner !== previousUser) followStorage(previousUser);

  if (userId === null) {
    if (signedOutOnPurpose) eraseEverything(); // again: something may have saved since the press
    else if (previousUser !== null) {
      parkAccountStorage(previousUser);
      attempt(() => migrateLegacyStudioBackupStateForUser(previousUser));
      clearMemory();
    } else if (!sorted) {
      eraseAccountStorage([PROJECT_INBOX_KEY, STUDIO_STORE_KEY]); // left by nobody knows who
      useStudioStore.getState().resetUserContent();
      attempt(() => removeLegacyStudioBackupState());
    }
  } else {
    signedOutOnPurpose = false;
    eraseParkedStorage(userId);
    void eraseOtherTakes(userId, previous === GUEST_CLIENT_STATE_OWNER ? GUEST_CLIENT_STATE_OWNER : null);
    if (previous === GUEST_CLIENT_STATE_OWNER) attempt(() => adoptStudioBackupState(GUEST_CLIENT_STATE_OWNER, userId));
    attempt(() => removeOtherStudioBackupState(userId));
    if (previousUser === userId) {
      attempt(() => migrateLegacyStudioBackupStateForUser(userId));
    } else {
      attempt(() => removeLegacyStudioBackupState());
      if (previous === GUEST_CLIENT_STATE_OWNER) {
        if (!sorted) {
          eraseAccountStorage([PROJECT_INBOX_KEY, STUDIO_STORE_KEY]);
          useStudioStore.getState().resetUserContent();
        }
      } else {
        clearMemory();
        eraseAccountStorage();
      }
      restore(userId);
    }
  }

  attempt(() => {
    localStorage.setItem(OWNER_KEY, userId ?? GUEST_CLIENT_STATE_OWNER);
    localStorage.setItem(SORTED_KEY, '1');
  });
  memoryOwner = userId;
  setTakeOwner(userId ?? GUEST_CLIENT_STATE_OWNER);
}
