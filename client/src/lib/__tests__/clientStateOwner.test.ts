// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { bindClientStateToUser, clearStateOnSignOut, GUEST_CLIENT_STATE_OWNER } from '../clientStateOwner';
import { useProjectInbox, sendToProject } from '../projectInbox';
import { useStudioStore } from '@/stores/useStudioStore';
import { studioBackupKeys } from '../studioBackupStorage';
import { getCopiedClip, setCopiedClip } from '../copiedClip';
import { piecesOf } from '../trackClips';

const OWNER_KEY = 'codedswitch-client-state-owner';

// Security review 2026-10-07: the project inbox and the open cloud project are
// persisted in the browser. On a shared computer, user B signing in after
// user A must NOT import A's queued takes or keep A's project open.
describe('bindClientStateToUser', () => {
  beforeEach(() => {
    localStorage.clear();
    useProjectInbox.setState({ items: [] });
    useStudioStore.setState({ cloudProject: null } as any);
  });

  function seedForUserA() {
    bindClientStateToUser('user-a');
    sendToProject({ kind: 'audio', trackId: 't', name: "A's take", audioUrl: '/a.webm', source: 'test' });
    useStudioStore.getState().setCloudProject({ id: 'proj-a', name: "A's song" });
  }

  it('keeps state when the same user comes back', () => {
    seedForUserA();
    bindClientStateToUser('user-a');
    expect(useProjectInbox.getState().items).toHaveLength(1);
    expect(useStudioStore.getState().cloudProject?.id).toBe('proj-a');
  });

  it("clears A's queued items, open project, and scoped backups when B signs in", () => {
    seedForUserA();
    const aKeys = studioBackupKeys('user-a');
    localStorage.setItem(aKeys.autosave, 'a-autosave');

    bindClientStateToUser('user-b');

    expect(useProjectInbox.getState().items).toHaveLength(0);
    expect(useStudioStore.getState().cloudProject).toBeNull();
    expect(localStorage.getItem(aKeys.autosave)).toBeNull();
    expect(localStorage.getItem(OWNER_KEY)).toBe('user-b');
  });

  it('a clip copied by one account cannot be pasted by the next', () => {
    const [piece] = piecesOf({ id: 'v', name: 'v', kind: 'audio', instrument: 'audio', notes: [], audioUrl: '/a-private.wav', lengthBars: 4 } as any);
    const leaveAs = [() => bindClientStateToUser('user-b'), () => clearStateOnSignOut(), () => bindClientStateToUser(null)];
    for (const leave of leaveAs) {
      bindClientStateToUser('user-a');
      setCopiedClip(piece);
      bindClientStateToUser('user-a');
      expect(getCopiedClip()).toBe(piece);
      leave();
      expect(getCopiedClip()).toBeNull();
    }
  });

  it('clears on sign-out, backups included, and resets ownership to the guest sentinel', () => {
    seedForUserA();
    const aKeys = studioBackupKeys('user-a');
    localStorage.setItem(aKeys.autosave, 'a-autosave');
    localStorage.setItem('organism:savedSessions:meta', '[{"sessionId":"a"}]');

    clearStateOnSignOut();
    localStorage.setItem(aKeys.undoTimeline, 'late write from MIX');
    bindClientStateToUser(null);

    expect(localStorage.getItem('organism:savedSessions:meta')).toBeNull();
    expect(localStorage.getItem(aKeys.autosave)).toBeNull();
    expect(localStorage.getItem(aKeys.undoTimeline)).toBeNull();
    expect(useProjectInbox.getState().items).toHaveLength(0);
    expect(useStudioStore.getState().cloudProject).toBeNull();
    expect(localStorage.getItem(OWNER_KEY)).toBe(GUEST_CLIENT_STATE_OWNER);
  });

  it('an expired login keeps the backups for the same account, and only for it', () => {
    seedForUserA();
    const aKeys = studioBackupKeys('user-a');
    localStorage.setItem(aKeys.autosave, 'a-autosave');
    localStorage.setItem('unifiedStudioCheckpoints', 'a-old-style');

    bindClientStateToUser(null);
    bindClientStateToUser('user-a');
    expect(localStorage.getItem(aKeys.autosave)).toBe('a-autosave');
    expect(localStorage.getItem(aKeys.checkpoints)).toBe('a-old-style');

    bindClientStateToUser(null);
    bindClientStateToUser('user-b');
    expect(localStorage.getItem(aKeys.autosave)).toBeNull();
    expect(localStorage.getItem(aKeys.checkpoints)).toBeNull();
  });

  it('old-style lyrics go to the account whose login expired before the update', () => {
    localStorage.setItem('authUserId', 'user-a');
    localStorage.setItem('studioSession', 'a-lyrics');
    bindClientStateToUser(null);
    expect(localStorage.getItem('studioSession')).toBeNull();
    expect(localStorage.getItem(studioBackupKeys('user-a').session)).toBe('a-lyrics');
  });

  it('old-style lyrics with no known owner are never given to whoever signs in', () => {
    localStorage.setItem('authUserId', 'user-b');
    localStorage.setItem('studioSession', 'someone-elses-lyrics');
    bindClientStateToUser('user-b');
    expect(localStorage.getItem('studioSession')).toBeNull();
    expect(localStorage.getItem(studioBackupKeys('user-b').session)).toBeNull();
  });

  it("preserves a guest's queued work across first sign-in", () => {
    bindClientStateToUser(null);
    sendToProject({ kind: 'audio', trackId: 'guest-take', name: 'Guest take', audioUrl: '/guest.webm', source: 'test' });

    bindClientStateToUser('user-b');

    expect(useProjectInbox.getState().items).toHaveLength(1);
    expect(useProjectInbox.getState().items[0].trackId).toBe('guest-take');
    expect(localStorage.getItem(OWNER_KEY)).toBe('user-b');
  });

  it('does not trust unowned pre-existing state when the first bind is an authenticated user', () => {
    sendToProject({ kind: 'audio', trackId: 'unknown', name: 'Unknown take', audioUrl: '/unknown.webm', source: 'test' });

    bindClientStateToUser('user-b');

    expect(useProjectInbox.getState().items).toHaveLength(0);
    expect(localStorage.getItem(OWNER_KEY)).toBe('user-b');
  });
});
