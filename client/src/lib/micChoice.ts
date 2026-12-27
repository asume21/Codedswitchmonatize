/**
 * Which microphone the site listens to. One choice for the whole studio:
 * everything that opens a mic calls openMic(), so an interface picked in the
 * Organism is also what the booth, the monitor and MIX record from.
 *
 * It belongs to this device, not to the account: browsers give each device its
 * own ids for the same microphone.
 */
const KEY = 'studio:microphone';

export interface MicChoice { id: string; label: string }

const chosenListeners = new Set<() => void>();
const openedListeners = new Set<() => void>();
const listenTo = (set: Set<() => void>, callback: () => void) => {
  set.add(callback);
  return () => { set.delete(callback); };
};
export const onMicChosen = (callback: () => void) => listenTo(chosenListeners, callback);
/** Mic names stay hidden until one has been opened, so lists refresh after this. */
export const onMicOpened = (callback: () => void) => listenTo(openedListeners, callback);

let cached: { text: string | null; choice: MicChoice | null } = { text: null, choice: null };

export function chosenMic(): MicChoice | null {
  let text: string | null = null;
  try { text = localStorage.getItem(KEY); } catch { /* storage blocked: this page's default */ }
  if (text === cached.text) return cached.choice;
  let choice: MicChoice | null = null;
  try {
    const raw = JSON.parse(text ?? 'null') as Partial<MicChoice> | null;
    if (typeof raw?.id === 'string' && raw.id) choice = { id: raw.id, label: String(raw.label ?? '').slice(0, 200) };
  } catch { /* damaged: default */ }
  cached = { text, choice };
  return choice;
}

export function chooseMic(choice: MicChoice | null): void {
  try {
    if (choice) localStorage.setItem(KEY, JSON.stringify(choice));
    else localStorage.removeItem(KEY);
  } catch { /* storage blocked */ }
  chosenListeners.forEach((l) => l());
}

/** The mics a person would recognise; the browser's own "default" entries repeat one of them. */
export async function listMics(): Promise<MicChoice[]> {
  const devices = await navigator.mediaDevices?.enumerateDevices?.().catch(() => []) ?? [];
  return devices
    .filter((d) => d.kind === 'audioinput' && d.label && d.deviceId && !['default', 'communications'].includes(d.deviceId))
    .map((d) => ({ id: d.deviceId, label: d.label }));
}

const isMissing = (err: unknown) => ['OverconstrainedError', 'NotFoundError'].includes((err as { name?: string } | null)?.name ?? '');

/** The chosen mic; the default one when it is unplugged, rather than no sound at all. */
export async function openMic(audio: MediaTrackConstraints): Promise<MediaStream> {
  const open = (id?: string) => navigator.mediaDevices.getUserMedia({ audio: id ? { ...audio, deviceId: { exact: id } } : audio });
  const stream = await (async () => {
    const chosen = chosenMic();
    if (!chosen) return open();
    try {
      return await open(chosen.id);
    } catch (err) {
      if (!isMissing(err)) throw err;
    }
    // Plugged into another socket it can come back under a new id.
    const same = (await listMics()).find((m) => m.label === chosen.label && m.id !== chosen.id);
    return open(same?.id);
  })();
  openedListeners.forEach((l) => l());
  return stream;
}

/** The voice as the mic hears it. Call processing eats held notes and pumps the level. */
export const RAW_VOICE: MediaTrackConstraints = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
