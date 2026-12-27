/**
 * Recordings kept in this browser, so a refresh or a crash never costs a take.
 *
 * Audio is far too big for localStorage, so takes live in IndexedDB. Every row
 * carries the account it was recorded under: clientStateOwner.ts says whose
 * turn it is, and only that person's rows are ever read back. An expired login
 * leaves them for their owner; sign-out or another account erases them.
 *
 * This is a safety net on one device, not cloud storage: "Send to MIX" is what
 * uploads a take for good.
 */
export interface TakeRow {
  id: string;
  owner: string;
  /** Which list it belongs to, e.g. one booth track. */
  shelf: string;
  savedAt: number;
  bytes: number;
  value: unknown;
}

/** The database, reduced to what is needed, so tests can run without one. */
export interface TakeRows {
  all(): Promise<TakeRow[]>;
  put(row: TakeRow): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export const MAX_TAKES = 30;
export const MAX_TAKE_BYTES = 400 * 1024 * 1024;

const DB_NAME = 'codedswitch-takes';
const TABLE = 'takes';

function indexedDbRows(): TakeRows {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(TABLE, { keyPath: 'id' });
    request.onsuccess = () => {
      request.result.onclose = () => { opening = null; };
      resolve(request.result);
    };
    request.onerror = () => { opening = null; reject(request.error); };
  });
  const run = async <T,>(mode: IDBTransactionMode, work: (table: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> => {
    const db = await open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(TABLE, mode);
      const request = work(tx.objectStore(TABLE));
      tx.oncomplete = () => resolve(request ? request.result : undefined);
      tx.onerror = tx.onabort = () => reject(tx.error);
    });
  };
  return {
    all: async () => (await run<TakeRow[]>('readonly', (t) => t.getAll())) ?? [],
    put: async (row) => { await run('readwrite', (t) => t.put(row)); },
    remove: async (ids) => { if (ids.length) await run('readwrite', (t) => { ids.forEach((id) => t.delete(id)); }); },
  };
}

let rows: TakeRows = indexedDbRows();
/** One thing at a time, in order: an erase can never be overtaken by a save. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(work: () => Promise<T>): Promise<T> {
  const next = line.then(work, work);
  line = next.catch(() => {});
  return next;
}

let owner: string | null = null;
const listeners = new Set<() => void>();

/** Whose takes may be read and saved right now; null until sign-in is settled. */
export function takeOwner(): string | null {
  return owner;
}

export function onTakeOwner(callback: () => void): () => void {
  listeners.add(callback);
  return () => { listeners.delete(callback); };
}

export function setTakeOwner(next: string | null): void {
  if (owner === next) return;
  owner = next;
  listeners.forEach((l) => l());
}

/** Every change of hands so far, so a recording can tell what became of the person who started it. */
const handovers: { keep: string | null; adopt: string | null }[] = [];

/** Take one when a recording STARTS: a take belongs to whoever began it, not whoever is here when it ends. */
export interface TakeTicket { owner: string | null; turn: number }

export function takeTicket(): TakeTicket {
  return { owner, turn: handovers.length };
}

/** Everyone but `keep` is out for good; `adopt`'s recordings become `keep`'s. */
export function handOverTakes(keep: string | null, adopt: string | null = null): void {
  handovers.push({ keep, adopt });
}

/** Whose a ticket's recording is now; null when that person signed out or was replaced. */
function ticketOwner(ticket: TakeTicket): string | null {
  let whose = ticket.owner;
  for (const { keep, adopt } of handovers.slice(ticket.turn)) {
    if (whose !== null && whose !== keep) whose = whose === adopt ? keep : null;
  }
  return whose;
}

/** May the person signed in now see and hear this recording? */
export function ticketIsMine(ticket: TakeTicket): boolean {
  return ticket.owner === null ? owner === null : ticketOwner(ticket) === owner && owner !== null;
}

/** Erase every take that is not `keep`'s (null: all). `adopt`: rows that become `keep`'s. */
export function eraseOtherTakes(keep: string | null, adopt: string | null = null): Promise<void> {
  handOverTakes(keep, adopt);
  return inLine(async () => {
    const found = await rows.all();
    await rows.remove(found.filter((r) => r.owner !== keep && r.owner !== adopt).map((r) => r.id));
    if (keep === null || adopt === null) return;
    for (const row of found) {
      if (row.owner !== adopt) continue;
      await rows.put({ ...row, owner: keep, id: keep + row.id.slice(adopt.length) });
      await rows.remove([row.id]);
    }
  }).catch(() => { /* no database in this browser: nothing was kept */ });
}

const sizeOf = (value: unknown): number =>
  value instanceof Blob ? value.size
    : value && typeof value === 'object' ? Object.values(value).reduce<number>((sum, v) => sum + (v instanceof Blob ? v.size : 0), 0)
      : 0;

/** Save one take. False when this browser could not keep it. */
export async function keepTake(shelf: string, id: string, value: unknown, ticket = takeTicket()): Promise<boolean> {
  const mine = ticketOwner(ticket); // settled now, not when its turn comes
  if (mine === null) return false;
  const row: TakeRow = { id: `${mine}/${shelf}/${id}`, owner: mine, shelf, savedAt: Date.now(), bytes: sizeOf(value), value };
  try {
    return await inLine(async () => {
      await rows.put(row);
      let total = 0;
      const old = (await rows.all())
        .filter((r) => r.owner === mine)
        .sort((a, b) => b.savedAt - a.savedAt)
        .filter((r, n) => (total += r.bytes) > MAX_TAKE_BYTES || n >= MAX_TAKES)
        .filter((r) => r.id !== row.id); // the newest always stays
      await rows.remove(old.map((r) => r.id));
      return true;
    });
  } catch {
    return false; // private window, or the disk is full
  }
}

export function dropTakes(shelf: string, ids: string[]): void {
  const mine = owner;
  if (mine === null || !ids.length) return;
  void inLine(() => rows.remove(ids.map((id) => `${mine}/${shelf}/${id}`))).catch(() => {});
}

/** This account's takes on a shelf, oldest first. */
export async function readTakes(shelf: string): Promise<unknown[]> {
  const mine = owner;
  if (mine === null) return [];
  try {
    const found = await inLine(() => rows.all());
    if (owner !== mine) return [];
    return found.filter((r) => r.owner === mine && r.shelf === shelf).sort((a, b) => a.savedAt - b.savedAt).map((r) => r.value);
  } catch {
    return [];
  }
}

export function swapTakeRowsForTest(next: TakeRows): void {
  rows = next;
  owner = null;
  handovers.length = 0;
  line = Promise.resolve();
}
