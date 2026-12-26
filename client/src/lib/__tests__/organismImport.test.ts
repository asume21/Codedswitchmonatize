import { describe, expect, it } from 'vitest';
import type { StudioTrack } from '@/hooks/useTracks';
import type { OrganismSnapshot } from '@/stores/useStudioStore';
import { importOrganismBeat, takeRunId } from '../organismImport';

const note = (id: string, step = 0) => ({ id, note: 'C', octave: 3, step, length: 1, velocity: 90 });
let n = 0;
const snap = (runId: string, extra: Partial<OrganismSnapshot> = {}): OrganismSnapshot => ({
  id: `s${n++}`, timestamp: 0, bpm: 91, key: 'C', keyMode: 'minor', source: 'organism', runId, label: 'Nas', bars: 4,
  tracks: { drum: [note('d')], bass: [note('b')], melody: [], texture: [], chord: [] }, ...extra,
});
const edit = (tracks: StudioTrack[], name: string) =>
  tracks.map((t) => (t.name === name ? { ...t, notes: [...t.notes, note('mine', 8)] } : t));

describe('importOrganismBeat', () => {
  it('adds a named track per part that played, with muted parts still muted', () => {
    const { tracks } = importOrganismBeat([], snap('r', { mutedParts: ['bass'] }));
    expect(tracks.map((t) => [t.name, t.type, t.muted])).toEqual([['Drums · Nas 91', 'beat', false], ['Bass · Nas 91', 'midi', true]]);
  });

  it("keeps the band's drum recordings on the drum track only", () => {
    const kit = { kick: { url: '/assets/drums/tight.wav', rate: 1 } };
    const { tracks } = importOrganismBeat([], snap('r', { kit }));
    expect(tracks.map((t) => t.data.kit)).toEqual([kit, undefined]);
  });

  it('never changes a beat you edited; a new one arrives beside it', () => {
    const edited = edit(importOrganismBeat([], snap('r1')).tracks, 'Bass · Nas 91');
    const { tracks, mutedBeats } = importOrganismBeat(edited, snap('r2'));
    expect(tracks).toHaveLength(4);
    expect(tracks[1].notes).toEqual(edited[1].notes);
    expect(tracks[2].name).toBe('Drums · Nas 91 (2)');
    expect([mutedBeats, tracks[0].muted, tracks[2].muted]).toEqual([true, true, false]);
  });

  it('the same beat sent again refreshes its untouched copy, but not an edited one', () => {
    const first = importOrganismBeat([], snap('r')).tracks;
    const longer = snap('r', { tracks: { drum: [note('d'), note('d2', 4)], bass: [note('b')], melody: [], texture: [], chord: [] } });
    expect(importOrganismBeat(first, longer).tracks).toHaveLength(2);
    expect(importOrganismBeat(edit(first, 'Drums · Nas 91'), longer).tracks).toHaveLength(4);
    expect(importOrganismBeat(first, snap('r')).added).toEqual([]);
  });

  it("a take keeps its own voice playing and mutes another take's", () => {
    const voice = (id: string) => ({ id: `${takeRunId(id)}-vocal`, name: id, notes: [], muted: false }) as unknown as StudioTrack;
    const { tracks } = importOrganismBeat([voice('a'), voice('b')], snap(takeRunId('b')));
    expect(tracks.slice(0, 2).map((t) => t.muted)).toEqual([true, false]);
  });

  it('leaves your own tracks alone', () => {
    const mine = { id: 'mine', name: 'Guitar', notes: [], muted: false } as unknown as StudioTrack;
    expect(importOrganismBeat([mine], snap('r')).tracks[0]).toBe(mine);
  });
});
