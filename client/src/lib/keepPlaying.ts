/**
 * Keeps the music going on a phone. Opening the mic makes a phone change its
 * sound to call mode, which can pause the page's audio, and an untouched screen
 * goes to sleep mid-take. Returns the cleanup.
 */
export function keepPlaying(ctx: BaseAudioContext & { resume(): Promise<void> }, doc: Document = document, nav: Navigator = navigator): () => void {
  let stopped = false;
  let lock: { release(): Promise<void>; released?: boolean } | null = null;

  const wake = () => {
    // 'interrupted' is what an iPhone calls it. Hidden pages are left alone: nobody is there.
    if (stopped || doc.hidden || (ctx.state as string) === 'running' || ctx.state === 'closed') return;
    void ctx.resume().catch(() => { /* a phone call holds it; the next try gets it */ });
  };
  const stayAwake = async () => {
    const wakeLock = (nav as { wakeLock?: { request(type: 'screen'): Promise<NonNullable<typeof lock>> } }).wakeLock;
    if (stopped || doc.hidden || !wakeLock || (lock && !lock.released)) return;
    try {
      const got = await wakeLock.request('screen');
      if (stopped) void got.release().catch(() => { /* already gone */ });
      else lock = got;
    } catch { /* low battery refuses it */ }
  };
  const onVisible = () => { wake(); void stayAwake(); }; // the lock ends whenever the page is hidden

  ctx.addEventListener('statechange', wake);
  doc.addEventListener('visibilitychange', onVisible);
  const timer = setInterval(wake, 500);
  onVisible();
  return () => {
    stopped = true;
    clearInterval(timer);
    ctx.removeEventListener('statechange', wake);
    doc.removeEventListener('visibilitychange', onVisible);
    void lock?.release().catch(() => { /* already gone */ });
  };
}
