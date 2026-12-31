/**
 * Tracks that move together: mute, solo or turn one down and the rest follow.
 *
 * The group is written on each track (`data.group`), so it is saved, undone and
 * reordered with them and there is no second list to keep in step.
 */
import type { StudioTrack } from '@/hooks/useTracks';

export interface TrackGroup { id: string; name: string; color: string }

const COLORS = ['#f59e0b', '#22c55e', '#ec4899', '#8b5cf6', '#06b6d4', '#ef4444'];
/** A fader at the bottom still remembers the balance on the way back up. */
const FLOOR = 0.001;

export function groupOf(track: { data?: unknown } | null | undefined): TrackGroup | null {
  const g = (track?.data as { group?: Partial<TrackGroup> } | undefined)?.group;
  if (!g || typeof g.id !== 'string') return null;
  // Project files come from anywhere.
  return { id: g.id, name: String(g.name ?? 'Group').slice(0, 40), color: COLORS.includes(g.color ?? '') ? g.color! : COLORS[0] };
}

const withGroup = (track: StudioTrack, group: TrackGroup | null): StudioTrack => {
  const { group: _old, ...data } = (track.data ?? {}) as Record<string, unknown>;
  return { ...track, data: group ? { ...data, group } : data };
};

/** A group of one is no group. */
function dropLoners(tracks: StudioTrack[]): StudioTrack[] {
  const size = new Map<string, number>();
  for (const t of tracks) { const g = groupOf(t); if (g) size.set(g.id, (size.get(g.id) ?? 0) + 1); }
  return tracks.map((t) => { const g = groupOf(t); return g && size.get(g.id) === 1 ? withGroup(t, null) : t; });
}

/** Groups these tracks and brings them together, where the first of them is. */
export function groupTracks(tracks: StudioTrack[], ids: string[], name: string): StudioTrack[] {
  const members = tracks.filter((t) => ids.includes(t.id));
  if (members.length < 2) return tracks;
  const used = new Set(tracks.map((t) => groupOf(t)?.color));
  const group: TrackGroup = {
    id: crypto.randomUUID(), name: name.trim().slice(0, 40) || 'Group', color: COLORS.find((c) => !used.has(c)) ?? COLORS[0],
  };
  const joined = members.map((t) => withGroup(t, group));
  return dropLoners(tracks.flatMap((t) => (t === members[0] ? joined : members.includes(t) ? [] : [t])));
}

export function ungroupTracks(tracks: StudioTrack[], groupId: string): StudioTrack[] {
  return tracks.map((t) => (groupOf(t)?.id === groupId ? withGroup(t, null) : t));
}

/** What an edit to one track means for the rest of its group. */
export function followGroup(tracks: StudioTrack[], id: string, updates: Partial<StudioTrack>): StudioTrack[] {
  const [key, ...more] = Object.keys(updates) as Array<keyof StudioTrack>;
  const leader = tracks.find((t) => t.id === id);
  const group = groupOf(leader);
  // An edit of several settings at once is meant for that one track (the AI mix sets each in turn).
  if (!leader || !group || more.length || !['muted', 'solo', 'volume'].includes(key)) return tracks;
  const by = Math.max(FLOOR, updates.volume ?? 0) / Math.max(FLOOR, leader.volume ?? 0.8);
  return tracks.map((t) => {
    if (t.id === id || groupOf(t)?.id !== group.id) return t;
    if (key === 'volume') return { ...t, volume: Math.max(0, Math.min(1, (t.volume ?? 0.8) * by)) };
    return { ...t, [key]: updates[key] };
  });
}
