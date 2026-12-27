import type { StudioTrack } from '@/hooks/useTracks';
import { createTrackPayload, type TrackNote } from '@/types/studioTracks';
import type { GeneratorType, OrganismSnapshot } from '@/stores/useStudioStore';

/**
 * Puts an Organism beat into the MIX project as its own set of tracks.
 *
 * A set you have edited is never touched. The same beat sent again only replaces
 * its own untouched set, so sending it twice does not pile up copies.
 */
const PARTS: Array<{ role: GeneratorType; name: string; fallbackInstrument: string }> = [
  { role: 'drum', name: 'Drums', fallbackInstrument: 'drums' },
  { role: 'bass', name: 'Bass', fallbackInstrument: 'bass' },
  { role: 'chord', name: 'Chords', fallbackInstrument: 'keys' },
  { role: 'melody', name: 'Melody', fallbackInstrument: 'piano' },
  { role: 'texture', name: 'Pads', fallbackInstrument: 'synth' },
];

export const TAKE_ID = 'organism-take-';

/** One recorded take: its parts carry this id, its recordings start with it. */
export function takeRunId(sessionId: string): string {
  return `${TAKE_ID}${sessionId}`;
}

interface ImportMark { organismRunId: string; notesAsSent: string; partsInSet: number }

function markOf(track: StudioTrack): ImportMark | null {
  const data = (track.data ?? (track as { payload?: { data?: unknown } }).payload?.data) as Partial<ImportMark> | undefined;
  return data?.organismRunId && typeof data.notesAsSent === 'string' ? (data as ImportMark) : null;
}

function fingerprint(notes: TrackNote[] = []): string {
  return notes.map((n) => `${n.note}${n.octave}@${n.step}+${n.length}v${n.velocity}`).sort().join(' ');
}

export interface OrganismImport {
  tracks: StudioTrack[];
  /** Tracks added; empty when this exact beat is already in the project. */
  added: StudioTrack[];
  beatName: string;
  /** Earlier Organism beats and takes silenced so two don't play at once. */
  mutedBeats: boolean;
}

export function importOrganismBeat(project: StudioTrack[], snapshot: OrganismSnapshot): OrganismImport {
  const runId = snapshot.runId ?? snapshot.id;
  const parts = PARTS.filter(({ role }) => snapshot.tracks[role]?.length);
  const notesFor = (role: GeneratorType) => snapshot.tracks[role] as unknown as TrackNote[];
  const incoming = parts.map(({ role }) => fingerprint(notesFor(role)));

  const sameBeat = project.filter((t) => markOf(t)?.organismRunId === runId);
  const alreadyHere = parts.length > 0 && incoming.every((f) => sameBeat.some((t) => markOf(t)!.notesAsSent === f));
  const untouched = sameBeat.length > 0
    && sameBeat.length === markOf(sameBeat[0])!.partsInSet
    && sameBeat.every((t) => fingerprint(t.notes) === markOf(t)!.notesAsSent);

  const base = `${snapshot.label ?? 'Organism'} ${Math.round(snapshot.bpm)}`;
  if (!parts.length || alreadyHere) return { tracks: project, added: [], beatName: base, mutedBeats: false };

  const kept = untouched ? project.filter((t) => !sameBeat.includes(t)) : project;
  let beatName = base;
  for (let n = 2; kept.some((t) => t.name?.endsWith(` · ${beatName}`)); n++) beatName = `${base} (${n})`;

  const added = parts.map(({ role, name, fallbackInstrument }, i): StudioTrack => {
    const notes = notesFor(role);
    const type = role === 'drum' ? 'beat' : 'midi';
    const mark: ImportMark = { organismRunId: runId, notesAsSent: incoming[i], partsInSet: parts.length };
    return {
      id: `organism-${role}-${snapshot.id}`,
      name: `${name} · ${beatName}`,
      kind: type,
      type,
      instrument: snapshot.instruments?.[role] ?? fallbackInstrument,
      notes,
      volume: 0.8,
      pan: 0,
      muted: snapshot.mutedParts?.includes(role) ?? false,
      solo: false,
      lengthBars: snapshot.bars ?? Math.max(1, Math.ceil(Math.max(...notes.map((n) => (n.step ?? 0) + (n.length ?? 1))) / 16)),
      startBar: 0,
      source: 'organism',
      bpm: snapshot.bpm,
      payload: createTrackPayload({ type }),
      data: role === 'drum' && snapshot.kit ? { ...mark, kit: snapshot.kit } : mark,
      sendA: -60,
      sendB: -60,
      ...snapshot.mix?.[role],
    } as StudioTrack;
  });

  // A take's voice and beat recordings belong to its parts: takeTrackId() below.
  const isOtherBeat = (t: StudioTrack) => !t.muted
    && (markOf(t) !== null || (t.id.startsWith(TAKE_ID) && !t.id.startsWith(`${runId}-`)));
  return {
    tracks: [...kept.map((t) => (isOtherBeat(t) ? { ...t, muted: true } : t)), ...added],
    added,
    beatName,
    mutedBeats: kept.some(isOtherBeat),
  };
}
