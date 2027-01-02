import type { StudioTrack } from '@/hooks/useTracks';
import { createArrangementClip, createTrackPayload, type ArrangementClip, type TrackNote } from '@/types/studioTracks';
import type { GeneratorType, OrganismSnapshot, SectionMarker } from '@/stores/useStudioStore';
import { nameSections } from './songSections';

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

const BEATS_PER_BAR = 4;
const STEPS_PER_BEAT = 4;
const barsOf = (snapshot: OrganismSnapshot, notes: TrackNote[]) =>
  snapshot.bars ?? Math.max(1, Math.ceil(Math.max(...notes.map((n) => (n.step ?? 0) + (n.length ?? 1))) / 16));

function namedSections(snapshot: OrganismSnapshot) {
  const sections = snapshot.sections ?? [];
  const names = nameSections(sections.map((s) => s.name));
  return sections.map(({ startBar }, i) => ({ ...names[i], startBeat: startBar * BEATS_PER_BAR, endBar: sections[i + 1]?.startBar }));
}

/** One block for each section the part plays in; none where it is silent. */
function sectionClips(snapshot: OrganismSnapshot, name: string, notes: TrackNote[]): ArrangementClip[] {
  const starts = notes.map((n) => (n.step ?? 0) / STEPS_PER_BEAT);
  return namedSections(snapshot).flatMap(({ label, startBeat, endBar }) => {
    const endBeat = (endBar ?? barsOf(snapshot, notes)) * BEATS_PER_BAR;
    return starts.some((beat) => beat >= startBeat && beat < endBeat)
      ? [createArrangementClip({ name, section: label, type: 'midi', startBeat, endBeat })] : [];
  });
}

/** The labels on the ruler with this beat in the project: its own, and the ones you made. */
export function sectionMarkersFor(snapshot: OrganismSnapshot, markers: SectionMarker[]): SectionMarker[] {
  return [
    ...markers.filter((m) => !m.fromBeat),
    ...namedSections(snapshot).map(({ label, color, startBeat }): SectionMarker =>
      ({ id: crypto.randomUUID(), label, color, beat: startBeat, type: 'section', fromBeat: true })),
  ];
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
      lengthBars: barsOf(snapshot, notes),
      ...(snapshot.sections?.length ? { clips: sectionClips(snapshot, name, notes) } : {}),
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
