import path from 'path';
import { approvedSounds, versionOf, type ApprovedSounds } from './approvedSounds';

/**
 * Multisample Instrument Library
 *
 * PLAYABLE instruments built from recorded notes (e.g. `SSO_Harp_A2.ogg`), so
 * the Organism plays its OWN melodies and chords on a real instrument. The
 * client builds a Tone.Sampler that pitch-shifts between the notes, so one
 * every few semitones is enough.
 *
 * Which notes exist, and what pitch each one really sounds, comes from the
 * approved sound list, never from the file name: a third of these packs are
 * named an octave away from what they play.
 */

const ROOT = 'audio/loops/';
const MIN_NOTES = 4;
const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const noteName = (midi: number) => `${SHARPS[midi % 12]}${Math.floor(midi / 12) - 1}`;

export interface PlayableInstrument {
  id: string;            // e.g. "SK_ElPiano01"
  name: string;          // display name
  family: string;        // keys | strings | guitar | brass | woodwind | other
  notes: Record<string, string>;  // note name -> stream url
  noteCount: number;
}

function classifyFamily(id: string): string {
  const n = id.toLowerCase();
  if (/piano|rhodes|wurl|epiano|fmpiano|elpiano|dpiano|organ|key/.test(n)) return 'keys';
  if (/violin|viola|cello|string|vln|vla|llvln/.test(n)) return 'strings';
  if (/guitar|strat|tele|nylon/.test(n)) return 'guitar';
  if (/horn|tbn|trombone|trumpet|tuba|brass/.test(n)) return 'brass';
  if (/flute|oboe|clar|bassoon|sax|woodwind/.test(n)) return 'woodwind';
  return 'other';
}

class MultisampleInstrumentLibrary {
  private instruments: PlayableInstrument[] | null = null;

  constructor(private readonly sounds: () => ApprovedSounds = approvedSounds) {}

  scan(force = false): PlayableInstrument[] {
    if (this.instruments && !force) return this.instruments;
    const byInstrument = new Map<string, Record<string, string>>();
    for (const [source, entry] of this.sounds().under(ROOT)) {
      // "(wav)" marks the uncompressed masters of packs that ship as ogg.
      if (entry.kind !== 'note' || !entry.instrument || entry.midi === undefined || entry.instrument.endsWith('(wav)')) continue;
      const notes = byInstrument.get(entry.instrument) ?? {};
      notes[noteName(entry.midi)] ??= `/api/loops/file?p=${encodeURIComponent(path.posix.relative(ROOT, source))}&${versionOf(entry)}`;
      byInstrument.set(entry.instrument, notes);
    }
    this.instruments = [...byInstrument]
      .map(([id, notes]) => ({
        id,
        name: id.replace(/^SK_/, '').replace(/_/g, ' '),
        family: classifyFamily(id),
        notes,
        noteCount: Object.keys(notes).length,
      }))
      .filter((i) => i.noteCount >= MIN_NOTES)
      .sort((a, b) => b.noteCount - a.noteCount);
    return this.instruments;
  }

  all(): PlayableInstrument[] { return this.scan(); }
}

export { MultisampleInstrumentLibrary };
export const multisampleInstruments = new MultisampleInstrumentLibrary();
