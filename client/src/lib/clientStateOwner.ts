/**
 * Ties browser-persisted studio state to the account that created it.
 *
 * The project inbox (queued takes/notes) and the open cloud project live in
 * localStorage, which is per-browser, not per-user. On a shared computer, user
 * B signing in after user A would otherwise import A's queued takes (uploaded
 * vocal URLs included) into B's project and keep A's project "open" (security
 * review of the inbox commit, 2026-10-07). AuthProvider calls this whenever
 * auth settles: a different user, or signing out, clears that state.
 *
 * Studio backups (autosave, checkpoints, undo, lyrics) are stored per account, so an
 * expired login keeps them: they may be the only copy of unsaved work. They go
 * when the person presses Sign out, or when a different account signs in.
 */
import { useProjectInbox } from '@/lib/projectInbox';
import { useStudioStore } from '@/stores/useStudioStore';
import { clearBoothTakes } from '@/components/studio/boothTakesStore';
import {
  migrateLegacyStudioBackupStateForUser,
  removeLegacyStudioBackupState,
  removeOtherStudioBackupState,
} from '@/lib/studioBackupStorage';

const OWNER_KEY = 'codedswitch-client-state-owner';
export const GUEST_CLIENT_STATE_OWNER = '__codedswitch_guest__';

function readPreviousOwner(): string | null {
  try {
    return localStorage.getItem(OWNER_KEY);
  } catch {
    return null;
  }
}

function clearOwnedClientState(): void {
  useProjectInbox.setState({ items: [] });
  useStudioStore.getState().setCloudProject(null);
  clearBoothTakes();
  try {
    localStorage.removeItem('organism:savedSessions:meta');
    localStorage.removeItem('lyricLabCurrentLyrics'); // the per-account session has them too
  } catch { /* storage unavailable */ }
}

/** Unscoped backups from before 2026-12-26 belong to the last known account. */
function reconcileLegacyBackupState(userId: string | null, previous: string | null): void {
  try {
    // The old version forgot the owner when a login expired, but left authUserId.
    const lastKnown = previous ?? (userId === null ? localStorage.getItem('authUserId') : null);
    if (lastKnown && lastKnown !== GUEST_CLIENT_STATE_OWNER && (userId === null || userId === lastKnown)) {
      migrateLegacyStudioBackupStateForUser(lastKnown);
    } else {
      removeLegacyStudioBackupState();
    }
  } catch { /* storage unavailable */ }
}

function writeOwner(owner: string): void {
  try {
    localStorage.setItem(OWNER_KEY, owner);
  } catch { /* storage unavailable */ }
}

let signedOutOnPurpose = false;

/** Call when the person presses Sign out (not when a login expires). */
export function clearBackupsOnSignOut(): void {
  signedOutOnPurpose = true;
  try {
    removeOtherStudioBackupState(null);
    removeLegacyStudioBackupState();
  } catch { /* storage unavailable */ }
}

export function bindClientStateToUser(userId: string | null): void {
  const previous = readPreviousOwner();
  const nextOwner = userId ?? GUEST_CLIENT_STATE_OWNER;
  const effectivePrevious = previous ?? (userId === null ? GUEST_CLIENT_STATE_OWNER : null);
  const ownerChanged = effectivePrevious !== nextOwner;
  const guestUpgrade = effectivePrevious === GUEST_CLIENT_STATE_OWNER && userId !== null;

  if (ownerChanged && !guestUpgrade) {
    clearOwnedClientState();
  }

  reconcileLegacyBackupState(userId, previous);
  if (userId !== null) {
    signedOutOnPurpose = false;
    try { removeOtherStudioBackupState(userId); } catch { /* storage unavailable */ }
  } else if (signedOutOnPurpose) {
    // Again: MIX may have autosaved between the press and this.
    clearBackupsOnSignOut();
  }
  writeOwner(nextOwner);
}
