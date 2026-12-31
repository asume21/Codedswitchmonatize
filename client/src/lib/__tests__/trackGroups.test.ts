import { describe, expect, it } from 'vitest';
import type { StudioTrack } from '@/hooks/useTracks';
import { gridBeatsFor, gridLineBeats, onGrid, readGrid } from '../trackClips';
import { followGroup, groupOf, groupTracks, ungroupTracks } from '../trackGroups';

const t = (id: string, volume = 0.8, data: object = {}) => ({ id, name: id, volume, muted: false, solo: false, data }) as unknown as StudioTrack;
const all = groupTracks([t('kick', 0.8), t('piano'), t('snare', 0.4), t('voice')], ['kick', 'snare'], 'Drums');
const get = (list: StudioTrack[], id: string) => list.find((x) => x.id === id)!;

describe('track groups', () => {
  it('brings the tracks together and names them', () => {
    expect(all.map((x) => x.id)).toEqual(['kick', 'snare', 'piano', 'voice']);
    expect(groupOf(all[1])).toMatchObject({ name: 'Drums' });
    expect(groupOf(all[2])).toBeNull();
  });

  it('mutes, solos and turns down the whole group, and nothing else', () => {
    expect(followGroup(all, 'kick', { muted: true }).map((x) => x.muted)).toEqual([false, true, false, false]); // kick itself is the caller's edit
    expect(get(followGroup(all, 'snare', { solo: true }), 'kick').solo).toBe(true);
    const down = followGroup(all, 'kick', { volume: 0.4 });
    expect(get(down, 'snare').volume).toBeCloseTo(0.2);
    expect(get(down, 'piano').volume).toBe(0.8);
    expect(followGroup(all, 'kick', { pan: 1 })).toBe(all);
    expect(followGroup(all, 'piano', { muted: true })).toBe(all);
  });

  it('keeps the balance through a fader pulled all the way down', () => {
    const at = (list: StudioTrack[], volume: number) => followGroup(list, 'kick', { volume }).map((x) => (x.id === 'kick' ? { ...x, volume } : x));
    const back = at(at(all, 0), 0.8);
    expect(get(back, 'snare').volume).toBeCloseTo(0.4);
  });

  it('is left alone by an edit meant for one track', () => {
    expect(followGroup(all, 'kick', { volume: 0.1, pan: 0 })).toBe(all);
  });

  it('comes apart, and a group of one is no group', () => {
    expect(ungroupTracks(all, groupOf(all[0])!.id).some((x) => groupOf(x))).toBe(false);
    const moved = groupTracks(all, ['snare', 'piano'], 'Other');
    expect(groupOf(get(moved, 'kick'))).toBeNull();
    expect(groupTracks(all, ['kick'], 'x')).toBe(all);
  });

  it('reads nothing hostile from a project file', () => {
    const g = groupOf({ data: { group: { id: 'x', name: 'n'.repeat(900), color: 'red;background:url(//evil)' } } })!;
    expect(g.name).toHaveLength(40);
    expect(g.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(groupOf({ data: { group: { id: {} } } })).toBeNull();
  });
});

describe('the grid', () => {
  it('fits three triplets where two notes were', () => {
    expect(gridBeatsFor({ size: '1/8', triplet: true }, 100) * 3).toBeCloseTo(1);
    expect(gridBeatsFor({ size: '1/16', triplet: true }, 100) * 6).toBeCloseTo(1);
    expect(gridBeatsFor({ size: '1 bar', triplet: true }, 100)).toBe(4);
    expect(gridBeatsFor({ size: 'auto', triplet: false }, 100)).toBe(0.25);
  });

  it('draws only lines you can tell apart, and always one on the bar', () => {
    for (const triplet of [false, true]) for (const px of [2, 7, 13, 28, 60, 400]) {
      const lines = gridLineBeats(gridBeatsFor({ size: '1/16', triplet }, px), px);
      expect(onGrid(4, lines)).toBe(true);
      expect(lines === 4 || lines * px >= 10).toBe(true);
    }
  });

  it('opens a file with a grid it does not know on auto', () => {
    expect(readGrid({ size: 'constructor', triplet: 'yes' })).toEqual({ size: 'auto', triplet: false });
    expect(readGrid(null)).toEqual({ size: 'auto', triplet: false });
  });
});
