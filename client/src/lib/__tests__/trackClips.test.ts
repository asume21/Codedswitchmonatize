import { describe, expect, it } from 'vitest';
import {
  addEmptyClip, clipsOf, deleteClip, moveClip, pasteClip, piecesOf, resizeClip, snapBeatsFor, splitClip, type ClipTrack,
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
    expect(clipsOf(voice, 10)[0].endBeat).toBe(14);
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
