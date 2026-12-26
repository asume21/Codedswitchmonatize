/**
 * Opening MIX: which copy of the project should be on screen?
 *
 * There can be three: the one saved in the account, the browser's autosave, and
 * older checkpoints. Nothing may be written until that is settled, or an empty
 * studio gets saved over the real project.
 */
export interface SavedVersion {
  savedAt: number;
  projectData: any;
  /** The account project it was a copy of. Missing in backups from before 2026-12-26. */
  cloudProject?: { id: string; name: string } | null;
}

const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

/** Not the music: when it was written, and what happened to be on screen. */
const NOT_CONTENT = new Set(['timestamp', 'selectedTrack', 'snapToGridEnabled', 'showGrid']);

/** Same content, same string: the database does not keep key order. */
export function projectFingerprint(data: unknown): string {
  const sorted = (value: any, top: boolean): any => {
    if (Array.isArray(value)) return value.map((v) => sorted(v, false));
    if (!value || typeof value !== 'object') return value;
    return Object.fromEntries(
      Object.keys(value).filter((k) => !(top && NOT_CONTENT.has(k))).sort().map((k) => [k, sorted(value[k], false)]),
    );
  };
  return JSON.stringify(sorted(data ?? null, true));
}

/** Nothing in it but the empty track MIX starts with. Judged by content: the track's `source` is not kept. */
export function isBlankProject(data: any): boolean {
  const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
  const empty = (t: any) => [t, t?.payload].every(
    (o) => !o?.notes?.length && !o?.clips?.length && !o?.data?.length && !o?.audioUrl && !o?.pattern,
  );
  return tracks.length <= 1 && tracks.every(empty) && !data?.clips?.length && !data?.markers?.length;
}

function valid(version: any, now: number): version is SavedVersion {
  return typeof version?.savedAt === 'number' && now - version.savedAt <= MAX_AGE_MS && !isBlankProject(version.projectData);
}

export function readAutosave(raw: string | null, now = Date.now()): SavedVersion | null {
  try {
    const parsed = JSON.parse(raw ?? 'null');
    return valid(parsed, now) ? parsed : null;
  } catch {
    return null;
  }
}

/** Newest first. */
export function readCheckpoints(raw: string | null, now = Date.now()): SavedVersion[] {
  try {
    const parsed = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.map((c) => ({ savedAt: c?.createdAt, projectData: c?.projectData, cloudProject: c?.cloudProject })).filter((c) => valid(c, now));
  } catch {
    return [];
  }
}

export function uniqueVersions(versions: SavedVersion[]): SavedVersion[] {
  const seen = new Set<string>();
  return versions.filter((v) => {
    const print = projectFingerprint(v.projectData);
    return seen.has(print) ? false : !!seen.add(print);
  });
}

/** "5 tracks: Drums, Bass, Keys and 2 more" */
export function describeProject(data: any): string {
  const names = (Array.isArray(data?.tracks) ? data.tracks : []).map((t: any) => String(t?.name ?? 'Track').slice(0, 24));
  const more = names.length - 3;
  return `${names.length} track${names.length === 1 ? '' : 's'}: ${names.slice(0, 3).join(', ')}${more > 0 ? ` and ${more} more` : ''}`;
}

// "Open in MIX" from another page: MIX picks it up as it starts.
let requested: { id: string; name: string } | null = null;
export function requestProjectInMix(project: { id: string; name: string }): void {
  requested = { id: project.id, name: project.name };
}
export function takeRequestedProject(): { id: string; name: string } | null {
  const project = requested;
  requested = null;
  return project;
}
