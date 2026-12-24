import fs from 'fs';
import path from 'path';
import type { Express, NextFunction, Request, Response } from 'express';

/**
 * The one list of sounds the app may play.
 *
 * scripts/sound-checkpoint/check.py measures every sound that ships with the app
 * and writes server/data/approved-sounds.json: what passed, which fixed COPY to
 * play instead of an original, and what was rejected. Every sound URL goes
 * through here, on a developer's machine and on the live site alike, so both
 * play exactly the same files. A sound that is missing or rejected is replaced
 * by an approved backup, and says so.
 */

export type HitRole = 'kick' | 'snare' | 'clap' | 'closed-hat' | 'open-hat' | 'perc' | '808';

export interface SoundEntry {
  verdict: 'passed' | 'fixed' | 'rejected';
  kind: 'note' | 'hit' | 'loop' | 'effect';
  why?: string[];
  /** What to play: the original, or its fixed copy. */
  file?: string;
  bytes?: number;
  sha?: string;
  /** For a rejected note: its nearest good neighbour, moved to pitch. */
  standIn?: string;
  instrument?: string;
  /** The note it really sounds, whatever its name says. */
  midi?: number;
  role?: HitRole;
}

export interface ResolvedSound {
  file: string | null;
  status: 'approved' | 'backup' | 'missing';
  /** Plain words, for the log and the on-screen warning. */
  warning?: string;
}

