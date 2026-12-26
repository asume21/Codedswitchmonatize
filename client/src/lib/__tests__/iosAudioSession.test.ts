// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { installAudioSession, resumeAfterInterruption } from '../iosAudioSession';

const track = () => Object.assign(new EventTarget(), { stop: vi.fn() }) as unknown as MediaStreamTrack;
function phone(open: () => Promise<unknown>) {
  const session = { type: 'auto' };
  const nav = { audioSession: session, mediaDevices: { getUserMedia: open } } as unknown as Navigator;
  installAudioSession(nav);
  return { session, mic: () => nav.mediaDevices.getUserMedia({ audio: true }) };
}

describe('iPhone audio session', () => {
  it('plays as music, and allows the mic only while one is open', async () => {
    const tracks = [track(), track()];
    let n = 0;
    const seen: string[] = [];
    const p = phone(async () => { seen.push(p.session.type); const t = tracks[n++]; return { getAudioTracks: () => [t] }; });
    expect(p.session.type).toBe('playback');
    await p.mic();
    await p.mic();
    expect(seen).toEqual(['play-and-record', 'play-and-record']);
    tracks[0].stop();
    tracks[0].stop();
    expect(p.session.type).toBe('play-and-record');
    tracks[1].dispatchEvent(new Event('ended'));
    expect(p.session.type).toBe('playback');
  });

  it('still allows the mic after Safari rebuilds navigator.mediaDevices', async () => {
    // WebKit can garbage-collect that object; the next read is a fresh one that
    // has lost anything assigned to it. Only the prototype's changes survive.
    const session = { type: 'auto' };
    const mic = track();
    let typeAtOpen = '';
    class Devices {
      async getUserMedia() { typeAtOpen = session.type; return { getAudioTracks: () => [mic] }; }
    }
    const nav = { audioSession: session, get mediaDevices() { return new Devices(); } } as unknown as Navigator;
    installAudioSession(nav);
    await nav.mediaDevices.getUserMedia({ audio: true });
    expect(typeAtOpen).toBe('play-and-record');
    mic.stop();
    expect(session.type).toBe('playback');
  });

  it('goes back to playback when the mic is refused', async () => {
    const p = phone(async () => { throw new Error('denied'); });
    await expect(p.mic()).rejects.toThrow('denied');
    expect(p.session.type).toBe('playback');
  });

  it('does nothing in browsers without audio sessions', () => {
    const open = vi.fn();
    const nav = { mediaDevices: { getUserMedia: open } } as unknown as Navigator;
    installAudioSession(nav);
    expect(nav.mediaDevices.getUserMedia).toBe(open);
  });

  it('a tap resumes interrupted audio, but not audio paused on purpose', () => {
    const ctx = { state: 'suspended', resume: vi.fn(async () => {}) };
    resumeAfterInterruption(ctx as unknown as AudioContext);
    document.body.click();
    expect(ctx.resume).not.toHaveBeenCalled();
    ctx.state = 'interrupted';
    document.body.click();
    expect(ctx.resume).toHaveBeenCalledOnce();
  });
});
