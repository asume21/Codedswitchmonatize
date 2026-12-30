import { describe, expect, it } from 'vitest';
import {
  addEmptyClip, clipsOf, crossfadeClip, deleteClip, fadeClip, moveClip, pasteClip, piecesOf, resizeClip, snapBeatsFor, splitClip, trimClipStart, type ClipTrack,
} from '../trackClips';

const n = (step: number, length = 1, id = `n${step}`) => ({ id, note: 'C', octave: 4, step, length, velocity: 100 });
const notes = (...list: ReturnType<typeof n>[]): ClipTrack => ({ id: 't', name: 'Keys', notes: list, lengthBars: 4 });
const voice: ClipTrack = { id: 'v', name: 'Voice', audioUrl: '/a.wav', startBar: 1, lengthBars: 4 };
const after = (t: ClipTrack, edit: object | null): ClipTrack => { expect(edit).not.toBeNull(); return { ...t, ...edit }; };
const spans = (t: ClipTrack) => clipsOf(t).map((c) => [c.startBeat, c.endBeat]);

describe('cutting audio', () => {
  it('plays on from the same place after the cut', () => {
    const cut = after(voice, splitClip(voice, clipsOf(voice)[0].id, 7.3));
    const [a, b] = clipsOf(cut);
    expect([a.startBeat, a.endBeat, a.offsetBeat]).toEqual([4, 7.3, 0]);
    expect([b.startBeat, b.endBeat]).toEqual([7.3, 20]);
    expect(b.offsetBeat).toBeCloseTo(3.3);
    expect(a.id).not.toBe(b.id);
    expect(a.fadeOutBeats).toBe(0); // still one recording: no dip at the join
  });

  it('softens the edge once the pieces are apart', () => {
    const cut = after(voice, splitClip(voice, clipsOf(voice)[0].id, 8));
    const moved = after(cut, moveClip(cut, clipsOf(cut)[1].id, 12));
    const [a, b] = clipsOf(moved);
    expect(a.fadeOutBeats).toBeGreaterThan(0);
    expect(b.fadeInBeats).toBeGreaterThan(0);
    expect(b.offsetBeat).toBe(4);
  });

  it('does not cut outside the clip', () => {
    expect(splitClip(voice, clipsOf(voice)[0].id, 2)).toBeNull();
    expect(splitClip(voice, clipsOf(voice)[0].id, 4)).toBeNull();
    expect(splitClip(voice, 'gone', 8)).toBeNull();
  });

  it('stays empty when its last piece is deleted', () => {
    const empty = after({ ...voice, payload: { audioUrl: '' } }, deleteClip(voice, clipsOf(voice)[0].id));
    expect(empty.audioUrl).toBe('');
    expect(empty.clips).toEqual([]);
  });

  it('gives back the sound when a shortened edge is pulled out again', () => {
    const id = clipsOf(voice)[0].id;
    const short = after(voice, resizeClip(voice, id, 8));
    const long = after(short, resizeClip(short, id, 20));
    expect(spans(long)).toEqual([[4, 20]]);
    expect(clipsOf(long)[0].offsetBeat).toBe(0);
  });

  it('uses the real length of the recording when the track does not know it', () => {
    expect(clipsOf(voice, { audioBeats: 10 })[0].endBeat).toBe(14);
  });
});