const AUDIO = /\.(wav|mp3|ogg|flac)$/i;
const MIME: Record<string, string> = { '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };
const KIT_BACKUPS = 'server/Assets/drums/';
const BACKUP_INSTRUMENTS = ['acoustic_grand_piano', 'electric_piano_1'];
const BACKUP_BASSES = ['synth_bass_1', 'electric_bass_finger'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

export class ApprovedSounds {
  private sounds = new Map<string, SoundEntry>();
  private readonly warned = new Map<string, string>();

  constructor(private readonly root = process.cwd(), sounds?: Record<string, SoundEntry>) {
    if (sounds) this.sounds = new Map(Object.entries(sounds));
    else this.load();
  }

  private load(): void {
    const listPath = path.join(this.root, 'server', 'data', 'approved-sounds.json');
    try {
      this.sounds = new Map(Object.entries(JSON.parse(fs.readFileSync(listPath, 'utf8')).sounds));
    } catch (err) {
      console.error('🔇 SOUND LIST MISSING: no sound can be served. Run scripts/sound-checkpoint/check.py', err);
    }
  }

  private present(file: string | undefined, bytes?: number): file is string {
    if (!file) return false;
    try {
      const size = fs.statSync(path.join(this.root, file)).size;
      return size > 0 && (bytes === undefined || size === bytes);
    } catch {
      return false;
    }
  }

  get(source: string): SoundEntry | undefined {
    return this.sounds.get(source);
  }

  /** Approved and really on disk: what a catalog may offer. */
  usable(source: string): SoundEntry | null {
    const entry = this.sounds.get(source);
    return entry && entry.verdict !== 'rejected' && this.present(entry.file, entry.bytes) ? entry : null;
  }

  /** Usable sounds under a folder, in name order. */
  under(prefix: string): Array<[string, SoundEntry]> {
    return [...this.sounds.keys()].filter((k) => k.startsWith(prefix) && this.usable(k)).sort().map((k) => [k, this.sounds.get(k)!]);
  }

  resolve(source: string): ResolvedSound {
    const entry = this.sounds.get(source);
    if (entry && this.usable(source)) return { file: entry.file!, status: 'approved' };
    // A rejected note's stand-in was built and approved with the list: nothing is wrong.
    if (entry?.verdict === 'rejected' && this.present(entry.standIn)) return { file: entry.standIn, status: 'approved' };

    const label = path.basename(source);
    const problem = !entry ? 'is not on the approved list' : entry.verdict === 'rejected' ? `was rejected (${entry.why?.slice(-1)[0] ?? 'unknown'})` : 'is missing or damaged';
    const backup = entry ? this.backupFor(source, entry) : null;
    const warning = backup ? `${label} ${problem}. Playing ${path.basename(backup)} instead.` : `${label} ${problem}, and there is no backup for it.`;
    if (!this.warned.has(source)) {
      this.warned.set(source, warning);
      console.warn(`🔇 SOUND: ${warning} [${source}]`);
    }
    return { file: backup, status: backup ? 'backup' : 'missing', warning };
  }

  private backupFor(source: string, entry: SoundEntry): string | null {
    const play = (candidate: string) => (candidate !== source ? this.usable(candidate)?.file ?? null : null);
    if (entry.kind === 'note' && entry.midi !== undefined) {
      const bass = /bass|808/.test(entry.instrument ?? '');
      // Same note, or the same note in the nearest octave the backup has.
      const octaves = [0, 12, -12, 24, -24, 36, -36];
      for (const name of bass ? [...BACKUP_BASSES, ...BACKUP_INSTRUMENTS] : BACKUP_INSTRUMENTS) {
        for (const shift of octaves) {
          const midi = entry.midi + shift;
          const file = play(`client/public/soundfonts/${name}-mp3/${FLATS[midi % 12]}${Math.floor(midi / 12) - 1}.mp3`);
          if (file) return file;
        }
      }
      return null;
    }
    if (entry.kind === 'hit') {
      const same = this.under(KIT_BACKUPS).filter(([k, e]) => k !== source && e.role === entry.role);
      return same[0]?.[1].file ?? null;
    }
    if (entry.kind === 'loop') {
      // A loop's neighbours share its tempo and key: "melody-loop-3" for "melody-loop-2".
      const family = source.replace(/\d+\.\w+$/, '');
      return this.under(family).find(([k]) => k !== source)?.[1].file ?? null;
    }
    return null;
  }

  /** Every listed sound that cannot be played as approved, with what plays instead. */
  audit(): { listed: number; passed: number; fixed: number; rejected: number; problems: string[] } {
    const count = { passed: 0, fixed: 0, rejected: 0 };
    const problems: string[] = [];
    for (const [source, entry] of this.sounds) {
      count[entry.verdict]++;
      // Known rejects are already out of every catalog; a vanished file is news.
      const ok = entry.verdict === 'rejected' ? !entry.standIn || this.present(entry.standIn) : this.present(entry.file, entry.bytes);
      if (!ok) problems.push(this.resolve(source).warning ?? source);
    }
    return { listed: this.sounds.size, ...count, problems };
  }

  absolute(file: string): string {
    return path.join(this.root, file);
  }
}

/** Which source file a sound URL asks for, or null if it is not a sound URL. */
export function soundSourceFor(pathname: string, query: Record<string, unknown>): string | null {
  let decoded: string;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  const p = typeof query.p === 'string' ? query.p : '';
  const rules: Array<[RegExp, (rest: string) => string]> = [
    [/^\/soundfonts\/(.+)$/, (r) => `client/public/soundfonts/${r}`],
    [/^\/assets\/(.+)$/, (r) => `server/Assets/${r}`],
    [/^\/api\/samples\/([^/]+)$/, (r) => `audio/samples/${r}`],
    [/^\/api\/neumann-bass\/([^/]+)$/, (r) => `server/Assets/neumann-bass/${r}`],
    [/^\/api\/loops\/file()$/, () => `audio/loops/${p}`],
    [/^\/api\/loops\/pack-audio()$/, () => `server/Assets/loop-packs/${p}`],
    [/^\/api\/organism\/kits\/([^/]+\/samples\/.+)$/, (r) => `server/Assets/organism-kits/${r.replace('/samples/', '/')}`],
  ];
  for (const [pattern, toSource] of rules) {
    const match = decoded.match(pattern);
    if (match) {
      const source = toSource(match[1]);
      return AUDIO.test(source) ? source : null;
    }
  }
  return null;
}

let shared: ApprovedSounds | null = null;
export function approvedSounds(): ApprovedSounds {
  return (shared ??= new ApprovedSounds());
}

/**
 * Mount BEFORE any static folder or login check: this is the only door sounds
 * come through. The list is a lookup table, so a path from the URL can only
 * ever pick an entry that is on it.
 */
export function mountApprovedSounds(app: Pick<Express, 'use' | 'get'>, list = approvedSounds()): void {
  const audit = list.audit();
  console.log(`🔊 Approved sounds: ${audit.passed} passed, ${audit.fixed} fixed, ${audit.rejected} rejected, ${audit.problems.length} missing`);

  app.get('/api/sounds/status', (_req: Request, res: Response) => {
    const { problems, ...counts } = list.audit();
    res.set('Cache-Control', 'no-store').json({ ...counts, missing: problems.length, problems: problems.slice(0, 20) });
  });

  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    const source = soundSourceFor(req.path, req.query);
    if (!source) return next();
    const { file, status, warning } = list.resolve(source);
    if (!file) return res.status(404).json({ message: warning });
    res.set('X-Sound', status);
    res.set('Accept-Ranges', 'bytes');
    res.type(MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    // Always ask again: a year-long cache kept old, unfixed sounds in browsers.
    // An unchanged file answers in one small round trip.
    res.set('Cache-Control', status === 'approved' ? 'public, max-age=3600, must-revalidate' : 'no-store');
    res.sendFile(list.absolute(file), { cacheControl: false }, (err) => {
      if (err && !res.headersSent) next(err);
    });
  });
}

/** Short fingerprint for a catalog URL, so a re-fixed sound is a new address. */
export function versionOf(entry: SoundEntry): string {
  return `v=${entry.sha ?? '0'}`;
}
