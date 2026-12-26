/**
 * "Open the mixer" / "focus this track", sent while MIX isn't on screen.
 *
 * Only MIX listens for these and StudioShell unmounts MIX behind other tabs, so
 * from ASTUTELY they went nowhere. The shell keeps the request and opens MIX,
 * which replays it once it is listening.
 */
export const MIX_EVENTS = ['navigateToTab', 'studio:focusTrack'] as const;

let waiting: { type: string; detail: unknown }[] = [];

export function holdForMix(event: Event): void {
  waiting = [...waiting.filter((w) => w.type !== event.type), { type: event.type, detail: (event as CustomEvent).detail }];
}

export function replayForMix(): void {
  const events = waiting;
  waiting = [];
  for (const { type, detail } of events) window.dispatchEvent(new CustomEvent(type, { detail }));
}
