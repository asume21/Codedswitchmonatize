/**
 * Tells iOS this page plays music. Left alone, Safari treats Web Audio like a
 * ringtone: Silent Mode mutes the whole app while other music apps still play.
 *
 * A 'playback' page may not open the microphone, so the type changes while any
 * mic is open and changes back when the last one closes. Other browsers have no
 * `navigator.audioSession`, and nothing happens there.
 *
 * The change goes on the MediaDevices prototype. WebKit can garbage-collect the
 * `navigator.mediaDevices` object and hand back a fresh one, dropping anything
 * set on it; every mic was then refused, because the type stayed 'playback'.
 */
type SessionType = 'playback' | 'play-and-record';

export function installAudioSession(nav: Navigator = navigator): void {
  const session = (nav as { audioSession?: { type: string } }).audioSession;
  if (!session) return;
  const set = (type: SessionType) => {
    try { session.type = type; } catch { /* the browser keeps its default */ }
  };
  set('playback');

  const devices = nav.mediaDevices;
  if (!devices?.getUserMedia) return;
  const proto = Object.getPrototypeOf(devices) as MediaDevices | null;
  const target = proto && 'getUserMedia' in proto ? proto : devices;
  const open = target.getUserMedia;
  let inUse = 0;
  const release = () => {
    inUse--;
    if (inUse === 0) set('playback');
  };

  target.getUserMedia = async function (this: MediaDevices, constraints) {
    if (!constraints?.audio) return open.call(this, constraints);
    inUse++;
    set('play-and-record');
    let stream: MediaStream;
    try {
      stream = await open.call(this, constraints);
    } catch (err) {
      release();
      throw err;
    }
    const live = new Set(stream.getAudioTracks());
    if (live.size === 0) release();
    for (const track of [...live]) {
      const closed = () => {
        if (live.delete(track) && live.size === 0) release();
      };
      // stop() does not fire 'ended'; unplugging or a revoked permission does.
      const stop = track.stop.bind(track);
      track.stop = () => { stop(); closed(); };
      track.addEventListener('ended', closed);
    }
    return stream;
  };
}

/** A call or Siri leaves iOS audio 'interrupted'; the next tap brings it back. */
export function resumeAfterInterruption(ctx: AudioContext, doc: Document = document): void {
  doc.addEventListener('click', () => {
    if ((ctx.state as string) === 'interrupted') void ctx.resume().catch(() => { /* next tap */ });
  }, true);
}
