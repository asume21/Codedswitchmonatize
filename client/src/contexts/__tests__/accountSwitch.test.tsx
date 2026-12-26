// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';

const auth = vi.hoisted(() => ({ userId: 'user-a' as string | undefined }));
vi.mock('@/contexts/AuthContext', () => ({
  useAuth: () => ({ status: 'authenticated', isAuthenticated: !!auth.userId, subscription: { userId: auth.userId } }),
}));
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { TrackStoreProvider, useTrackStore } from '../TrackStoreContext';
import { StudioSessionProvider, useStudioSession } from '../StudioSessionContext';

/** Shared computer: what the next account can see of the last one's work. */
let store: ReturnType<typeof useTrackStore>;
let session: ReturnType<typeof useStudioSession>;
const seen: string[] = [];
function Tracks() {
  store = useTrackStore();
  seen.push(`${auth.userId}:${store.tracks.map((t) => t.id).join()}`);
  return null;
}
function Lyrics() { session = useStudioSession(); return null; }
const app = () => (
  <TrackStoreProvider>
    <Tracks />
    <ProtectedRoute><StudioSessionProvider><Lyrics /></StudioSessionProvider></ProtectedRoute>
  </TrackStoreProvider>
);
const as = (id: string | undefined, r: ReturnType<typeof render>) => { auth.userId = id; r.rerender(app()); };

describe('switching accounts without reloading the page', () => {
  beforeEach(() => { vi.useFakeTimers(); localStorage.clear(); auth.userId = 'user-a'; seen.length = 0; });
  afterEach(() => { cleanup(); vi.useRealTimers(); });

  it("never renders A's tracks for B, but keeps them for A after an expired login", () => {
    const r = render(app());
    act(() => { store.addTrack({ id: 'a-track' } as any); store.setProjectId('a-project'); });
    as(undefined, r);
    as('user-a', r);
    expect(store.tracks).toHaveLength(1);
    as('user-b', r);
    expect(store.tracks).toHaveLength(0);
    expect(store.currentProjectId).toBeNull();
    expect(seen).not.toContain('user-b:a-track');
  });

  it("starts B with empty lyrics and stores each account's separately", () => {
    const r = render(app());
    act(() => session.setLyrics('a private verse'));
    act(() => { vi.advanceTimersByTime(5000); });
    as('user-b', r);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(session.lyrics).toBe('');
    const saved = (id: string) => localStorage.getItem(`studioSession:user:${id}`);
    expect(saved('user-a')).toContain('a private verse');
    expect(saved('user-b')).not.toContain('a private verse');
    as('user-a', r);
    expect(session.lyrics).toBe('a private verse');
  });
});
