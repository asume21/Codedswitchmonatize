/**
 * Vocal-booth takes, kept outside the component.
 *
 * StudioShell unmounts every surface it isn't showing, so takes held in
 * StudioVocalRecorder's useState vanished the moment you switched from MAKE to
 * any other surface — your best take, gone, no warning (product review K2).
 * This store holds them for the page, and lib/takeVault keeps a copy in the
 * browser so they are still here after a refresh. "+ MIX" uploads one for good.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { create } from 'zustand';
import { toast } from '@/hooks/use-toast';
import { dropTakes, keepTake, onTakeOwner, readTakes, takeOwner, takeTicket, ticketIsMine, type TakeTicket } from '@/lib/takeVault';
import type { SavedSession } from '@/features/organism/OrganismContext';
import { BAND_BOOTH, measureTake, whatItHolds, type VocalTake } from './boothTake';

interface BoothTakesState {
  byTrack: Record<string, VocalTake[]>;
  set: (trackId: string, takes: VocalTake[]) => void;
}

const useBoothTakesStore = create<BoothTakesState>()((set) => ({
  byTrack: {},
  set: (trackId, takes) => set((s) => ({ byTrack: { ...s.byTrack, [trackId]: takes } })),
}));

const EMPTY: VocalTake[] = [];
const shelfOf = (trackId: string) => `booth:${trackId}`;

const soundOf = (session?: SavedSession | null) => session?.vocalBlob ?? session?.beatBlob ?? null;

/** What goes in the vault: no address (it dies with the page), and a session's sound only once. */
function toKeep({ url: _url, blob, ...rest }: VocalTake): Omit<VocalTake, 'url' | 'blob'> & { blob?: Blob } {
  return blob === soundOf(rest.session) ? rest : { ...rest, blob };
}

function save(trackId: string, prev: VocalTake[], next: VocalTake[]): void {
  for (const take of next) {
    if (prev.some((p) => p.id === take.id)) continue;
    void keepTake(shelfOf(trackId), take.id, toKeep(take)).then((ok) => {
      if (!ok) toast({ title: 'This take is not backed up', description: 'Your browser has no room to keep it after a refresh. Download it or send it to MIX.' });
    });
  }
  dropTakes(shelfOf(trackId), prev.filter((p) => !next.some((n) => n.id === p.id)).map((p) => p.id));
}

const blobOrNull = (value: unknown) => (value instanceof Blob ? value : null);

export function readSession(value: unknown): SavedSession | null {
  const s = value as SavedSession | null;
  if (!s || typeof s.sessionId !== 'string') return null;
  const session = {
    ...s,
    createdAt: Number(s.createdAt) || 0,
    durationMs: Number(s.durationMs) || 0,
    midiBlob: blobOrNull(s.midiBlob),
    beatBlob: blobOrNull(s.beatBlob),
    vocalBlob: blobOrNull(s.vocalBlob),
  };
  return soundOf(session) ? session : null;
}

/** Before 2026-12-30 the newest take's beat and notes had a shelf of their own. */
const OLD_SHELF = 'last-take';

/** Puts them into the take they belong to, or makes one. */
async function takeInOldLastTake(): Promise<void> {
  for (const value of await readTakes(OLD_SHELF)) {
    const session = readSession(value);
    if (!session) continue;
    const ticket = takeTicket();
    const booth = await readTakes(shelfOf(BAND_BOOTH));
    if (!ticketIsMine(ticket)) return;
    const mine = booth.find((v) => (v as { sessionId?: string } | null)?.sessionId === session.sessionId) as VocalTake | undefined;
    const take = mine ?? {
      id: session.sessionId, name: 'Take', durationMs: session.durationMs, createdAt: session.createdAt,
      waveformPoints: [], latencyOffsetMs: 0, peakDb: -Infinity, holds: whatItHolds(session),
    };
    if (await keepTake(shelfOf(BAND_BOOTH), take.id, { ...take, session }, ticket) && ticketIsMine(ticket)) dropTakes(OLD_SHELF, [session.sessionId]);
  }
}