describe('cutting notes', () => {
  it('keeps every note where it was, and moves only the piece that is dragged', () => {
    const t = notes(n(0), n(4.5), n(16), n(20));
    const cut = after(t, splitClip(t, clipsOf(t)[0].id, 4));
    expect(cut.notes!.map((x) => x.step)).toEqual([0, 4.5, 16, 20]);
    const moved = after(cut, moveClip(cut, clipsOf(cut)[1].id, 6));
    expect(moved.notes!.map((x) => x.step)).toEqual([0, 4.5, 24, 28]);
  });

  it('takes the notes with a deleted piece, and stops one ringing into it', () => {
    const t = notes(n(0), n(14, 6), n(17));
    const cut = after(t, splitClip(t, clipsOf(t)[0].id, 4));
    const left = after(cut, deleteClip(cut, clipsOf(cut)[1].id));
    expect(left.notes!.map((x) => [x.step, x.length])).toEqual([[0, 1], [14, 2]]);
  });

  it('copies with new note ids, over what was there', () => {
    const t = notes(n(0), n(1), n(18));
    const cut = after(t, splitClip(t, clipsOf(t)[0].id, 4));
    const pasted = after(cut, pasteClip(cut, piecesOf(cut)[0], 4));
    expect(pasted.notes!.map((x) => x.step).sort((a, b) => a - b)).toEqual([0, 1, 16, 17]);
    expect(new Set(pasted.notes!.map((x) => x.id)).size).toBe(4);
  });

  it('makes room when a clip lands on another', () => {
    const t = notes(n(0), n(16), n(32));
    let cut = after(t, splitClip(t, clipsOf(t)[0].id, 4));
    cut = after(cut, splitClip(cut, clipsOf(cut)[1].id, 8));
    const moved = after(cut, moveClip(cut, clipsOf(cut)[2].id, 4));
    expect(moved.notes!.map((x) => x.step)).toEqual([0, 16]);
    expect(moved.notes!.map((x) => x.id)).toEqual(['n0', 'n32']);
  });

  it('shows notes written later where there was no clip', () => {
    const t = notes(n(0), n(16));
    const cut = after(t, splitClip(t, clipsOf(t)[0].id, 4));
    const gone = after(cut, deleteClip(cut, clipsOf(cut)[1].id));
    const written = { ...gone, notes: [...gone.notes!, n(40)] };
    expect(spans(written)).toEqual([[0, 4], [8, 12]]);
    expect(piecesOf(written).flatMap((p) => p.notes)).toHaveLength(2);
  });

  it('never loses or doubles a note, whatever is done', () => {
    const t = notes(...Array.from({ length: 64 }, (_, i) => n(i * 0.75, 0.5)));
    let cur = t;
    for (const beat of [1.1, 3, 3.33, 7.777, 10]) {
      const clip = clipsOf(cur).find((c) => c.startBeat < beat && c.endBeat > beat)!;
      cur = after(cur, splitClip(cur, clip.id, beat));
    }
    expect(cur.notes!.map((x) => x.id)).toEqual(t.notes!.map((x) => x.id));
    cur.notes!.forEach((x, i) => expect(x.step).toBeCloseTo(i * 0.75));
  });

  it('keeps audio and notes on their own kinds of track', () => {
    expect(pasteClip(voice, piecesOf(notes(n(0)))[0], 0)).toBeNull();
    expect(pasteClip(notes(n(0)), piecesOf(voice)[0], 0)).toBeNull();
    expect(addEmptyClip(voice, 0, 4)).toBeNull();
    expect(addEmptyClip(notes(n(0)), 0, 4)).toBeNull();
    expect(addEmptyClip(notes(n(0)), 32, 16)).not.toBeNull();
  });
});

it('the grid gets finer as you zoom in', () => {
  expect([2, 28, 100, 300, 1792].map(snapBeatsFor)).toEqual([4, 1, 0.25, 1 / 16, 1 / 64]);
});

describe('changing the tempo after cutting', () => {
  const cut = after(voice, splitClip(voice, clipsOf(voice)[0].id, 8, { bpm: 120 })); // 2 s into the recording
  const seconds = (bpm: number) => clipsOf(cut, { bpm }).map((c) => [c.startBeat, c.offsetBeat * 60 / bpm, (c.endBeat - c.startBeat) * 60 / bpm]);

  it('each piece reads the same part of the recording', () => {
    expect(seconds(120)).toEqual([[4, 0, 2], [8, 2, 6]]);
    expect(seconds(60)).toEqual([[4, 0, 2], [8, 2, 6]]);
  });

  it('pieces never play over each other when the song speeds up', () => {
    const [a, b] = clipsOf(cut, { bpm: 240 });
    expect(a.endBeat).toBe(b.startBeat);
    expect(b.offsetBeat).toBe(8); // still 2 s
    expect(a.fadeOutBeats).toBeGreaterThan(0);
  });

  it('comes back exactly when the tempo does', () => {
    expect(clipsOf(cut, { bpm: 120 })).toEqual(cut.clips);
  });
});

