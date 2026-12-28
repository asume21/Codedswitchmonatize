/**
 * A guest's recordings stay on their own device until they have an account.
 *
 * They play from a `blob:` address, which dies with the page, so each one carries
 * its id in the address (`blob:…#local-<id>`). The audio itself is in the take
 * vault; after a refresh the same id gets a new address. Saving to an account
 * uploads them and swaps in the permanent address.
 */
import { keepTake, readTakes } from './takeVault';

const SHELF = 'project-audio';
const LOCAL = /blob:[^"'\\\s]*#local-([\w-]+)/g;

interface Kept { id: string; name: string; blob: Blob }

const kept = new Map<string, Kept>();
/** Where each one plays from now: this page's `blob:` address, or the uploaded file. */
const address = new Map<string, string>();

function open(row: Kept): string {
  const url = `${URL.createObjectURL(row.blob)}#local-${row.id}`;
  kept.set(row.id, row);
  address.set(row.id, url);
  return url;
}

export async function keepLocalAudio(blob: Blob, name: string): Promise<string> {
  const row = { id: crypto.randomUUID(), name, blob };
  const url = open(row);
  await keepTake(SHELF, row.id, row); // a full or private browser: it still plays until the page closes
  return url;
}

/** Bring back what this browser kept. Call before reading saved work. */
export async function loadLocalAudio(): Promise<void> {
  for (const row of (await readTakes(SHELF)) as Kept[]) {
    if (row?.blob instanceof Blob && !address.has(row.id)) open(row);
  }
}

/** The same data, with every recording's address as it is now. */
export function withLiveAudio<T>(data: T): T {
  const text = JSON.stringify(data);
  if (!text?.includes('#local-')) return data;
  const live = text.replace(LOCAL, (old, id) => address.get(id) ?? old);
  return live === text ? data : JSON.parse(live);
}

/** Upload every recording `data` uses that is only on this device. Throws if one will not go. */
export async function uploadLocalAudio(data: unknown, upload: (blob: Blob, name: string) => Promise<string>): Promise<void> {
  const ids = new Set([...(JSON.stringify(data) ?? '').matchAll(LOCAL)].map((m) => m[1]));
  for (const id of ids) {
    const row = kept.get(id);
    if (!row || !address.get(id)?.startsWith('blob:')) continue;
    address.set(id, await upload(row.blob, row.name));
  }
}