export function readVocalTake(value: unknown): VocalTake | null {
  const take = value as VocalTake | null;
  if (!take || typeof take.id !== 'string') return null;
  const session = readSession(take.session) ?? undefined;
  const blob = take.blob instanceof Blob ? take.blob : soundOf(session);
  if (!blob) return null;
  return {
    ...take,
    session,
    blob,
    name: String(take.name ?? 'Take'),
    durationMs: Number(take.durationMs) || 0,
    waveformPoints: Array.isArray(take.waveformPoints) ? take.waveformPoints : [],
    url: URL.createObjectURL(blob),
  };
}

function putTakes(trackId: string, next: VocalTake[]): void {
  const store = useBoothTakesStore.getState();
  const prev = store.byTrack[trackId] ?? EMPTY;
  store.set(trackId, next);
  save(trackId, prev, next);
}

/**
 * Add a finished recording, with the ticket from when it started. If someone
 * else is here by now they never see it: it waits in the vault for a login that
 * expired, and is dropped after a sign-out. Returns the track's takes, or null.
 */
export function addBoothTake(trackId: string, take: VocalTake, ticket: TakeTicket): VocalTake[] | null {
  if (!ticketIsMine(ticket)) {
    URL.revokeObjectURL(take.url);
    void keepTake(shelfOf(trackId), take.id, toKeep(take), ticket);
    return null;
  }
  const next = [...(useBoothTakesStore.getState().byTrack[trackId] ?? EMPTY), take];
  putTakes(trackId, next);
  return next;
}

/** Which account's takes each track has been filled with. */
const filledFor = new Map<string, string>();

async function fill(trackId: string, owner: string): Promise<void> {
  if (filledFor.get(trackId) === owner) return;
  filledFor.set(trackId, owner);
  if (trackId === BAND_BOOTH) await takeInOldLastTake();
  const found = await readTakes(shelfOf(trackId));
  if (takeOwner() !== owner) return;
  const now = useBoothTakesStore.getState().byTrack[trackId] ?? EMPTY; // recorded while this was loading
  const kept = found
    .filter((v) => !now.some((n) => n.id === (v as VocalTake)?.id))
    .map(readVocalTake)
    .filter((t): t is VocalTake => t !== null);
  if (!kept.length) return;
  useBoothTakesStore.getState().set(trackId, [...kept, ...now]);
  // Takes from the old shelf were never measured. Not saved back: that would make them the newest.
  for (const take of kept.filter((t) => !t.waveformPoints.length)) {
    const measured = await measureTake(take.blob, take.durationMs);
    const { byTrack, set } = useBoothTakesStore.getState();
    const current = byTrack[trackId];
    if (current?.some((t) => t.id === take.id)) set(trackId, current.map((t) => (t.id === take.id ? { ...t, ...measured } : t)));
  }
}

/** Drop-in for `useState<VocalTake[]>` that survives unmounting and a refresh. */
export function useBoothTakes(trackId: string) {
  const takes = useBoothTakesStore((s) => s.byTrack[trackId] ?? EMPTY);
  const owner = useSyncExternalStore(onTakeOwner, takeOwner, () => null);
  useEffect(() => { if (owner !== null) void fill(trackId, owner); }, [trackId, owner]);
  const setTakes = useCallback(
    (next: VocalTake[] | ((prev: VocalTake[]) => VocalTake[])) => {
      const prev = useBoothTakesStore.getState().byTrack[trackId] ?? EMPTY;
      putTakes(trackId, typeof next === 'function' ? next(prev) : next);
    },
    [trackId],
  );
  return [takes, setTakes] as const;
}

/** Forget every booth take in memory (sign-out / account switch). The vault is erased by its owner. */
export function clearBoothTakes(): void {
  for (const take of Object.values(useBoothTakesStore.getState().byTrack).flat()) URL.revokeObjectURL(take.url);
  filledFor.clear();
  useBoothTakesStore.setState({ byTrack: {} });
}