describe('crossfade', () => {
  // 16 beats recorded; beats 6 to 8 of the song are cut out and the rest pulled up to close the gap.
  const id = clipsOf(voice)[0].id;
  const one = after(voice, splitClip(voice, id, 8));
  const two = after(one, splitClip(one, clipsOf(one)[1].id, 10));
  const gone = after(two, deleteClip(two, clipsOf(two)[1].id));
  const closed = after(gone, moveClip(gone, clipsOf(gone)[1].id, 8));
  const faded = after(closed, crossfadeClip(closed, id, 16));

  it('both clips sound through the join, and each word stays where it was', () => {
    const [a, b] = clipsOf(faded);
    expect([a.startBeat, a.endBeat, a.fadeOutBeats]).toEqual([4, 8.125, 0.25]);
    expect([b.startBeat, b.offsetBeat, b.fadeInBeats]).toEqual([7.875, 5.875, 0.25]);
    expect(b.offsetBeat - b.startBeat).toBe(clipsOf(closed)[1].offsetBeat - 8);
  });

  it('uses whichever side has sound to spare, and refuses when neither has', () => {
    const [a, b] = clipsOf(after(closed, crossfadeClip(closed, id, 4))); // nothing recorded past the first clip
    expect([a.endBeat, b.startBeat]).toEqual([8, 7.75]);
    const fresh = { ...closed, clips: [clipsOf(closed)[0], { ...clipsOf(closed)[1], offsetBeat: 0 }] };
    expect(crossfadeClip(fresh, id, 4)).toBeNull();
  });

  it('refuses clips that are apart, last, or still one recording', () => {
    expect(crossfadeClip(gone, id, 16)).toBeNull();
    expect(crossfadeClip(closed, clipsOf(closed)[1].id, 16)).toBeNull();
    expect(crossfadeClip(one, id, 16)).toBeNull();
  });

  it('is still a crossfade when the song speeds up', () => {
    const at120 = after(closed, crossfadeClip(closed, id, 16, { bpm: 120 }));
    const [a, b] = clipsOf(at120, { bpm: 150 });
    expect(a.endBeat - b.startBeat).toBeCloseTo(b.fadeInBeats);
    expect(a.fadeOutBeats).toBeCloseTo(b.fadeInBeats);
  });

  it('goes away cleanly when a clip is moved off or deleted', () => {
    const apart = after(faded, moveClip(faded, clipsOf(faded)[1].id, 12));
    expect(clipsOf(apart)[1].startBeat).toBe(12);
    expect(clipsOf(after(faded, deleteClip(faded, id)))).toHaveLength(1);
  });
});

describe('the left edge and fades', () => {
  const id = clipsOf(voice)[0].id;

  it('trims into a recording and can be pulled back out, never past its start', () => {
    const short = after(voice, trimClipStart(voice, id, 7));
    expect([clipsOf(short)[0].startBeat, clipsOf(short)[0].offsetBeat]).toEqual([7, 3]);
    const back = after(short, trimClipStart(short, id, 0));
    expect([clipsOf(back)[0].startBeat, clipsOf(back)[0].offsetBeat]).toEqual([4, 0]);
  });

  it('keeps the remaining notes in place', () => {
    const t = notes(n(0), n(6), n(20));
    const clip = clipsOf(t)[0].id;
    const cut = after(t, trimClipStart(t, clip, 1));
    expect(cut.notes!.map((x) => x.step)).toEqual([6, 20]);
    const wider = after(cut, trimClipStart(cut, clip, 0));
    expect(wider.notes!.map((x) => x.step)).toEqual([6, 20]);
  });

  it('a drawn fade stays on its own end when the clip is cut', () => {
    const fadedIn = after(voice, fadeClip(voice, id, { fadeInBeats: 2 }));
    const faded = after(fadedIn, fadeClip(fadedIn, id, { fadeOutBeats: 99 }));
    expect([clipsOf(faded)[0].fadeInBeats, clipsOf(faded)[0].fadeOutBeats]).toEqual([2, 14]);
    const gentle = after(faded, fadeClip(faded, id, { fadeOutBeats: 3 }));
    const [a, b] = clipsOf(after(gentle, splitClip(gentle, id, 12)));
    expect([a.fadeInBeats, a.fadeOutBeats, b.fadeInBeats, b.fadeOutBeats]).toEqual([2, 0, 0, 3]);
    expect(fadeClip(notes(n(0)), clipsOf(notes(n(0)))[0].id, { fadeInBeats: 1 })).toBeNull();
  });
});
